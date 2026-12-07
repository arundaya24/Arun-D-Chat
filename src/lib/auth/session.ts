import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { PublicAuthUser } from "@/types";
import type { StoredAISettings } from "@/lib/ai/settings";
import {
  decryptAuthBlob,
  derivePurposeKey,
  encryptAuthBlob,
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
export const GUEST_KEYS_COOKIE = "arun_guest_keys";
export const GOOGLE_OAUTH_COOKIE = "arun_google_oauth";
const SESSION_DURATION_SECONDS = 7 * 24 * 60 * 60; // 7 days
const STATELESS_SESSION_PREFIX = "v2.";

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
      guestSettings: StoredAISettings | null;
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
  const candidateHosts = [
    ...(request.headers.get("x-forwarded-host")?.split(",") || []),
    request.headers.get("host") || "",
  ]
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (candidateHosts.length === 0) return true;
  try {
    const parsedOrigin = new URL(origin);
    return candidateHosts.includes(parsedOrigin.host.toLowerCase());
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

function signStatelessUserSession(payload: {
  uid: string;
  sid: string;
  ver: number;
  exp: number;
}): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const sig = createHmac("sha256", derivePurposeKey("user-stateless-session"))
    .update(encoded, "utf8")
    .digest("base64url");
  return `${STATELESS_SESSION_PREFIX}${encoded}.${sig}`;
}

function verifyStatelessUserSession(
  token: string
): { uid: string; sid: string; ver: number; exp: number } | null {
  if (!token.startsWith(STATELESS_SESSION_PREFIX)) return null;
  const rest = token.slice(STATELESS_SESSION_PREFIX.length);
  const parts = rest.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  try {
    const expected = createHmac(
      "sha256",
      derivePurposeKey("user-stateless-session")
    )
      .update(encoded, "utf8")
      .digest("base64url");
    const sigBuf = Buffer.from(sig, "utf8");
    const expBuf = Buffer.from(expected, "utf8");
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as Partial<{ uid: string; sid: string; ver: number; exp: number }>;
    if (
      typeof parsed.uid !== "string" ||
      typeof parsed.sid !== "string" ||
      typeof parsed.ver !== "number" ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    return {
      uid: parsed.uid,
      sid: parsed.sid,
      ver: parsed.ver,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function readGuestKeysFromCookies(
  cookies: Record<string, string>,
  guestId: string
): StoredAISettings | null {
  const raw = cookies[GUEST_KEYS_COOKIE];
  if (!raw || !guestId) return null;
  try {
    return decryptAuthBlob<StoredAISettings>(raw, `guest-keys:${guestId}`);
  } catch {
    return null;
  }
}

export function attachGuestKeysCookie(
  response: NextResponse,
  request: Request,
  guestId: string,
  settings: StoredAISettings
): void {
  const encrypted = encryptAuthBlob(settings, `guest-keys:${guestId}`);
  // Browser session cookie (NO maxAge/expires) -> auto-deleted when browser/app closes!
  response.cookies.set(GUEST_KEYS_COOKIE, encrypted, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(request),
    path: "/",
  });
}

export async function getRequestSession(
  request: Request
): Promise<RequestAuthSession | null> {
  const cookies = parseCookieHeader(request.headers.get("cookie"));

  const userToken = cookies[USER_SESSION_COOKIE];
  if (userToken) {
    try {
      if (userToken.startsWith(STATELESS_SESSION_PREFIX)) {
        const verified = verifyStatelessUserSession(userToken);
        if (verified) {
          const userRecord = await findUserById(verified.uid);
          if (
            userRecord &&
            userRecord.email_verified &&
            (userRecord.session_version || 1) === verified.ver
          ) {
            return {
              mode: "user",
              userId: userRecord.id,
              sessionId: verified.sid,
              user: toPublicAuthUser(userRecord),
              userRecord,
            };
          }
        }
      } else {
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
      const guestSettings = readGuestKeysFromCookies(
        cookies,
        guestPayload.guestId
      );
      return {
        mode: "guest",
        userId: guestPayload.guestId,
        guestId: guestPayload.guestId,
        displayName: guestPayload.displayName,
        guestSettings,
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
  request: Request,
  sessionVersion = 1
): Promise<void> {
  const rawToken = generateSessionToken();
  const tokenHash = hashToken(rawToken);
  const expiresMs = Date.now() + SESSION_DURATION_SECONDS * 1000;
  const expiresAt = new Date(expiresMs).toISOString();

  const dbSession = await createSessionRecord({
    userId,
    tokenHash,
    userAgent: request.headers.get("user-agent"),
    ipAddress: getClientIp(request),
    expiresAt,
  });

  const cookieValue = dbSession
    ? rawToken
    : signStatelessUserSession({
        uid: userId,
        sid: randomUUID(),
        ver: sessionVersion,
        exp: expiresMs,
      });

  const secure = isSecureRequest(request);
  response.cookies.set(USER_SESSION_COOKIE, cookieValue, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: SESSION_DURATION_SECONDS,
  });
  response.cookies.set(GUEST_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
  });
  response.cookies.set(GUEST_KEYS_COOKIE, "", {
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

  // IMPORTANT: Omit maxAge/expires so browser deletes Guest session automatically on close!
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
  const userToken = cookies[USER_SESSION_COOKIE];
  if (userToken && !userToken.startsWith(STATELESS_SESSION_PREFIX)) {
    await deleteSessionByTokenHash(hashToken(userToken)).catch(() => {});
  }
  const secure = isSecureRequest(request);
  for (const name of [
    USER_SESSION_COOKIE,
    GUEST_SESSION_COOKIE,
    GUEST_KEYS_COOKIE,
    GOOGLE_OAUTH_COOKIE,
  ]) {
    response.cookies.set(name, "", {
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: "/",
      maxAge: 0,
    });
  }
}
