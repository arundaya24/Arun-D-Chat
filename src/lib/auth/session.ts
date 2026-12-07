import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { PublicAuthUser } from "@/types";
import type { AISettingsScope, StoredAISettings } from "@/lib/ai/settings";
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
  hasSharedPersistentUserStore,
  toPublicAuthUser,
} from "./store";

export const USER_SESSION_COOKIE = "arun_session";
export const USER_KEYS_COOKIE = "arun_user_keys";
export const GUEST_SESSION_COOKIE = "arun_guest";
export const GUEST_KEYS_COOKIE = "arun_guest_keys";
export const GOOGLE_OAUTH_COOKIE = "arun_google_oauth";
export const OTP_STATE_COOKIE = "arun_otp_state";
const OTP_STATE_AAD = "arun-otp-state:v1";
const SESSION_DURATION_SECONDS = 30 * 24 * 60 * 60; // 30 days persistent login
const STATELESS_SESSION_PREFIX = "v2.";
const ENCRYPTED_SESSION_PREFIX = "v3.";
const ENCRYPTED_SESSION_AAD = "arun-user-session:v3";

interface EncryptedUserSessionSnapshot {
  uid: string;
  sid: string;
  ver: number;
  exp: number;
  em: string;
  dn: string;
  ge: string | null;
  gs: string | null;
  ga: string | null;
  ev: boolean;
  ph: string;
  ca: string;
}

export type RequestAuthSession =
  | {
      mode: "user";
      userId: string;
      sessionId: string;
      user: PublicAuthUser;
      userRecord: AuthUserRecord;
      userSettings: StoredAISettings | null;
    }
  | {
      mode: "guest";
      userId: string;
      guestId: string;
      displayName: string;
      guestSettings: StoredAISettings | null;
    };

export function getAISettingsScopeFromSession(
  session: RequestAuthSession
): AISettingsScope {
  return session.mode === "guest"
    ? {
        mode: "guest",
        guestId: session.guestId,
        cookieSettings: session.guestSettings,
      }
    : {
        mode: "user",
        userId: session.userId,
        cookieSettings: session.userSettings,
      };
}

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
  const trustedSingleHeaders = [
    request.headers.get("x-vercel-forwarded-for"),
    request.headers.get("cf-connecting-ip"),
    request.headers.get("x-real-ip"),
  ];
  for (const header of trustedSingleHeaders) {
    if (header) {
      const first = header.split(",")[0].trim();
      if (first) return first.slice(0, 64);
    }
  }
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const parts = forwarded
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      // Rightmost entry in x-forwarded-for is appended by the nearest proxy
      return parts[parts.length - 1].slice(0, 64);
    }
  }
  return "anonymous_client";
}

export function verifySameOrigin(request: Request): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite === "cross-site") {
    return false;
  }

  const candidateHosts = new Set<string>();
  const addHost = (raw: string | undefined | null) => {
    if (!raw) return;
    for (const part of raw.split(",")) {
      const cleaned = part.trim().toLowerCase();
      if (cleaned) candidateHosts.add(cleaned);
    }
  };

  addHost(request.headers.get("x-forwarded-host"));
  addHost(request.headers.get("host"));
  addHost(process.env.VERCEL_URL);
  addHost(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  const configuredOrigin = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configuredOrigin) {
    try {
      candidateHosts.add(new URL(configuredOrigin).host.toLowerCase());
    } catch {}
  }

  const origin = request.headers.get("origin");
  if (origin) {
    if (candidateHosts.size === 0) return true;
    try {
      const parsedOrigin = new URL(origin);
      return candidateHosts.has(parsedOrigin.host.toLowerCase());
    } catch {
      return false;
    }
  }

  const referer = request.headers.get("referer");
  if (referer && candidateHosts.size > 0) {
    try {
      const parsedReferer = new URL(referer);
      return candidateHosts.has(parsedReferer.host.toLowerCase());
    } catch {
      return false;
    }
  }

  return true;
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

