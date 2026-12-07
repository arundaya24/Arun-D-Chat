import { createClient, SupabaseClient } from "@supabase/supabase-js";

export function normalizeSupabaseUrl(raw: string): string {
  if (!raw || typeof raw !== "string") return "";
  const cleaned = raw.trim().replace(/^['"]|['"]$/g, "").trim();
  if (!cleaned) return "";

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "";
    }

    const host = parsed.hostname.toLowerCase();

    // Auto-fix when user pastes the Supabase Dashboard URL instead of the Project API URL
    if (host === "supabase.com" || host === "app.supabase.com") {
      const match = /^\/(?:dashboard\/)?project\/([a-z0-9]{15,32})(?:\/|$)/i.exec(
        parsed.pathname
      );
      if (match) {
        return `https://${match[1].toLowerCase()}.supabase.co`;
      }
      return "";
    }

    // Reject Supabase management API URLs (not project REST/Auth endpoints)
    if (host === "api.supabase.com") {
      return "";
    }

    // Strip any accidental subpath (e.g. /rest/v1, /auth/v1, /project/default)
    return parsed.origin;
  } catch {
    return "";
  }
}

const supabaseUrl = normalizeSupabaseUrl(
  process.env.NEXT_PUBLIC_SUPABASE_URL || ""
);
const supabaseAnonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "")
  .trim()
  .replace(/^['"]|['"]$/g, "")
  .trim();
const rawServiceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "")
  .trim()
  .replace(/^['"]|['"]$/g, "")
  .trim();

export function isValidSupabaseUrl(url: string): boolean {
  const normalized = normalizeSupabaseUrl(url);
  if (!normalized) return false;
  if (
    normalized.includes("your-supabase-project") ||
    normalized.includes("your-project") ||
    normalized.includes("placeholder") ||
    normalized.includes("example.com")
  ) {
    return false;
  }
  return true;
}

export function isValidSupabaseKey(key: string): boolean {
  if (!key || typeof key !== "string") return false;
  const normalized = key.trim().replace(/^['"]|['"]$/g, "").trim();
  if (
    /your-|placeholder|example|changeme/i.test(normalized)
  ) {
    return false;
  }
  return normalized.length > 20;
}

function isValidSupabaseServiceRoleKey(key: string): boolean {
  const normalized = key.trim().replace(/^['"]|['"]$/g, "").trim();
  if (!isValidSupabaseKey(normalized) || normalized === supabaseAnonKey) {
    return false;
  }

  if (normalized.startsWith("sb_secret_")) return true;

  const tokenParts = normalized.split(".");
  if (tokenParts.length !== 3) return false;

  try {
    const encodedPayload = tokenParts[1].replace(/-/g, "+").replace(/_/g, "/");
    const paddedPayload = encodedPayload.padEnd(
      Math.ceil(encodedPayload.length / 4) * 4,
      "="
    );
    const payload = JSON.parse(atob(paddedPayload));
    return payload.role === "service_role";
  } catch {
    return false;
  }
}

const supabaseServiceRoleKey = isValidSupabaseServiceRoleKey(rawServiceRoleKey)
  ? rawServiceRoleKey
  : "";

export function isSupabaseConfigured(): boolean {
  return (
    isValidSupabaseUrl(supabaseUrl) &&
    isValidSupabaseServiceRoleKey(supabaseServiceRoleKey)
  );
}

export function hasSupabaseServiceRoleKey(): boolean {
  return isValidSupabaseServiceRoleKey(
    process.env.SUPABASE_SERVICE_ROLE_KEY || ""
  );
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
