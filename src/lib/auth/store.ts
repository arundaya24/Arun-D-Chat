import { randomBytes, randomUUID } from "crypto";
import fs from "fs/promises";
import path from "path";
import {
  getSupabaseAdmin,
  hasSupabaseServiceRoleKey,
  isSupabaseConfigured,
} from "@/lib/supabase";
import { PublicAuthUser } from "@/types";
import { decryptAuthBlob, encryptAuthBlob } from "./crypto";

export type OtpPurpose =
  | "register"
  | "login"
  | "google_link"
  | "google_oauth_signup";

export interface AuthUserRecord {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  google_sub: string | null;
  google_email: string | null;
  google_avatar_url: string | null;
  email_verified: boolean;
  failed_login_attempts: number;
  locked_until: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuthOtpRecord {
  id: string;
  email: string;
  purpose: OtpPurpose;
  code_hash: string;
  pending_payload: string | null;
  attempts: number;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
}

export interface AuthSessionRecord {
  id: string;
  user_id: string;
  token_hash: string;
  user_agent: string | null;
  ip_address: string | null;
  expires_at: string;
  created_at: string;
}

interface LocalAuthFileData {
  users: AuthUserRecord[];
  otps: AuthOtpRecord[];
  sessions: AuthSessionRecord[];
}

const LOCAL_AUTH_FILE = path.join(process.cwd(), ".data", "auth_store.enc");
const LOCAL_AUTH_AAD = "arun-auth-store:v1";

declare global {
  var __arun_supabase_auth_tables_unavailable: boolean | undefined;
  var __arun_local_auth_lock: Promise<void> | undefined;
}

function canUseSupabaseAuth(): boolean {
  return (
    !globalThis.__arun_supabase_auth_tables_unavailable &&
    isSupabaseConfigured() &&
    hasSupabaseServiceRoleKey()
  );
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code || "";
  const msg = (error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("could not find the table") ||
    msg.includes("does not exist")
  );
}

function markSupabaseAuthUnavailable(reason: string) {
  if (!globalThis.__arun_supabase_auth_tables_unavailable) {
    globalThis.__arun_supabase_auth_tables_unavailable = true;
    console.warn(
      `Tabel autentikasi Supabase belum tersedia (${reason}); menggunakan penyimpanan terenkripsi lokal (.data/auth_store.enc). Jalankan schema.sql di Supabase untuk sinkronisasi cloud.`
    );
  }
}

async function withLocalAuthLock<T>(fn: () => Promise<T>): Promise<T> {
  const previous = globalThis.__arun_local_auth_lock || Promise.resolve();
  let release!: () => void;
  globalThis.__arun_local_auth_lock = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

async function readLocalAuthFile(): Promise<LocalAuthFileData> {
  try {
    const raw = await fs.readFile(LOCAL_AUTH_FILE, "utf8");
    const parsed = decryptAuthBlob<LocalAuthFileData>(raw, LOCAL_AUTH_AAD);
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      otps: Array.isArray(parsed.otps) ? parsed.otps : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
    };
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: string }).code === "ENOENT"
    ) {
      return { users: [], otps: [], sessions: [] };
    }
    throw error;
  }
}

