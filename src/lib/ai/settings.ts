import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "crypto";
import fs from "fs/promises";
import path from "path";
import { AIProvider } from "@/types";
import {
  getSupabaseAdmin,
  hasSupabaseServiceRoleKey,
  isSupabaseConfigured,
} from "@/lib/supabase";
import { derivePurposeKey } from "@/lib/auth/crypto";

export interface StoredAISettings {
  keys: Partial<Record<AIProvider, string>>;
  defaultModelId: string | null;
  fallbackEnabled: boolean;
  /** Runtime-only flag (never persisted): true for logged-in user sessions. */
  allowServerEnvFallback?: boolean;
}

export type AISettingsScope =
  | {
      mode: "user";
      userId: string;
      cookieSettings?: StoredAISettings | null;
    }
  | {
      mode: "guest";
      guestId: string;
      cookieSettings?: StoredAISettings | null;
    };

export const AI_PROVIDERS: AIProvider[] = [
  "google",
  "openai",
  "anthropic",
  "groq",
  "openrouter",
];

const EMPTY_SETTINGS: StoredAISettings = {
  keys: {},
  defaultModelId: null,
  fallbackEnabled: false,
};

const DATA_ROOT = process.env.VERCEL
  ? path.join("/tmp", ".arun-data")
  : path.join(process.cwd(), ".data");
const USER_SETTINGS_FILE = path.join(DATA_ROOT, "user_ai_settings.enc");
const GUEST_SETTINGS_TTL_MS = 12 * 60 * 60 * 1000;

declare global {
  var __arun_guest_ai_settings:
    | Map<string, { settings: StoredAISettings; updatedAt: number }>
    | undefined;
  var __arun_supabase_user_settings_unavailable: boolean | undefined;
  var __arun_local_user_settings_lock: Promise<void> | undefined;
}

function getGuestSettingsMap(): Map<
  string,
  { settings: StoredAISettings; updatedAt: number }
> {
  if (!globalThis.__arun_guest_ai_settings) {
    globalThis.__arun_guest_ai_settings = new Map();
  }
  const now = Date.now();
  if (globalThis.__arun_guest_ai_settings.size > 100) {
    globalThis.__arun_guest_ai_settings.forEach((entry, key) => {
      if (now - entry.updatedAt > GUEST_SETTINGS_TTL_MS) {
        globalThis.__arun_guest_ai_settings?.delete(key);
      }
    });
  }
  return globalThis.__arun_guest_ai_settings;
}

export function clearGuestAISettings(guestId: string): void {
  if (!guestId) return;
  getGuestSettingsMap().delete(guestId);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

function getEncryptionKey(): Buffer {
  const configured =
    process.env.AI_SETTINGS_ENCRYPTION_KEY?.trim() ||
    process.env.AUTH_SESSION_SECRET?.trim();
  if (configured && !/replace_with|your-/i.test(configured)) {
    if (/^[\da-f]{64}$/i.test(configured)) {
      return Buffer.from(configured, "hex");
    }

    const decoded = Buffer.from(configured, "base64");
    if (decoded.length === 32) {
      return decoded;
    }

    return createHash("sha256").update(configured, "utf8").digest();
  }

  return derivePurposeKey("user-ai-settings");
}

function serializeSettings(value: unknown): StoredAISettings {
  if (!isRecord(value)) {
    throw new Error("Data pengaturan AI tersimpan tidak valid.");
  }

  const keys: StoredAISettings["keys"] = {};
  if (isRecord(value.keys)) {
    for (const provider of AI_PROVIDERS) {
      const key = value.keys[provider];
      if (typeof key === "string" && key.trim()) {
        keys[provider] = key.trim();
      }
    }
  }

  return {
    keys,
    defaultModelId:
      typeof value.defaultModelId === "string" ? value.defaultModelId : null,
    fallbackEnabled: value.fallbackEnabled === true,
  };
}

function encryptSettingsForUser(
  settings: StoredAISettings,
  userId: string
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  cipher.setAAD(Buffer.from(`user-ai-settings:${userId}`, "utf8"));
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(settings), "utf8"),
    cipher.final(),
  ]);
  return `${iv.toString("hex")}.${cipher.getAuthTag().toString("hex")}.${encrypted.toString("base64")}`;
}

