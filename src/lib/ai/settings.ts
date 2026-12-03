import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from "crypto";
import fs from "fs/promises";
import path from "path";
import { AIProvider } from "@/types";
import {
  getSupabaseAdmin,
  hasSupabaseServiceRoleKey,
  isSupabaseConfigured,
} from "@/lib/supabase";

export interface StoredAISettings {
  keys: Partial<Record<AIProvider, string>>;
  defaultModelId: string | null;
  fallbackEnabled: boolean;
}

export const AI_PROVIDERS: AIProvider[] = [
  "google",
  "openai",
  "anthropic",
  "groq",
  "openrouter",
  "kimi",
];

const EMPTY_SETTINGS: StoredAISettings = {
  keys: {},
  defaultModelId: null,
  fallbackEnabled: false,
};
const SETTINGS_FILE = path.join(process.cwd(), ".data", "ai_provider_settings.enc");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getEncryptionKey(): Buffer {
  const configured = process.env.AI_SETTINGS_ENCRYPTION_KEY?.trim();
  if (!configured) {
    throw new Error("AI_SETTINGS_ENCRYPTION_KEY belum dikonfigurasi.");
  }

  if (/^[\da-f]{64}$/i.test(configured)) {
    return Buffer.from(configured, "hex");
  }

  const decoded = Buffer.from(configured, "base64");
  if (decoded.length !== 32) {
    throw new Error(
      "AI_SETTINGS_ENCRYPTION_KEY harus berupa 32 byte (64 karakter hex atau base64)."
    );
  }
  return decoded;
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

function encryptSettings(settings: StoredAISettings): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(settings), "utf8"),
    cipher.final(),
  ]);
  return `${iv.toString("hex")}.${cipher.getAuthTag().toString("hex")}.${encrypted.toString("base64")}`;
}

function decryptSettings(payload: string): StoredAISettings {
  const [ivHex, authTagHex, ciphertext] = payload.split(".");
  if (!ivHex || !authTagHex || !ciphertext) {
    throw new Error("Format pengaturan AI terenkripsi tidak valid.");
  }

  const decipher = createDecipheriv(
    "aes-256-gcm",
    getEncryptionKey(),
    Buffer.from(ivHex, "hex")
  );
  decipher.setAuthTag(Buffer.from(authTagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");

  return serializeSettings(JSON.parse(decrypted));
}

function usesSupabaseSettings(): boolean {
  return isSupabaseConfigured() && hasSupabaseServiceRoleKey();
}

export async function loadAISettings(): Promise<StoredAISettings> {
  if (usesSupabaseSettings()) {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      throw new Error("Koneksi penyimpanan pengaturan AI tidak tersedia.");
    }
    const { data, error } = await supabase
      .from("ai_provider_settings")
      .select("encrypted_payload")
      .eq("id", "global")
      .maybeSingle();
    if (error) {
      throw new Error(
        "Gagal membaca pengaturan AI. Pastikan migrasi schema.sql sudah diterapkan."
      );
    }
    if (data?.encrypted_payload) {
      return decryptSettings(data.encrypted_payload);
    }
    return { ...EMPTY_SETTINGS, keys: {} };
  }

  try {
    const payload = await fs.readFile(SETTINGS_FILE, "utf8");
    return decryptSettings(payload);
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") {
      return { ...EMPTY_SETTINGS, keys: {} };
    }
    throw error;
  }
}

export async function saveAISettings(
  settings: StoredAISettings
): Promise<void> {
  const payload = encryptSettings(serializeSettings(settings));

  if (usesSupabaseSettings()) {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      throw new Error("Koneksi penyimpanan pengaturan AI tidak tersedia.");
    }
    const { error } = await supabase.from("ai_provider_settings").upsert(
      {
        id: "global",
        encrypted_payload: payload,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" }
    );
    if (error) {
      throw new Error(
        "Gagal menyimpan pengaturan AI. Pastikan migrasi schema.sql sudah diterapkan."
      );
    }
    return;
  }

  const directory = path.dirname(SETTINGS_FILE);
  await fs.mkdir(directory, { recursive: true });
  const temporaryFile = `${SETTINGS_FILE}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(temporaryFile, payload, {
      encoding: "utf8",
      mode: 0o600,
    });
    await fs.rename(temporaryFile, SETTINGS_FILE);
  } catch (error) {
    await fs.rm(temporaryFile, { force: true });
    throw error;
  }
}

export function getProviderKey(
  settings: StoredAISettings,
  provider: AIProvider
): string | null {
  const storedKey = settings.keys[provider]?.trim();
  if (storedKey) return storedKey;

  const environmentKeys: Record<AIProvider, string | undefined> = {
    google: process.env.GOOGLE_GENERATIVE_AI_API_KEY,
    openai: process.env.OPENAI_API_KEY,
    anthropic: process.env.ANTHROPIC_API_KEY,
    groq: process.env.GROQ_API_KEY,
    openrouter: process.env.OPENROUTER_API_KEY,
    kimi: process.env.KIMI_API_KEY || process.env.MOONSHOT_API_KEY,
  };
  const environmentKey = environmentKeys[provider]?.trim();
  return environmentKey || null;
}

export function getProviderKeySource(
  settings: StoredAISettings,
  provider: AIProvider
): "stored" | "environment" | "missing" {
  if (settings.keys[provider]?.trim()) return "stored";
  const environmentKey = getProviderKey(
    { ...settings, keys: {} },
    provider
  );
  return environmentKey ? "environment" : "missing";
}

export function verifyAISettingsPassword(candidate: string): boolean {
  const configured = process.env.AI_SETTINGS_PASSWORD;
  if (!configured || !candidate) return false;
  const expectedBuffer = Buffer.from(configured, "utf8");
  const candidateBuffer = Buffer.from(candidate, "utf8");
  return (
    expectedBuffer.length === candidateBuffer.length &&
    timingSafeEqual(expectedBuffer, candidateBuffer)
  );
}

export function hasAISettingsPassword(): boolean {
  return Boolean(process.env.AI_SETTINGS_PASSWORD);
}
