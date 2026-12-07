import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import { PublicAuthUser } from "@/types";
import {
  generateSessionToken,
  hashToken,
  signGuestToken,
  verifyGuestToken,
} from "./crypto";
import {
  AuthUserRecord,
  createSessionRecord,
  deleteSessionByTokenHash,
  findSessionByTokenHash,
  findUserById,
  toPublicAuthUser,
} from "./store";

export const USER_SESSION_COOKIE = "arun_session";
export const GUEST_SESSION_COOKIE = "arun_guest";
export const GOOGLE_OAUTH_COOKIE = "arun_google_oauth";
const SESSION_DURATION_SECONDS = 7 * 24 * 60 * 60; // 7 days

export type RequestAuthSession =
  | {
      mode: "user";
      userId: string;
      sessionId: string;
      user: PublicAuthUser;
      userRecord: AuthUserRecord;
    }
  | {
      mode: "guest";
      userId: string;
      guestId: string;
      displayName: string;
    };

export function parseCookieHeader(
  cookieHeader: string | null
): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0].trim() || "unknown";
  }
  return request.headers.get("x-real-ip")?.trim() || "anonymous_client";
}

export function verifySameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const host =
    request.headers.get("x-forwarded-host") || request.headers.get("host");
  if (!host) return true;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

export function isSecureRequest(request?: Request): boolean {
  if (process.env.NODE_ENV === "production") {
    if (!request) return true;
    const proto = request.headers.get("x-forwarded-proto");
    if (proto) return proto === "https";
    try {
      return new URL(request.url).protocol === "https:";
    } catch {
      return true;
    }
  }
  return false;
}

export async function getRequestSession(
  request: Request
): Promise<RequestAuthSession | null> {
  const cookies = parseCookieHeader(request.headers.get("cookie"));

  const userToken = cookies[USER_SESSION_COOKIE];
  if (userToken) {
    try {
      const tokenHash = hashToken(userToken);
      const session = await findSessionByTokenHash(tokenHash);
      if (session && new Date(session.expires_at).getTime() > Date.now()) {
        const userRecord = await findUserById(session.user_id);
        if (userRecord && userRecord.email_verified) {
          return {
            mode: "user",
            userId: userRecord.id,
            sessionId: session.id,
            user: toPublicAuthUser(userRecord),
            userRecord,
          };
        }
      }
    } catch (error) {
      console.warn(
        "Gagal memvalidasi sesi pengguna:",
        error instanceof Error ? error.message : "unknown"
      );
    }
  }

  const guestToken = cookies[GUEST_SESSION_COOKIE];
  if (guestToken) {
    const guestPayload = verifyGuestToken(guestToken);
    if (guestPayload) {
      return {
        mode: "guest",
        userId: guestPayload.guestId,
        guestId: guestPayload.guestId,
        displayName: guestPayload.displayName,
      };
    }
  }

  return null;
}

export async function requireRequestSession(
  request: Request
): Promise<
  | { ok: true; session: RequestAuthSession }
  | { ok: false; response: NextResponse }
> {
  const session = await getRequestSession(request);
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Silakan login atau masuk sebagai tamu terlebih dahulu." },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      ),
    };
  }
  return { ok: true, session };
}

export async function attachUserSessionCookie(
  response: NextResponse,
  userId: string,
  request: Request
): Promise<void> {
  const rawToken = generateSessionToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(
    Date.now() + SESSION_DURATION_SECONDS * 1000
  ).toISOString();

  await createSessionRecord({
    userId,
    tokenHash,
    userAgent: request.headers.get("user-agent"),
    ipAddress: getClientIp(request),
    expiresAt,
  });

  const secure = isSecureRequest(request);
  response.cookies.set(USER_SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: SESSION_DURATION_SECONDS,
  });
  // Clear any old guest cookie when logging into a real account
  response.cookies.set(GUEST_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
  });
}

export function attachGuestSessionCookie(
  response: NextResponse,
  request: Request,
  existing?: { guestId?: string; displayName?: string }
): { guestId: string; displayName: string } {
  const guestId = existing?.guestId || `guest_${randomUUID()}`;
  const displayName = (existing?.displayName || "Tamu").trim().slice(0, 40);
  const token = signGuestToken({
    guestId,
    displayName,
    issuedAt: Date.now(),
  });
  const secure = isSecureRequest(request);

  // IMPORTANT: Omit maxAge/expires so browser treats this as a volatile session cookie
  // and deletes it automatically when the browser/app closes!
  response.cookies.set(GUEST_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
  });
  response.cookies.set(USER_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
  });

  return { guestId, displayName };
}

export async function clearAllAuthCookies(
  response: NextResponse,
  request: Request
): Promise<void> {
  const cookies = parseCookieHeader(request.headers.get("cookie"));
  if (cookies[USER_SESSION_COOKIE]) {
    await deleteSessionByTokenHash(hashToken(cookies[USER_SESSION_COOKIE])).catch(
      () => {}
    );
  }
  const secure = isSecureRequest(request);
  response.cookies.set(USER_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
  });
  response.cookies.set(GUEST_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
  });
  response.cookies.set(GOOGLE_OAUTH_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
  });
}