function encryptStatelessUserSession(
  userRecord: AuthUserRecord,
  sid: string,
  exp: number
): string {
  const snapshot: EncryptedUserSessionSnapshot = {
    uid: userRecord.id,
    sid,
    ver: userRecord.session_version || 1,
    exp,
    em: userRecord.email,
    dn: userRecord.display_name,
    ge: userRecord.google_email,
    gs: userRecord.google_sub,
    ga: userRecord.google_avatar_url,
    ev: userRecord.email_verified,
    ph: userRecord.password_hash,
    ca: userRecord.created_at,
  };
  return `${ENCRYPTED_SESSION_PREFIX}${encryptAuthBlob(snapshot, ENCRYPTED_SESSION_AAD)}`;
}

function decryptStatelessUserSession(
  token: string
): { snapshot: EncryptedUserSessionSnapshot; record: AuthUserRecord } | null {
  if (!token.startsWith(ENCRYPTED_SESSION_PREFIX)) return null;
  try {
    const raw = token.slice(ENCRYPTED_SESSION_PREFIX.length);
    const snapshot = decryptAuthBlob<EncryptedUserSessionSnapshot>(
      raw,
      ENCRYPTED_SESSION_AAD
    );
    if (
      !snapshot ||
      typeof snapshot.uid !== "string" ||
      typeof snapshot.sid !== "string" ||
      typeof snapshot.ver !== "number" ||
      typeof snapshot.exp !== "number" ||
      typeof snapshot.em !== "string" ||
      typeof snapshot.dn !== "string" ||
      typeof snapshot.ph !== "string" ||
      snapshot.exp <= Date.now()
    ) {
      return null;
    }
    const now = new Date().toISOString();
    const record: AuthUserRecord = {
      id: snapshot.uid,
      email: snapshot.em,
      password_hash: snapshot.ph,
      display_name: snapshot.dn,
      google_sub: snapshot.gs ?? null,
      google_email: snapshot.ge ?? snapshot.em,
      google_avatar_url: snapshot.ga ?? null,
      email_verified: Boolean(snapshot.ev),
      failed_login_attempts: 0,
      locked_until: null,
      session_version: snapshot.ver,
      created_at: snapshot.ca || now,
      updated_at: now,
    };
    return { snapshot, record };
  } catch {
    return null;
  }
}

export interface StatelessOtpCookieState {
  cidHash: string;
  attempts: number;
  exp: number;
}

export function attachOtpStateCookie(
  response: NextResponse,
  request: Request,
  challengeId: string,
  attempts = 0,
  ttlSeconds = 600
): void {
  const payload: StatelessOtpCookieState = {
    cidHash: hashToken(challengeId),
    attempts,
    exp: Date.now() + ttlSeconds * 1000,
  };
  response.cookies.set(
    OTP_STATE_COOKIE,
    encryptAuthBlob(payload, OTP_STATE_AAD),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: isSecureRequest(request),
      path: "/",
      maxAge: Math.max(60, ttlSeconds),
    }
  );
}

export function readOtpStateFromRequest(
  request: Request
): StatelessOtpCookieState | null {
  const cookies = parseCookieHeader(request.headers.get("cookie"));
  const raw = cookies[OTP_STATE_COOKIE];
  if (!raw) return null;
  try {
    const state = decryptAuthBlob<StatelessOtpCookieState>(raw, OTP_STATE_AAD);
    if (
      !state ||
      typeof state.cidHash !== "string" ||
      typeof state.attempts !== "number" ||
      typeof state.exp !== "number" ||
      state.exp <= Date.now()
    ) {
      return null;
    }
    return state;
  } catch {
    return null;
  }
}

export function clearOtpStateCookie(
  response: NextResponse,
  request: Request
): void {
  response.cookies.set(OTP_STATE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(request),
    path: "/",
    maxAge: 0,
  });
}

export function readUserKeysFromCookies(
  cookies: Record<string, string>,
  userId: string
): StoredAISettings | null {
  const raw = cookies[USER_KEYS_COOKIE];
  if (!raw || !userId) return null;
  try {
    return decryptAuthBlob<StoredAISettings>(raw, `user-keys:${userId}`);
  } catch {
    return null;
  }
}

