import dns from "node:dns/promises";
import { createClient } from "@supabase/supabase-js";
import nodemailer from "nodemailer";
import {
  isValidSupabaseKey,
  isValidSupabaseUrl,
  normalizeSupabaseUrl,
} from "@/lib/supabase";

const EMAIL_FORMAT_REGEX =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

const GOOGLE_DIRECT_DOMAINS = new Set(["gmail.com", "googlemail.com"]);
const GOOGLE_MX_SUFFIXES = [
  "google.com",
  "googlemail.com",
  "smtp.google.com",
  "aspmx.l.google.com",
];

export class EmailDeliveryConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailDeliveryConfigError";
  }
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isBasicEmailValid(email: string): boolean {
  const normalized = normalizeEmail(email);
  return (
    normalized.length >= 6 &&
    normalized.length <= 254 &&
    !normalized.includes("..") &&
    EMAIL_FORMAT_REGEX.test(normalized)
  );
}

async function resolveMxWithTimeout(
  domain: string,
  timeoutMs = 4500
): Promise<Array<{ exchange: string; priority: number }>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("MX lookup timeout")), timeoutMs);
  });
  try {
    return await Promise.race([dns.resolveMx(domain), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function validateGoogleEmailAddress(rawEmail: string): Promise<{
  valid: boolean;
  normalizedEmail: string;
  error?: string;
}> {
  const normalizedEmail = normalizeEmail(rawEmail);
  if (!isBasicEmailValid(normalizedEmail)) {
    return {
      valid: false,
      normalizedEmail,
      error: "Format email tidak valid.",
    };
  }

  const domain = normalizedEmail.split("@")[1];
  if (!domain) {
    return {
      valid: false,
      normalizedEmail,
      error: "Format email tidak valid.",
    };
  }

  if (GOOGLE_DIRECT_DOMAINS.has(domain)) {
    const localPart = normalizedEmail.split("@")[0];
    if (
      localPart.length < 3 ||
      localPart.length > 64 ||
      localPart.startsWith(".") ||
      localPart.endsWith(".")
    ) {
      return {
        valid: false,
        normalizedEmail,
        error: "Alamat akun Gmail tidak valid.",
      };
    }
    return { valid: true, normalizedEmail };
  }

  // Allow Google Workspace custom domains only if their MX records point to Google Mail servers.
  try {
    const mxRecords = await resolveMxWithTimeout(domain);
    if (!mxRecords || mxRecords.length === 0) {
      return {
        valid: false,
        normalizedEmail,
        error: "Domain email tidak ditemukan atau tidak menerima email.",
      };
    }

    const usesGoogleMail = mxRecords.some((record) => {
      const host = record.exchange.toLowerCase().replace(/\.$/, "");
      return GOOGLE_MX_SUFFIXES.some(
        (suffix) => host === suffix || host.endsWith(`.${suffix}`)
      );
    });

    if (!usesGoogleMail) {
      return {
        valid: false,
        normalizedEmail,
        error:
          "Harap gunakan akun Google (@gmail.com atau domain Google Workspace yang valid).",
      };
    }

    return { valid: true, normalizedEmail };
  } catch {
    return {
      valid: false,
      normalizedEmail,
      error:
        "Email atau domain Google tidak ditemukan. Pastikan alamat email aktif dan valid.",
    };
  }
}

function getSmtpConfig(): {
  url?: string;
  host?: string;
  port?: number;
  user?: string;
  pass?: string;
  from?: string;
} | null {
  const smtpUrl = process.env.SMTP_URL?.trim();
  if (smtpUrl && /^smtps?:\/\//i.test(smtpUrl)) {
    return {
      url: smtpUrl,
      from:
        process.env.EMAIL_FROM?.trim() ||
        process.env.SMTP_USER?.trim() ||
        process.env.GMAIL_USER?.trim() ||
        undefined,
    };
  }

  const smtpUser = (
    process.env.SMTP_USER ||
    process.env.GMAIL_USER ||
    process.env.EMAIL_USER ||
    ""
  ).trim();
  const rawPass = (
    process.env.SMTP_PASS ||
    process.env.GMAIL_APP_PASSWORD ||
    process.env.EMAIL_PASS ||
    ""
  ).trim();

  if (!smtpUser || !rawPass) return null;

  const isGmailUser = /@(gmail|googlemail)\.com$/i.test(smtpUser);
  const smtpHost =
    process.env.SMTP_HOST?.trim() || (isGmailUser ? "smtp.gmail.com" : "");
  const smtpPort = Number(process.env.SMTP_PORT || "465");
  const isGmailHost =
    isGmailUser || smtpHost.toLowerCase() === "smtp.gmail.com";
  // Google App Passwords are often pasted with spaces (e.g. "abcd efgh ijkl mnop")
  const smtpPass = isGmailHost ? rawPass.replace(/\s+/g, "") : rawPass;

  return {
    host: smtpHost,
    port: Number.isFinite(smtpPort) ? smtpPort : 465,
    user: smtpUser,
    pass: smtpPass,
    from: process.env.EMAIL_FROM?.trim() || `Arun-D'Chat <${smtpUser}>`,
  };
}

function createEphemeralSupabaseAuthClient() {
  const url = normalizeSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL || "");
  const rawAnon = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "")
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .trim();
  const rawService = (process.env.SUPABASE_SERVICE_ROLE_KEY || "")
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .trim();
  const key = isValidSupabaseKey(rawAnon)
    ? rawAnon
    : isValidSupabaseKey(rawService)
      ? rawService
      : "";
  if (!isValidSupabaseUrl(url) || !key) return null;
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export function isEmailDeliveryConfigured(): boolean {
  const hasResend = Boolean(process.env.RESEND_API_KEY?.trim());
  const hasSmtp = Boolean(getSmtpConfig());
  const hasSupabaseAuth = Boolean(createEphemeralSupabaseAuthClient());
  return hasResend || hasSmtp || hasSupabaseAuth;
}

export async function verifySupabaseEmailOtp(
  email: string,
  code: string
): Promise<boolean> {
  const client = createEphemeralSupabaseAuthClient();
  if (!client) return false;
  const normalized = normalizeEmail(email);
  const cleanCode = code.trim();
  if (!/^\d{6,8}$/.test(cleanCode)) return false;

  for (const type of ["email", "signup", "magiclink"] as const) {
    const { data, error } = await client.auth.verifyOtp({
      email: normalized,
      token: cleanCode,
      type,
    });
    if (!error && data?.user) {
      return true;
    }
  }
  return false;
}

function getOtpPurposeCopy(purpose: string): {
  subject: string;
  heading: string;
  intro: string;
} {
  switch (purpose) {
    case "register":
    case "google_oauth_signup":
      return {
        subject: "Kode Verifikasi Pendaftaran Arun-D'Chat",
        heading: "Verifikasi Akun Baru Anda",
        intro:
          "Masukkan kode 6 digit berikut untuk menyelesaikan pendaftaran akun Google Anda di Arun-D'Chat:",
      };
    case "google_link":
      return {
        subject: "Kode Verifikasi Perubahan Akun Google — Arun-D'Chat",
        heading: "Konfirmasi Perubahan Akun Google",
        intro:
          "Masukkan kode 6 digit berikut untuk mengonfirmasi perubahan akun Google yang terhubung dengan Arun-D'Chat:",
      };
    default:
      return {
        subject: "Kode Verifikasi Login Arun-D'Chat",
        heading: "Verifikasi Login Keamanan",
        intro:
          "Masukkan kode 6 digit berikut untuk melanjutkan proses login ke akun Arun-D'Chat Anda:",
      };
  }
}

export async function sendVerificationOtpEmail(params: {
  to: string;
  code: string;
  purpose: string;
  displayName?: string;
}): Promise<{ delivered: boolean; provider: "resend" | "smtp" | "supabase" }> {
  const copy = getOtpPurposeCopy(params.purpose);
  const greeting = params.displayName
    ? `Halo ${params.displayName},`
    : "Halo,";

  const plainText = [
    greeting,
    "",
    copy.intro,
    "",
    `KODE VERIFIKASI: ${params.code}`,
    "",
    "Kode ini berlaku selama 10 menit dan hanya dapat digunakan satu kali.",
    "Jangan pernah membagikan kode ini kepada siapa pun. Jika Anda tidak meminta kode ini, abaikan email ini.",
    "",
    "— Tim Keamanan Arun-D'Chat",
  ].join("\n");

  const safeGreeting = greeting.replace(/[<>&"]/g, "");
  const html = `<!doctype html>
<html lang="id">
  <body style="margin:0;padding:24px;background:#0a0f0d;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#f3f4f6;">
    <div style="max-width:460px;margin:0 auto;background:#111815;border:1px solid #1f2e28;border-radius:16px;padding:28px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.04em;color:#34d399;margin-bottom:10px;">ARUN-D'CHAT SECURITY</div>
      <h1 style="margin:0 0 12px;font-size:20px;color:#ffffff;">${copy.heading}</h1>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#d1d5db;">${safeGreeting}<br/>${copy.intro}</p>
      <div style="margin:22px 0;padding:18px;text-align:center;background:#09100d;border:1px solid #10b98155;border-radius:12px;">
        <span style="font-family:monospace;font-size:32px;font-weight:700;letter-spacing:10px;color:#34d399;">${params.code}</span>
      </div>
      <p style="margin:0 0 8px;font-size:12px;color:#9ca3af;">Kode berlaku selama <strong>10 menit</strong> dan hanya bisa digunakan sekali.</p>
      <p style="margin:0;font-size:12px;color:#9ca3af;">Demi keamanan akun Anda, jangan bagikan kode ini kepada siapa pun. Jika Anda tidak melakukan permintaan ini, segera ganti password akun Anda.</p>
    </div>
  </body>
</html>`;

  const smtpConfig = getSmtpConfig();
  const supabaseAuthClient = createEphemeralSupabaseAuthClient();

  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (resendKey) {
    const from =
      process.env.EMAIL_FROM?.trim() || "Arun-D'Chat <onboarding@resend.dev>";
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject: copy.subject,
        text: plainText,
        html,
      }),
      signal: AbortSignal.timeout(12_000),
    });

    if (res.ok) {
      return { delivered: true, provider: "resend" };
    }

    const errBody = await res.text().catch(() => "");
    console.error("Resend email delivery failed:", res.status, errBody);
    // If another email provider is configured, fall through instead of failing immediately
    if (!smtpConfig && !supabaseAuthClient) {
      throw new Error(
        "Gagal mengirim kode verifikasi ke email. Pastikan alamat email aktif dan benar."
      );
    }
  }

  if (smtpConfig) {
    if (!smtpConfig.url && !smtpConfig.host) {
      throw new EmailDeliveryConfigError(
        "SMTP_HOST belum dikonfigurasi di server."
      );
    }

    const transporter = smtpConfig.url
      ? nodemailer.createTransport(smtpConfig.url)
      : nodemailer.createTransport({
          host: smtpConfig.host,
          port: smtpConfig.port ?? 465,
          secure: (smtpConfig.port ?? 465) === 465,
          auth: {
            user: smtpConfig.user!,
            pass: smtpConfig.pass!,
          },
          connectionTimeout: 10_000,
          greetingTimeout: 10_000,
          socketTimeout: 12_000,
        });

    const from = smtpConfig.from || `Arun-D'Chat <${smtpConfig.user || "no-reply@arun-dchat.app"}>`;

    try {
      await transporter.sendMail({
        from,
        to: params.to,
        subject: copy.subject,
        text: plainText,
        html,
      });
      return { delivered: true, provider: "smtp" };
    } catch (error) {
      console.error(
        "SMTP email delivery failed:",
        error instanceof Error ? error.message : "unknown"
      );
      if (!supabaseAuthClient) {
        throw new Error(
          "Gagal mengirim kode verifikasi email melalui SMTP. Periksa konfigurasi SMTP (email & App Password) serta alamat email tujuan."
        );
      }
    }
  }

  // Fallback: Supabase Built-in Email OTP (works automatically on Vercel with existing Supabase config)
  if (supabaseAuthClient) {
    const { error } = await supabaseAuthClient.auth.signInWithOtp({
      email: normalizeEmail(params.to),
      options: {
        shouldCreateUser: true,
      },
    });
    if (error) {
      console.error("Supabase Email OTP failed:", error.message);
      if (/rate\s*limit|too\s*many|seconds/i.test(error.message)) {
        throw new Error(
          "Batas pengiriman email verifikasi tercapai. Tunggu 1 menit lalu coba lagi."
        );
      }
      throw new Error(
        "Gagal mengirim kode verifikasi ke email. Pastikan alamat email aktif dan coba lagi."
      );
    }
    return { delivered: true, provider: "supabase" };
  }

  throw new EmailDeliveryConfigError(
    "Layanan pengiriman kode verifikasi email belum aktif di server. Pemilik situs perlu mengatur SMTP_USER & SMTP_PASS (App Password Gmail) atau RESEND_API_KEY di Environment Variables."
  );
}
