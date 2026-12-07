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
  session_version?: number;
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

const DATA_ROOT = process.env.VERCEL
  ? path.join("/tmp", ".arun-data")
  : path.join(process.cwd(), ".data");
const LOCAL_AUTH_FILE = path.join(DATA_ROOT, "auth_store.enc");
const LOCAL_AUTH_AAD = "arun-auth-store:v1";
const STATELESS_OTP_PREFIX = "otp2.";
const STATELESS_OTP_AAD = "arun-stateless-otp:v1";

declare global {
  var __arun_supabase_auth_tables_unavailable: boolean | undefined;
  var __arun_local_auth_lock: Promise<void> | undefined;
  var __arun_consumed_stateless_otps: Map<string, number> | undefined;
  var __arun_stateless_otp_attempts: Map<string, number> | undefined;
}

function getConsumedStatelessOtps(): Map<string, number> {
  if (!globalThis.__arun_consumed_stateless_otps) {
    globalThis.__arun_consumed_stateless_otps = new Map();
  }
  const now = Date.now();
  if (globalThis.__arun_consumed_stateless_otps.size > 200) {
    globalThis.__arun_consumed_stateless_otps.forEach((exp, key) => {
      if (exp < now) globalThis.__arun_consumed_stateless_otps?.delete(key);
    });
  }
  return globalThis.__arun_consumed_stateless_otps;
}

function getStatelessOtpAttempts(): Map<string, number> {
  if (!globalThis.__arun_stateless_otp_attempts) {
    globalThis.__arun_stateless_otp_attempts = new Map();
  }
  return globalThis.__arun_stateless_otp_attempts;
}

export function canUseSupabaseAuthTables(): boolean {
  return (
    !globalThis.__arun_supabase_auth_tables_unavailable &&
    isSupabaseConfigured() &&
    hasSupabaseServiceRoleKey()
  );
}

function canUseSupabaseAdminAuth(): boolean {
  return isSupabaseConfigured() && hasSupabaseServiceRoleKey();
}

/**
 * True when user records live in a store shared by every server instance
 * (Supabase, or the single local `.data/` file outside Vercel).
 * On Vercel without Supabase, `/tmp` is per-lambda and NOT authoritative.
 */
export function hasSharedPersistentUserStore(): boolean {
  return canUseSupabaseAdminAuth() || !process.env.VERCEL;
}

function isMissingTableError(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = error.code || "";
  const msg = (error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("could not find the table") ||
    msg.includes("does not exist") ||
    msg.includes("invalid path specified")
  );
}