async function writeLocalAuthFile(data: LocalAuthFileData): Promise<void> {
  const now = Date.now();
  // Prune expired OTPs and sessions to keep local store lean
  const cleaned: LocalAuthFileData = {
    users: data.users,
    otps: data.otps.filter(
      (otp) => new Date(otp.expires_at).getTime() + 60 * 60 * 1000 > now
    ),
    sessions: data.sessions.filter(
      (session) => new Date(session.expires_at).getTime() > now
    ),
  };

  const payload = encryptAuthBlob(cleaned, LOCAL_AUTH_AAD);
  const dir = path.dirname(LOCAL_AUTH_FILE);
  await fs.mkdir(dir, { recursive: true });
  const tmpFile = `${LOCAL_AUTH_FILE}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmpFile, payload, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmpFile, LOCAL_AUTH_FILE);
  } catch (error) {
    await fs.rm(tmpFile, { force: true });
    throw error;
  }
}

export function toPublicAuthUser(user: AuthUserRecord): PublicAuthUser {
  return {
    id: user.id,
    email: user.email,
    displayName: user.display_name,
    googleEmail: user.google_email || user.email,
    googleLinked: Boolean(user.google_sub),
    googleAvatarUrl: user.google_avatar_url,
    emailVerified: user.email_verified,
    createdAt: user.created_at,
  };
}

export async function findUserByEmail(
  email: string
): Promise<AuthUserRecord | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;

  if (canUseSupabaseAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from("app_users")
        .select("*")
        .eq("email", normalized)
        .maybeSingle();
      if (!error) return (data as AuthUserRecord | null) || null;
      if (isMissingTableError(error)) {
        markSupabaseAuthUnavailable(error.message);
      } else {
        throw new Error(`Gagal membaca akun: ${error.message}`);
      }
    }
  }

  return withLocalAuthLock(async () => {
    const store = await readLocalAuthFile();
    return store.users.find((u) => u.email === normalized) || null;
  });
}

export async function findUserById(
  id: string
): Promise<AuthUserRecord | null> {
  if (!id) return null;

  if (canUseSupabaseAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from("app_users")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (!error) return (data as AuthUserRecord | null) || null;
      if (isMissingTableError(error)) {
        markSupabaseAuthUnavailable(error.message);
      } else {
        throw new Error(`Gagal membaca profil pengguna: ${error.message}`);
      }
    }
  }

  return withLocalAuthLock(async () => {
    const store = await readLocalAuthFile();
    return store.users.find((u) => u.id === id) || null;
  });
}

export async function findUserByGoogleSub(
  googleSub: string
): Promise<AuthUserRecord | null> {
  if (!googleSub) return null;

  if (canUseSupabaseAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from("app_users")
        .select("*")
        .eq("google_sub", googleSub)
        .maybeSingle();
      if (!error) return (data as AuthUserRecord | null) || null;
      if (isMissingTableError(error)) {
        markSupabaseAuthUnavailable(error.message);
      } else {
        throw new Error(`Gagal memeriksa tautan Google: ${error.message}`);
      }
    }
  }

  return withLocalAuthLock(async () => {
    const store = await readLocalAuthFile();
    return store.users.find((u) => u.google_sub === googleSub) || null;
  });
}

export async function createUserRecord(input: {
  email: string;
  passwordHash: string;
  displayName: string;
  googleSub?: string | null;
  googleEmail?: string | null;
  googleAvatarUrl?: string | null;
  emailVerified?: boolean;
}): Promise<AuthUserRecord> {
  const now = new Date().toISOString();
  const normalizedEmail = input.email.trim().toLowerCase();
  const record: AuthUserRecord = {
    id: randomUUID(),
    email: normalizedEmail,
    password_hash: input.passwordHash,
    display_name: input.displayName.trim().slice(0, 40),
    google_sub: input.googleSub || null,
    google_email: (input.googleEmail || normalizedEmail).trim().toLowerCase(),
    google_avatar_url: input.googleAvatarUrl || null,
    email_verified: input.emailVerified !== false,
    failed_login_attempts: 0,
    locked_until: null,
    created_at: now,
    updated_at: now,
  };

  if (canUseSupabaseAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from("app_users")
        .insert(record)
        .select("*")
        .single();
      if (!error && data) return data as AuthUserRecord;
      if (isMissingTableError(error)) {
        markSupabaseAuthUnavailable(error?.message || "missing table");
      } else {
        throw new Error(error?.message || "Gagal membuat akun pengguna.");
      }
    }
  }

  return withLocalAuthLock(async () => {
    const store = await readLocalAuthFile();
    if (store.users.some((u) => u.email === normalizedEmail)) {
      throw new Error("Email ini sudah terdaftar.");
    }
    store.users.push(record);
    await writeLocalAuthFile(store);
    return record;
  });
}

export async function updateUserRecord(
  userId: string,
  changes: Partial<
    Pick<
      AuthUserRecord,
      | "email"
      | "password_hash"
      | "display_name"
      | "google_sub"
      | "google_email"
      | "google_avatar_url"
      | "email_verified"
      | "failed_login_attempts"
      | "locked_until"
    >
  >
): Promise<AuthUserRecord | null> {
  const updatedAt = new Date().toISOString();

  if (canUseSupabaseAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from("app_users")
        .update({ ...changes, updated_at: updatedAt })
        .eq("id", userId)
        .select("*")
        .maybeSingle();
      if (!error) return (data as AuthUserRecord | null) || null;
      if (isMissingTableError(error)) {
        markSupabaseAuthUnavailable(error.message);
      } else {
        throw new Error(`Gagal memperbarui akun: ${error.message}`);
      }
    }
  }

  return withLocalAuthLock(async () => {
    const store = await readLocalAuthFile();
    const index = store.users.findIndex((u) => u.id === userId);
    if (index < 0) return null;
    store.users[index] = {
      ...store.users[index],
      ...changes,
      updated_at: updatedAt,
    };
    await writeLocalAuthFile(store);
    return store.users[index];
  });
}

export async function createOtpChallenge(input: {
  email: string;
  purpose: OtpPurpose;
  codeHash: string;
  pendingPayload?: string | null;
  expiresAt: string;
}): Promise<AuthOtpRecord> {
  const now = new Date().toISOString();
  const record: AuthOtpRecord = {
    id: randomUUID(),
    email: input.email.trim().toLowerCase(),
    purpose: input.purpose,
    code_hash: input.codeHash,
    pending_payload: input.pendingPayload || null,
    attempts: 0,
    expires_at: input.expiresAt,
    consumed_at: null,
    created_at: now,
  };

  if (canUseSupabaseAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from("auth_otps")
        .insert(record)
        .select("*")
        .single();
      if (!error && data) return data as AuthOtpRecord;
      if (isMissingTableError(error)) {
        markSupabaseAuthUnavailable(error?.message || "missing table");
      } else {
        throw new Error(error?.message || "Gagal membuat kode verifikasi.");
      }
    }
  }

  return withLocalAuthLock(async () => {
    const store = await readLocalAuthFile();
    store.otps.push(record);
    await writeLocalAuthFile(store);
    return record;
  });
}

export async function getOtpChallengeById(
  id: string
): Promise<AuthOtpRecord | null> {
  if (!id) return null;

  if (canUseSupabaseAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from("auth_otps")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (!error) return (data as AuthOtpRecord | null) || null;
      if (isMissingTableError(error)) {
        markSupabaseAuthUnavailable(error.message);
      } else {
        throw new Error(error.message);
      }
    }
  }

  return withLocalAuthLock(async () => {
    const store = await readLocalAuthFile();
    return store.otps.find((otp) => otp.id === id) || null;
  });
}

export async function updateOtpChallenge(
  id: string,
  changes: Partial<
    Pick<AuthOtpRecord, "attempts" | "consumed_at" | "code_hash" | "expires_at" | "created_at">
  >
): Promise<void> {
  if (canUseSupabaseAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { error } = await supabase
        .from("auth_otps")
        .update(changes)
        .eq("id", id);
      if (!error) return;
      if (isMissingTableError(error)) {
        markSupabaseAuthUnavailable(error.message);
      } else {
        throw new Error(error.message);
      }
    }
  }

  await withLocalAuthLock(async () => {
    const store = await readLocalAuthFile();
    const index = store.otps.findIndex((otp) => otp.id === id);
    if (index >= 0) {
      store.otps[index] = { ...store.otps[index], ...changes };
      await writeLocalAuthFile(store);
    }
  });
}

export async function createSessionRecord(input: {
  userId: string;
  tokenHash: string;
  userAgent?: string | null;
  ipAddress?: string | null;
  expiresAt: string;
}): Promise<AuthSessionRecord> {
  const record: AuthSessionRecord = {
    id: randomUUID(),
    user_id: input.userId,
    token_hash: input.tokenHash,
    user_agent: input.userAgent ? input.userAgent.slice(0, 240) : null,
    ip_address: input.ipAddress ? input.ipAddress.slice(0, 80) : null,
    expires_at: input.expiresAt,
    created_at: new Date().toISOString(),
  };

  if (canUseSupabaseAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from("auth_sessions")
        .insert(record)
        .select("*")
        .single();
      if (!error && data) return data as AuthSessionRecord;
      if (isMissingTableError(error)) {
        markSupabaseAuthUnavailable(error?.message || "missing table");
      } else {
        throw new Error(error?.message || "Gagal membuat sesi login.");
      }
    }
  }

  return withLocalAuthLock(async () => {
    const store = await readLocalAuthFile();
    store.sessions.push(record);
    await writeLocalAuthFile(store);
    return record;
  });
}

export async function findSessionByTokenHash(
  tokenHash: string
): Promise<AuthSessionRecord | null> {
  if (!tokenHash) return null;

  if (canUseSupabaseAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from("auth_sessions")
        .select("*")
        .eq("token_hash", tokenHash)
        .maybeSingle();
      if (!error) return (data as AuthSessionRecord | null) || null;
      if (isMissingTableError(error)) {
        markSupabaseAuthUnavailable(error.message);
      } else {
        throw new Error(error.message);
      }
    }
  }

  return withLocalAuthLock(async () => {
    const store = await readLocalAuthFile();
    return store.sessions.find((s) => s.token_hash === tokenHash) || null;
  });
}

export async function deleteSessionByTokenHash(
  tokenHash: string
): Promise<void> {
  if (!tokenHash) return;

  if (canUseSupabaseAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { error } = await supabase
        .from("auth_sessions")
        .delete()
        .eq("token_hash", tokenHash);
      if (!error) return;
      if (isMissingTableError(error)) {
        markSupabaseAuthUnavailable(error.message);
      }
    }
  }

  await withLocalAuthLock(async () => {
    const store = await readLocalAuthFile();
    store.sessions = store.sessions.filter((s) => s.token_hash !== tokenHash);
    await writeLocalAuthFile(store);
  });
}

export async function deleteAllUserSessions(
  userId: string,
  exceptSessionId?: string
): Promise<void> {
  if (canUseSupabaseAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      let query = supabase
        .from("auth_sessions")
        .delete()
        .eq("user_id", userId);
      if (exceptSessionId) {
        query = query.neq("id", exceptSessionId);
      }
      const { error } = await query;
      if (!error) return;
      if (isMissingTableError(error)) {
        markSupabaseAuthUnavailable(error.message);
      }
    }
  }

  await withLocalAuthLock(async () => {
    const store = await readLocalAuthFile();
    store.sessions = store.sessions.filter(
      (s) =>
        s.user_id !== userId ||
        (exceptSessionId !== undefined && s.id === exceptSessionId)
    );
    await writeLocalAuthFile(store);
  });
}