export function attachUserKeysCookie(
  response: NextResponse,
  request: Request,
  userId: string,
  settings: StoredAISettings
): void {
  const encrypted = encryptAuthBlob(settings, `user-keys:${userId}`);
  response.cookies.set(USER_KEYS_COOKIE, encrypted, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(request),
    path: "/",
    maxAge: SESSION_DURATION_SECONDS,
  });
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
      if (userToken.startsWith(ENCRYPTED_SESSION_PREFIX)) {
        const decrypted = decryptStatelessUserSession(userToken);
        if (decrypted) {
          // Prefer the live record only when the store is shared by all instances
          // (enforces session_version revocation). On Vercel without Supabase the
          // per-lambda /tmp copy may be missing or stale, so trust the encrypted snapshot.
          const hasSharedStore = hasSharedPersistentUserStore();
          const dbRecord = hasSharedStore
            ? await findUserById(decrypted.snapshot.uid).catch(() => null)
            : null;
          if (dbRecord) {
            if (
              dbRecord.email_verified &&
              (dbRecord.session_version || 1) === decrypted.snapshot.ver
            ) {
              return {
                mode: "user",
                userId: dbRecord.id,
                sessionId: decrypted.snapshot.sid,
                user: toPublicAuthUser(dbRecord),
                userRecord: dbRecord,
                userSettings: readUserKeysFromCookies(cookies, dbRecord.id),
              };
            }
          } else if (!hasSharedStore && decrypted.record.email_verified) {
            // Cross-lambda fallback when no shared persistent DB is configured (e.g. Vercel without Supabase)
            return {
              mode: "user",
              userId: decrypted.record.id,
              sessionId: decrypted.snapshot.sid,
              user: toPublicAuthUser(decrypted.record),
              userRecord: decrypted.record,
              userSettings: readUserKeysFromCookies(
                cookies,
                decrypted.record.id
              ),
            };
          }
        }
      } else if (userToken.startsWith(STATELESS_SESSION_PREFIX)) {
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
              userSettings: readUserKeysFromCookies(cookies, userRecord.id),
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
              userSettings: readUserKeysFromCookies(cookies, userRecord.id),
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
  userOrId: AuthUserRecord | string,
  request: Request,
  sessionVersion?: number
): Promise<void> {
  const userRecord =
    typeof userOrId === "string" ? await findUserById(userOrId) : userOrId;
  const userId = typeof userOrId === "string" ? userOrId : userOrId.id;
  const resolvedVersion =
    sessionVersion ?? userRecord?.session_version ?? 1;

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
    : userRecord
      ? encryptStatelessUserSession(
          { ...userRecord, session_version: resolvedVersion },
          randomUUID(),
          expiresMs
        )
      : signStatelessUserSession({
          uid: userId,
          sid: randomUUID(),
          ver: resolvedVersion,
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

export function refreshPersistentUserCookies(
  response: NextResponse,
  request: Request
): void {
  const cookies = parseCookieHeader(request.headers.get("cookie"));
  const secure = isSecureRequest(request);
  const userToken = cookies[USER_SESSION_COOKIE];
  if (userToken) {
    response.cookies.set(USER_SESSION_COOKIE, userToken, {
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: "/",
      maxAge: SESSION_DURATION_SECONDS,
    });
  }
  const userKeysToken = cookies[USER_KEYS_COOKIE];
  if (userKeysToken) {
    response.cookies.set(USER_KEYS_COOKIE, userKeysToken, {
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: "/",
      maxAge: SESSION_DURATION_SECONDS,
    });
  }
}

/**
 * Resolve the up-to-date user record after an update. When the per-instance store
 * has no copy (Vercel without Supabase), merge the changes onto the session snapshot.
 */
export function mergeUserRecord(
  updated: AuthUserRecord | null,
  current: AuthUserRecord,
  changes: Partial<AuthUserRecord>
): AuthUserRecord {
  if (updated) return updated;
  return {
    ...current,
    ...changes,
    updated_at: new Date().toISOString(),
  };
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
  response.cookies.set(USER_KEYS_COOKIE, "", {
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
  if (
    userToken &&
    !userToken.startsWith(STATELESS_SESSION_PREFIX) &&
    !userToken.startsWith(ENCRYPTED_SESSION_PREFIX)
  ) {
    await deleteSessionByTokenHash(hashToken(userToken)).catch(() => {});
  }
  const secure = isSecureRequest(request);
  for (const name of [
    USER_SESSION_COOKIE,
    USER_KEYS_COOKIE,
    GUEST_SESSION_COOKIE,
    GUEST_KEYS_COOKIE,
    GOOGLE_OAUTH_COOKIE,
    OTP_STATE_COOKIE,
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
