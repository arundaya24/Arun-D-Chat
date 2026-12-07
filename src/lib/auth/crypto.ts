import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  scryptSync,
  timingSafeEqual,
} from "crypto";

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

declare global {
  var __arun_ephemeral_runtime_secret: Buffer | undefined;
}

function isUsableSecret(value: string | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.length < 8) return false;
  return !/replace_with|your-|example\.com/i.test(trimmed);
}

function getRawSecretMaterial(): Buffer {
  const configured = isUsableSecret(process.env.AUTH_SESSION_SECRET)
    ? process.env.AUTH_SESSION_SECRET.trim()
    : isUsableSecret(process.env.AI_SETTINGS_ENCRYPTION_KEY)
      ? process.env.AI_SETTINGS_ENCRYPTION_KEY.trim()
      : "";

  if (configured) {
    if (/^[\da-f]{64}$/i.test(configured)) {
      return Buffer.from(configured, "hex");
    }

    const decoded = Buffer.from(configured, "base64");
    if (decoded.length === 32) {
      return decoded;
    }

    return createHash("sha256").update(configured, "utf8").digest();
  }

  // Fallback chain so Vercel deployments & Guest Mode never crash with 500
  // when AUTH_SESSION_SECRET / AI_SETTINGS_ENCRYPTION_KEY is not manually set yet.
  // Never rely on public domains/URLs; prefer genuine server-side secrets first.
  const privateSeeds = [
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.SMTP_PASS,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.AI_SETTINGS_PASSWORD,
  ].filter(isUsableSecret);

  const platformSeeds = [
    process.env.VERCEL_PROJECT_ID,
    process.env.VERCEL_ORG_ID,
    process.env.VERCEL_GIT_REPO_ID,
  ].filter(isUsableSecret);

  const secondarySeeds = [...privateSeeds, ...platformSeeds];

  if (secondarySeeds.length > 0) {
    return createHash("sha256")
      .update(`arun-fallback-secret:${secondarySeeds.join("|")}`, "utf8")
      .digest();
  }

  if (!globalThis.__arun_ephemeral_runtime_secret) {
    globalThis.__arun_ephemeral_runtime_secret = randomBytes(32);
  }
  return globalThis.__arun_ephemeral_runtime_secret;
}

export function hasStrongServerSecret(): boolean {
  return (
    isUsableSecret(process.env.AUTH_SESSION_SECRET) ||
    isUsableSecret(process.env.AI_SETTINGS_ENCRYPTION_KEY) ||
    isUsableSecret(process.env.SUPABASE_SERVICE_ROLE_KEY)
  );
}

export function derivePurposeKey(purpose: string): Buffer {
  return createHmac("sha256", getRawSecretMaterial())
    .update(`arun-d-chat:v1:${purpose}`, "utf8")
    .digest();
}

export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== "string") {
    return "Password wajib diisi.";
  }
  if (password.length < 8) {
    return "Password minimal 8 karakter.";
  }
  if (password.length > 128) {
    return "Password maksimal 128 karakter.";
  }
  if (!/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
    return "Password harus mengandung minimal satu huruf dan satu angka.";
  }
  return null;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash) return false;
  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;

  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const saltHex = parts[4];
  const hashHex = parts[5];

  if (
    !Number.isInteger(n) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p) ||
    !saltHex ||
    !hashHex
  ) {
    return false;
  }

  try {
    const salt = Buffer.from(saltHex, "hex");
    const expected = Buffer.from(hashHex, "hex");
    const candidate = scryptSync(password, salt, expected.length, {
      N: n,
      r,
      p,
    });
    return (
      candidate.length === expected.length && timingSafeEqual(candidate, expected)
    );
  } catch {
    return false;
  }
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("hex");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function generateSixDigitOtp(): string {
  return String(randomInt(100_000, 1_000_000));
}

export function hashOtpCode(
  email: string,
  purpose: string,
  code: string
): string {
  const key = derivePurposeKey("email-otp");
  return createHmac("sha256", key)
    .update(`${email.toLowerCase().trim()}:${purpose}:${code.trim()}`, "utf8")
    .digest("hex");
}

export function verifyOtpHash(
  email: string,
  purpose: string,
  code: string,
  storedHash: string
): boolean {
  if (!/^\d{6}$/.test(code.trim()) || !storedHash) return false;
  const expected = Buffer.from(storedHash, "hex");
  const candidate = Buffer.from(hashOtpCode(email, purpose, code), "hex");
  return (
    expected.length === candidate.length && timingSafeEqual(expected, candidate)
  );
}

export function encryptAuthBlob(data: unknown, aad: string): string {
  const key = derivePurposeKey("auth-blob");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(data), "utf8"),
    cipher.final(),
  ]);
  return `${iv.toString("hex")}.${cipher.getAuthTag().toString("hex")}.${encrypted.toString("base64")}`;
}

export function decryptAuthBlob<T>(payload: string, aad: string): T {
  const [ivHex, authTagHex, ciphertext] = payload.split(".");
  if (!ivHex || !authTagHex || !ciphertext) {
    throw new Error("Format payload terenkripsi tidak valid.");
  }
  const key = derivePurposeKey("auth-blob");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivHex, "hex")
  );
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(Buffer.from(authTagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(decrypted) as T;
}

export interface GuestTokenPayload {
  guestId: string;
  displayName: string;
  issuedAt: number;
}

export function signGuestToken(payload: GuestTokenPayload): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const sig = createHmac("sha256", derivePurposeKey("guest-session"))
    .update(body, "utf8")
    .digest("base64url");
  return `${body}.${sig}`;
}

export function verifyGuestToken(token: string): GuestTokenPayload | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  try {
    const expectedSig = createHmac("sha256", derivePurposeKey("guest-session"))
      .update(body, "utf8")
      .digest("base64url");
    const sigBuf = Buffer.from(sig, "utf8");
    const expectedBuf = Buffer.from(expectedSig, "utf8");
    if (
      sigBuf.length !== expectedBuf.length ||
      !timingSafeEqual(sigBuf, expectedBuf)
    ) {
      return null;
    }

    const parsed = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8")
    ) as Partial<GuestTokenPayload>;
    if (
      typeof parsed.guestId !== "string" ||
      !parsed.guestId.startsWith("guest_") ||
      typeof parsed.displayName !== "string" ||
      typeof parsed.issuedAt !== "number"
    ) {
      return null;
    }
    return {
      guestId: parsed.guestId,
      displayName: parsed.displayName.slice(0, 40),
      issuedAt: parsed.issuedAt,
    };
  } catch {
    return null;
  }
}

export function maskEmailAddress(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return email;
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}${"*".repeat(Math.max(2, Math.min(6, local.length - visible.length)))}@${domain}`;
}
