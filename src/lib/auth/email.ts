import dns from "node:dns/promises";
import { createClient } from "@supabase/supabase-js";
import nodemailer from "nodemailer";
import { isSupabaseConfigured } from "@/lib/supabase";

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

function createEphemeralSupabaseAuthClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || "";
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    "";
  if (!isSupabaseConfigured() || !url || !anonKey) return null;
  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export function isEmailDeliveryConfigured(): boolean {
  const hasResend = Boolean(process.env.RESEND_API_KEY?.trim());
  const hasSmtp = Boolean(
    process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim()
  );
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

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      console.error("Resend email delivery failed:", res.status, errBody);
      throw new Error(
        "Gagal mengirim kode verifikasi ke email. Pastikan alamat email aktif dan benar."
      );
    }

    return { delivered: true, provider: "resend" };
  }

  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  if (smtpUser && smtpPass) {
    const smtpHost =
      process.env.SMTP_HOST?.trim() ||
      (smtpUser.toLowerCase().endsWith("@gmail.com")
        ? "smtp.gmail.com"
        : "");
    const smtpPort = Number(process.env.SMTP_PORT || "465");
    if (!smtpHost) {
      throw new EmailDeliveryConfigError(
        "SMTP_HOST belum dikonfigurasi di server."
      );
    }

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: Number.isFinite(smtpPort) ? smtpPort : 465,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 12_000,
    });

    const from =
      process.env.EMAIL_FROM?.trim() || `Arun-D'Chat <${smtpUser}>`;

    try {
      await transporter.sendMail({
        from,
        to: params.to,
        subject: copy.subject,
        text: plainText,
        html,
      });
    } catch (error) {
      console.error(
        "SMTP email delivery failed:",
        error instanceof Error ? error.message : "unknown"
      );
      throw new Error(
        "Gagal mengirim kode verifikasi email melalui SMTP. Periksa konfigurasi SMTP dan alamat email tujuan."
      );
    }

    return { delivered: true, provider: "smtp" };
  }

  // Fallback: Supabase Built-in Email OTP (works automatically on Vercel with existing Supabase config)
  const supabaseAuthClient = createEphemeralSupabaseAuthClient();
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
    "Layanan pengiriman kode verifikasi email belum aktif di server."
  );
}
