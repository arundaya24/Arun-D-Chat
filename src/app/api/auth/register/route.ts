import { NextResponse } from "next/server";
import {
  encryptAuthBlob,
  generateSixDigitOtp,
  hashOtpCode,
  hashPassword,
  maskEmailAddress,
  validatePasswordStrength,
} from "@/lib/auth/crypto";
import {
  EmailDeliveryConfigError,
  sendVerificationOtpEmail,
  validateGoogleEmailAddress,
} from "@/lib/auth/email";
import {
  attachOtpStateCookie,
  getClientIp,
  verifySameOrigin,
} from "@/lib/auth/session";
import { createOtpChallenge, findUserByEmail } from "@/lib/auth/store";
import { checkRateLimit } from "@/lib/rate-limit";
import { sanitizeUnicode } from "@/lib/utils";

export const runtime = "nodejs";

const OTP_TTL_MS = 10 * 60 * 1000;

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const ip = getClientIp(request);
  const ipLimit = checkRateLimit(`auth-register:${ip}`, 8, 10 * 60 * 1000);
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak percobaan pendaftaran. Coba lagi beberapa menit lagi." },
      { status: 429, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const body = await request.json().catch(() => ({}));
    const rawEmail = typeof body.email === "string" ? body.email : "";
    const password = typeof body.password === "string" ? body.password : "";
    const rawDisplayName =
      typeof body.displayName === "string"
        ? sanitizeUnicode(body.displayName).trim()
        : "";

    if (!rawDisplayName || rawDisplayName.length < 2 || rawDisplayName.length > 40) {
      return NextResponse.json(
        { error: "Nama tampilan wajib diisi (2–40 karakter)." },
        { status: 400 }
      );
    }

    const emailCheck = await validateGoogleEmailAddress(rawEmail);
    if (!emailCheck.valid) {
      return NextResponse.json(
        { error: emailCheck.error || "Email Google tidak valid atau tidak ditemukan." },
        { status: 400 }
      );
    }

    const passwordError = validatePasswordStrength(password);
    if (passwordError) {
      return NextResponse.json({ error: passwordError }, { status: 400 });
    }

    const existing = await findUserByEmail(emailCheck.normalizedEmail);
    if (existing) {
      return NextResponse.json(
        {
          error:
            "Akun dengan email Google ini sudah terdaftar. Silakan gunakan tab Masuk.",
        },
        { status: 409 }
      );
    }

    const emailLimit = checkRateLimit(
      `auth-otp-send:${emailCheck.normalizedEmail}`,
      5,
      15 * 60 * 1000
    );
    if (!emailLimit.allowed) {
      return NextResponse.json(
        { error: "Terlalu banyak kode dikirim ke email ini. Tunggu beberapa menit." },
        { status: 429 }
      );
    }

    const passwordHash = hashPassword(password);
    const code = generateSixDigitOtp();
    const pendingPayload = encryptAuthBlob(
      {
        email: emailCheck.normalizedEmail,
        passwordHash,
        displayName: rawDisplayName,
      },
      `otp:register:${emailCheck.normalizedEmail}`
    );

    // Send 6-digit OTP BEFORE persisting challenge so invalid/undeliverable config fails cleanly
    const delivery = await sendVerificationOtpEmail({
      to: emailCheck.normalizedEmail,
      code,
      purpose: "register",
      displayName: rawDisplayName,
    });
    const codeHash =
      delivery.provider === "supabase"
        ? "supabase_otp"
        : hashOtpCode(emailCheck.normalizedEmail, "register", code);

    const challenge = await createOtpChallenge({
      email: emailCheck.normalizedEmail,
      purpose: "register",
      codeHash,
      pendingPayload,
      expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(),
    });

    const response = NextResponse.json(
      {
        requiresOtp: true,
        challengeId: challenge.id,
        purpose: "register",
        maskedEmail: maskEmailAddress(emailCheck.normalizedEmail),
        expiresInSeconds: 600,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
    attachOtpStateCookie(response, request, challenge.id, 0, 600);
    return response;
  } catch (error) {
    if (error instanceof EmailDeliveryConfigError) {
      return NextResponse.json(
        { error: error.message },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal memproses pendaftaran akun.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