function decryptSettingsForUser(
  payload: string,
  userId: string
): StoredAISettings {
  const [ivHex, authTagHex, ciphertext] = payload.split(".");
  if (!ivHex || !authTagHex || !ciphertext) {
    throw new Error("Format pengaturan AI terenkripsi tidak valid.");
  }

  const decipher = createDecipheriv(
    "aes-256-gcm",
    getEncryptionKey(),
    Buffer.from(ivHex, "hex")
  );
  decipher.setAAD(Buffer.from(`user-ai-settings:${userId}`, "utf8"));
  decipher.setAuthTag(Buffer.from(authTagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");

  return serializeSettings(JSON.parse(decrypted));
}

function usesSupabaseUserSettingsTable(): boolean {
  return (
    !globalThis.__arun_supabase_user_settings_unavailable &&
    isSupabaseConfigured() &&
    hasSupabaseServiceRoleKey()
  );
}

function usesSupabaseAdminMetadata(): boolean {
  return isSupabaseConfigured() && hasSupabaseServiceRoleKey();
}

async function withLocalUserSettingsLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = globalThis.__arun_local_user_settings_lock || Promise.resolve();
  let release!: () => void;
  globalThis.__arun_local_user_settings_lock = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

async function readLocalSettingsMap(): Promise<Record<string, string>> {
  try {
    const raw = await fs.readFile(USER_SETTINGS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return isRecord(parsed) ? (parsed as Record<string, string>) : {};
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") {
      return {};
    }
    throw error;
  }
}

async function writeLocalSettingsMap(
  map: Record<string, string>
): Promise<void> {
  const directory = path.dirname(USER_SETTINGS_FILE);
  await fs.mkdir(directory, { recursive: true });
  const temporaryFile = `${USER_SETTINGS_FILE}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(temporaryFile, JSON.stringify(map), {
      encoding: "utf8",
      mode: 0o600,
    });
    await fs.rename(temporaryFile, USER_SETTINGS_FILE);
  } catch (error) {
    await fs.rm(temporaryFile, { force: true });
    throw error;
  }
}

export async function loadAISettings(
  scope?: AISettingsScope | null
): Promise<StoredAISettings> {
  if (!scope) {
    return { ...EMPTY_SETTINGS, keys: {}, allowServerEnvFallback: false };
  }

  if (scope.mode === "guest") {
    // Prefer encrypted HttpOnly session cookie (works across stateless Vercel serverless lambdas!)
    if (scope.cookieSettings) {
      return {
        ...serializeSettings(scope.cookieSettings),
        allowServerEnvFallback: false,
      };
    }
    const entry = getGuestSettingsMap().get(scope.guestId);
    if (!entry) return { ...EMPTY_SETTINGS, keys: {}, allowServerEnvFallback: false };
    return {
      ...entry.settings,
      keys: { ...entry.settings.keys },
      allowServerEnvFallback: false,
    };
  }

  const { userId } = scope;
  const withUserFallback = (loaded: StoredAISettings): StoredAISettings => ({
    ...loaded,
    allowServerEnvFallback: true,
  });

  if (usesSupabaseUserSettingsTable()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from("user_ai_settings")
        .select("encrypted_payload")
        .eq("user_id", userId)
        .maybeSingle();
      if (!error) {
        if (data?.encrypted_payload) {
          return withUserFallback(
            decryptSettingsForUser(data.encrypted_payload, userId)
          );
        }
        return withUserFallback({ ...EMPTY_SETTINGS, keys: {} });
      }
      if (isMissingTableError(error)) {
        globalThis.__arun_supabase_user_settings_unavailable = true;
        console.warn(
          "Tabel user_ai_settings belum dimigrasi; menggunakan Supabase Auth app_metadata terenkripsi."
        );
      } else {
        throw new Error("Gagal membaca pengaturan AI pengguna.");
      }
    }
  }

  // Zero-migration Vercel-safe persistent storage via Supabase Auth app_metadata
  if (usesSupabaseAdminMetadata()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase.auth.admin.getUserById(userId);
      const encrypted = data?.user?.app_metadata?.arun_ai_settings;
      if (!error && typeof encrypted === "string" && encrypted) {
        return withUserFallback(decryptSettingsForUser(encrypted, userId));
      }
      return withUserFallback({ ...EMPTY_SETTINGS, keys: {} });
    }
  }

  // When no persistent Supabase backend is configured (e.g. Vercel stateless lambdas),
  // prefer the encrypted HttpOnly cookie synced on every save/delete so all lambdas stay consistent.
  if (scope.cookieSettings) {
    return withUserFallback(serializeSettings(scope.cookieSettings));
  }

  return withLocalUserSettingsLock(async () => {
    const map = await readLocalSettingsMap();
    const payload = map[userId];
    if (!payload) return withUserFallback({ ...EMPTY_SETTINGS, keys: {} });
    return withUserFallback(decryptSettingsForUser(payload, userId));
  });
}

export async function saveAISettings(
  settings: StoredAISettings,
  scope: AISettingsScope
): Promise<StoredAISettings> {
  const normalized = serializeSettings(settings);

  if (scope.mode === "guest") {
    getGuestSettingsMap().set(scope.guestId, {
      settings: normalized,
      updatedAt: Date.now(),
    });
    return normalized;
  }

  const { userId } = scope;
  const payload = encryptSettingsForUser(normalized, userId);

  if (usesSupabaseUserSettingsTable()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { error } = await supabase.from("user_ai_settings").upsert(
        {
          user_id: userId,
          encrypted_payload: payload,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );
      if (!error) return normalized;
      if (isMissingTableError(error)) {
        globalThis.__arun_supabase_user_settings_unavailable = true;
        console.warn(
          "Tabel user_ai_settings belum dimigrasi; menyimpan terenkripsi di Supabase Auth app_metadata."
        );
      } else {
        throw new Error("Gagal menyimpan pengaturan AI pengguna.");
      }
    }
  }

  if (usesSupabaseAdminMetadata()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error: getErr } =
        await supabase.auth.admin.getUserById(userId);
      if (getErr || !data?.user) {
        throw new Error("Akun pengguna tidak ditemukan.");
      }
      const { error: updErr } = await supabase.auth.admin.updateUserById(
        userId,
        {
          app_metadata: {
            ...(data.user.app_metadata || {}),
            arun_ai_settings: payload,
          },
        }
      );
      if (updErr) {
        throw new Error("Gagal menyimpan API key pengguna.");
      }
      return normalized;
    }
  }

  await withLocalUserSettingsLock(async () => {
    const map = await readLocalSettingsMap();
    map[userId] = payload;
    await writeLocalSettingsMap(map);
  });
  return normalized;
}

export async function deleteUserAISettings(userId: string): Promise<void> {
  if (!userId) {
    throw new Error("ID pengguna wajib disertakan untuk menghapus pengaturan AI.");
  }

  if (usesSupabaseUserSettingsTable()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { error } = await supabase
        .from("user_ai_settings")
        .delete()
        .eq("user_id", userId);
      if (error && !isMissingTableError(error)) {
        throw new Error("Gagal menghapus pengaturan API AI pengguna.");
      }
      if (error) {
        globalThis.__arun_supabase_user_settings_unavailable = true;
      }
    }
  }

  await withLocalUserSettingsLock(async () => {
    const map = await readLocalSettingsMap();
    if (userId in map) {
      delete map[userId];
      await writeLocalSettingsMap(map);
    }
  });
}

function getServerFallbackKey(provider: AIProvider): string | null {
  const envNameByProvider: Partial<Record<AIProvider, string | undefined>> = {
    google: process.env.GOOGLE_GENERATIVE_AI_API_KEY,
    groq: process.env.GROQ_API_KEY,
    openrouter: process.env.OPENROUTER_API_KEY,
  };
  const raw = (envNameByProvider[provider] || "")
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .trim();
  if (!raw || /your_|placeholder|example/i.test(raw)) {
    return null;
  }
  return raw;
}

/**
 * Returns the user's own configured API key, or falls back to the server's
 * default Google/Groq/OpenRouter API keys for authenticated users when none is configured.
 * Guest sessions remain isolated and never inherit server env keys.
 */
export function getProviderKey(
  settings: StoredAISettings,
  provider: AIProvider
): string | null {
  const storedKey = settings.keys[provider]?.trim();
  if (storedKey) return storedKey;
  if (settings.allowServerEnvFallback) {
    return getServerFallbackKey(provider);
  }
  return null;
}

export function getProviderKeySource(
  settings: StoredAISettings,
  provider: AIProvider
): "stored" | "environment" | "missing" {
  if (settings.keys[provider]?.trim()) return "stored";
  if (settings.allowServerEnvFallback && getServerFallbackKey(provider)) {
    return "environment";
  }
  return "missing";
}
