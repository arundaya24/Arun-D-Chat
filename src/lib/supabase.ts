import { createClient, SupabaseClient } from "@supabase/supabase-js";

const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
const supabaseAnonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "").trim();
const rawServiceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

export function isValidSupabaseUrl(url: string): boolean {
  if (!url || typeof url !== "string") return false;
  const normalized = url.trim();
  if (
    normalized.includes("your-supabase-project") ||
    normalized.includes("your-project") ||
    normalized.includes("placeholder") ||
    normalized.includes("example.com")
  ) {
    return false;
  }
  try {
    const parsed = new URL(normalized);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function isValidSupabaseKey(key: string): boolean {
  if (!key || typeof key !== "string") return false;
  const normalized = key.trim();
  if (
    /your-|placeholder|example|changeme/i.test(normalized)
  ) {
    return false;
  }
  return normalized.length > 20;
}

const supabaseServiceRoleKey = isValidSupabaseKey(rawServiceRoleKey)
  ? rawServiceRoleKey
  : supabaseAnonKey;

export function isSupabaseConfigured(): boolean {
  return (
    isValidSupabaseUrl(supabaseUrl) &&
    isValidSupabaseKey(supabaseServiceRoleKey)
  );
}

export function hasSupabaseServiceRoleKey(): boolean {
  return isValidSupabaseKey(process.env.SUPABASE_SERVICE_ROLE_KEY || "");
}

let cachedAdminClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseConfigured()) {
    return null;
  }
  if (!cachedAdminClient) {
    cachedAdminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return cachedAdminClient;
}

export const supabasePublic =
  isValidSupabaseUrl(supabaseUrl) && isValidSupabaseKey(supabaseAnonKey)
    ? createClient(supabaseUrl, supabaseAnonKey)
    : null;