function markSupabaseAuthUnavailable(reason: string) {
  if (!globalThis.__arun_supabase_auth_tables_unavailable) {
    globalThis.__arun_supabase_auth_tables_unavailable = true;
    console.warn(
      `Tabel public.app_users Supabase belum dimigrasi (${reason}); menggunakan Supabase Auth metadata & token terenkripsi otomatis.`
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

// =========================================================================
// Supabase Built-in Auth (`auth.users.app_metadata`) Zero-Migration Adapter
// Works persistently on Vercel Serverless even before running schema.sql!
// =========================================================================

function extractRecordFromSupabaseAuthUser(authUser: {
  id: string;
  email?: string;
  created_at?: string;
  updated_at?: string;
  app_metadata?: Record<string, unknown>;
}): AuthUserRecord | null {
  const meta = authUser.app_metadata?.arun_profile;
  if (!meta || typeof meta !== "object") return null;
  const profile = meta as Record<string, unknown>;
  if (typeof profile.password_hash !== "string" || !profile.password_hash) {
    return null;
  }
  const email = (
    typeof profile.email === "string" ? profile.email : authUser.email || ""
  )
    .trim()
    .toLowerCase();
  if (!email) return null;

  return {
    id: authUser.id,
    email,
    password_hash: profile.password_hash,
    display_name:
      typeof profile.display_name === "string" && profile.display_name.trim()
        ? profile.display_name.trim()
        : email.split("@")[0] || "Pengguna",
    google_sub:
      typeof profile.google_sub === "string" ? profile.google_sub : null,
    google_email:
      typeof profile.google_email === "string" ? profile.google_email : email,
    google_avatar_url:
      typeof profile.google_avatar_url === "string"
        ? profile.google_avatar_url
        : null,
    email_verified: profile.email_verified !== false,
    failed_login_attempts:
      typeof profile.failed_login_attempts === "number"
        ? profile.failed_login_attempts
        : 0,
    locked_until:
      typeof profile.locked_until === "string" ? profile.locked_until : null,
    session_version:
      typeof profile.session_version === "number" ? profile.session_version : 1,
    created_at:
      typeof profile.created_at === "string"
        ? profile.created_at
        : authUser.created_at || new Date().toISOString(),
    updated_at:
      typeof profile.updated_at === "string"
        ? profile.updated_at
        : authUser.updated_at || new Date().toISOString(),
  };
}

async function listSupabaseAuthUsers(): Promise<
  Array<{
    id: string;
    email?: string;
    created_at?: string;
    updated_at?: string;
    app_metadata?: Record<string, unknown>;
  }>
> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return [];
  const allUsers: Array<{
    id: string;
    email?: string;
    created_at?: string;
    updated_at?: string;
    app_metadata?: Record<string, unknown>;
  }> = [];

  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({
      page,
      perPage: 200,
    });
    if (error || !data?.users?.length) break;
    allUsers.push(...data.users);
    if (data.users.length < 200) break;
  }
  return allUsers;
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

  if (canUseSupabaseAuthTables()) {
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

  if (canUseSupabaseAdminAuth()) {
    const users = await listSupabaseAuthUsers();
    for (const authUser of users) {
      const record = extractRecordFromSupabaseAuthUser(authUser);
      if (record && record.email === normalized) {
        return record;
      }
    }
    return null;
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

  if (canUseSupabaseAuthTables()) {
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

  if (canUseSupabaseAdminAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase.auth.admin.getUserById(id);
      if (!error && data?.user) {
        return extractRecordFromSupabaseAuthUser(data.user);
      }
    }
    return null;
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

  if (canUseSupabaseAuthTables()) {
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

  if (canUseSupabaseAdminAuth()) {
    const users = await listSupabaseAuthUsers();
    for (const authUser of users) {
      const record = extractRecordFromSupabaseAuthUser(authUser);
      if (record && record.google_sub === googleSub) {
        return record;
      }
    }
    return null;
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
  if (!hasSharedPersistentUserStore()) {
    throw new Error(
      "Akun tidak dapat dibuat karena penyimpanan persisten Supabase belum dikonfigurasi untuk Vercel."
    );
  }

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
    session_version: 1,
    created_at: now,
    updated_at: now,
  };

  if (canUseSupabaseAuthTables()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { session_version: _sv, ...dbRow } = record;
      void _sv;
      const { data, error } = await supabase
        .from("app_users")
        .insert(dbRow)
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

  if (canUseSupabaseAdminAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      // If Supabase signInWithOtp already created a bare auth.users row for this email, attach our profile to it!
      const existingAuthUsers = await listSupabaseAuthUsers();
      const existingAuthUser = existingAuthUsers.find(
        (u) => (u.email || "").trim().toLowerCase() === normalizedEmail
      );

      if (existingAuthUser) {
        const existingProfile = extractRecordFromSupabaseAuthUser(existingAuthUser);
        if (existingProfile) {
          throw new Error("Email ini sudah terdaftar.");
        }
        const attachedProfile = { ...record, id: existingAuthUser.id };
        const { data, error } = await supabase.auth.admin.updateUserById(
          existingAuthUser.id,
          {
            email_confirm: true,
            app_metadata: {
              ...(existingAuthUser.app_metadata || {}),
              arun_profile: attachedProfile,
            },
          }
        );
        if (error || !data?.user) {
          throw new Error(error?.message || "Gagal menyimpan akun pengguna.");
        }
        return attachedProfile;
      }

      const { data, error } = await supabase.auth.admin.createUser({
        email: normalizedEmail,
        email_confirm: true,
        password: randomBytes(24).toString("hex"),
        app_metadata: {
          arun_profile: record,
        },
      });
      if (error || !data?.user) {
        throw new Error(error?.message || "Gagal membuat akun pengguna.");
      }
      const created = { ...record, id: data.user.id };
      await supabase.auth.admin.updateUserById(data.user.id, {
        app_metadata: {
          ...(data.user.app_metadata || {}),
          arun_profile: created,
        },
      });
      return created;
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
      | "session_version"
    >
  >
): Promise<AuthUserRecord | null> {
  const updatedAt = new Date().toISOString();

  if (canUseSupabaseAuthTables()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { session_version: _sv, ...dbChanges } = changes;
      void _sv;
      const { data, error } = await supabase
        .from("app_users")
        .update({ ...dbChanges, updated_at: updatedAt })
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

  if (canUseSupabaseAdminAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data: existing, error: getErr } =
        await supabase.auth.admin.getUserById(userId);
      if (getErr || !existing?.user) return null;
      const currentProfile = extractRecordFromSupabaseAuthUser(existing.user);
      if (!currentProfile) return null;

      const nextProfile: AuthUserRecord = {
        ...currentProfile,
        ...changes,
        updated_at: updatedAt,
      };
      const updatePayload: {
        email?: string;
        app_metadata: Record<string, unknown>;
      } = {
        app_metadata: {
          ...(existing.user.app_metadata || {}),
          arun_profile: nextProfile,
        },
      };
      if (changes.email && changes.email !== existing.user.email) {
        updatePayload.email = changes.email;
      }
      const { error: updErr } = await supabase.auth.admin.updateUserById(
        userId,
        updatePayload
      );
      if (updErr) {
        throw new Error(`Gagal memperbarui profil akun: ${updErr.message}`);
      }
      return nextProfile;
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
  const baseRecord: AuthOtpRecord = {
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

  if (canUseSupabaseAuthTables()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from("auth_otps")
        .insert(baseRecord)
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

  // Serverless-safe stateless encrypted challenge token when DB table is not migrated yet
  const tokenId = `${STATELESS_OTP_PREFIX}${encryptAuthBlob(baseRecord, STATELESS_OTP_AAD)}`;
  return { ...baseRecord, id: tokenId };
}

export async function getOtpChallengeById(
  id: string
): Promise<AuthOtpRecord | null> {
  if (!id) return null;

  if (id.startsWith(STATELESS_OTP_PREFIX)) {
    try {
      const raw = id.slice(STATELESS_OTP_PREFIX.length);
      const decoded = decryptAuthBlob<AuthOtpRecord>(raw, STATELESS_OTP_AAD);
      const consumedAt = getConsumedStatelessOtps().has(decoded.id)
        ? new Date().toISOString()
        : null;
      const attempts = getStatelessOtpAttempts().get(decoded.id) || 0;
      return {
        ...decoded,
        id,
        attempts,
        consumed_at: consumedAt,
      };
    } catch {
      return null;
    }
  }

  if (canUseSupabaseAuthTables()) {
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
    Pick<
      AuthOtpRecord,
      "attempts" | "consumed_at" | "code_hash" | "expires_at" | "created_at"
    >
  >
): Promise<string> {
  if (id.startsWith(STATELESS_OTP_PREFIX)) {
    try {
      const raw = id.slice(STATELESS_OTP_PREFIX.length);
      const decoded = decryptAuthBlob<AuthOtpRecord>(raw, STATELESS_OTP_AAD);
      if (typeof changes.attempts === "number") {
        getStatelessOtpAttempts().set(decoded.id, changes.attempts);
      }
      if (changes.consumed_at) {
        getConsumedStatelessOtps().set(
          decoded.id,
          new Date(decoded.expires_at).getTime() + 60_000
        );
      }
      if (changes.code_hash || changes.expires_at || changes.created_at) {
        const refreshed: AuthOtpRecord = {
          ...decoded,
          id: randomUUID(),
          code_hash: changes.code_hash || decoded.code_hash,
          expires_at: changes.expires_at || decoded.expires_at,
          created_at: changes.created_at || decoded.created_at,
          attempts: 0,
          consumed_at: null,
        };
        return `${STATELESS_OTP_PREFIX}${encryptAuthBlob(refreshed, STATELESS_OTP_AAD)}`;
      }
    } catch {}
    return id;
  }

  if (canUseSupabaseAuthTables()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { error } = await supabase
        .from("auth_otps")
        .update(changes)
        .eq("id", id);
      if (!error) return id;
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
  return id;
}

export async function createSessionRecord(input: {
  userId: string;
  tokenHash: string;
  userAgent?: string | null;
  ipAddress?: string | null;
  expiresAt: string;
}): Promise<AuthSessionRecord | null> {
  const record: AuthSessionRecord = {
    id: randomUUID(),
    user_id: input.userId,
    token_hash: input.tokenHash,
    user_agent: input.userAgent ? input.userAgent.slice(0, 240) : null,
    ip_address: input.ipAddress ? input.ipAddress.slice(0, 80) : null,
    expires_at: input.expiresAt,
    created_at: new Date().toISOString(),
  };

  if (canUseSupabaseAuthTables()) {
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
        return null;
      }
      throw new Error(error?.message || "Gagal membuat sesi login.");
    }
  }

  return null;
}

export async function findSessionByTokenHash(
  tokenHash: string
): Promise<AuthSessionRecord | null> {
  if (!tokenHash) return null;

  if (canUseSupabaseAuthTables()) {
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

  return null;
}

export async function deleteSessionByTokenHash(
  tokenHash: string
): Promise<void> {
  if (!tokenHash) return;

  if (canUseSupabaseAuthTables()) {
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
}

export async function deleteAllUserSessions(
  userId: string,
  exceptSessionId?: string
): Promise<void> {
  if (canUseSupabaseAuthTables()) {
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

  // Bump session_version in Supabase Auth metadata to invalidate all older stateless tokens!
  const user = await findUserById(userId);
  if (user) {
    await updateUserRecord(userId, {
      session_version: (user.session_version || 1) + 1,
    }).catch(() => {});
  }
}

export async function deleteUserRecord(
  userId: string,
  email: string
): Promise<void> {
  const normalizedEmail = email.trim().toLowerCase();

  if (canUseSupabaseAuthTables()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { error: otpError } = await supabase
        .from("auth_otps")
        .delete()
        .eq("email", normalizedEmail);
      if (otpError && !isMissingTableError(otpError)) {
        throw new Error(`Gagal menghapus kode autentikasi: ${otpError.message}`);
      }
      if (otpError) markSupabaseAuthUnavailable(otpError.message);

      const { error } = await supabase
        .from("app_users")
        .delete()
        .eq("id", userId);
      if (!error) return;
      if (!isMissingTableError(error)) {
        throw new Error(`Gagal menghapus akun: ${error.message}`);
      }
      markSupabaseAuthUnavailable(error.message);
    }
  }

  if (canUseSupabaseAdminAuth()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { error } = await supabase.auth.admin.deleteUser(userId);
      if (error) {
        throw new Error(`Gagal menghapus akun Supabase: ${error.message}`);
      }
      return;
    }
  }

  await withLocalAuthLock(async () => {
    const store = await readLocalAuthFile();
    store.users = store.users.filter((user) => user.id !== userId);
    store.sessions = store.sessions.filter(
      (session) => session.user_id !== userId
    );
    store.otps = store.otps.filter((otp) => otp.email !== normalizedEmail);
    await writeLocalAuthFile(store);
  });
}
