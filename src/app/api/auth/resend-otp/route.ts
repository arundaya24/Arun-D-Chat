import { NextResponse } from "next/server";
import {
  generateSixDigitOtp,
  hashOtpCode,
  maskEmailAddress,
} from "@/lib/auth/crypto";
import {
  EmailDeliveryConfigError,
  sendVerificationOtpEmail,
} from "@/lib/auth/email";
import { hashToken } from "@/lib/auth/crypto";
import {
  attachOtpStateCookie,
  getClientIp,
  readOtpStateFromRequest,
  verifySameOrigin,
} from "@/lib/auth/session";
import { getOtpChallengeById, updateOtpChallenge } from "@/lib/auth/store";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const OTP_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 45 * 1000;

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const ip = getClientIp(request);
  const limit = checkRateLimit(`auth-resend-otp:${ip}`, 8, 10 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak permintaan kirim ulang kode. Tunggu sebentar." },
      { status: 429, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const body = await request.json().catch(() => ({}));
    const challengeId =
      typeof body.challengeId === "string" ? body.challengeId.trim() : "";
    if (!challengeId) {
      return NextResponse.json(
        { error: "Sesi verifikasi tidak ditemukan." },
        { status: 400 }
      );
    }

    const challenge = await getOtpChallengeById(challengeId);
    if (!challenge || challenge.consumed_at) {
      return NextResponse.json(
        { error: "Sesi verifikasi tidak aktif. Silakan mulai ulang." },
        { status: 404 }
      );
    }

    if (challengeId.startsWith("otp2.")) {
      const otpState = readOtpStateFromRequest(request);
      if (!otpState || otpState.cidHash !== hashToken(challengeId)) {
        return NextResponse.json(
          { error: "Sesi verifikasi sudah digunakan atau tidak valid. Silakan ulangi." },
          { status: 400 }
        );
      }
    }

    const elapsed = Date.now() - new Date(challenge.created_at).getTime();
    if (elapsed < RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000);
      return NextResponse.json(
        { error: `Harap tunggu ${waitSec} detik sebelum meminta kode baru.` },
        { status: 429 }
      );
    }

    const newCode = generateSixDigitOtp();

    const delivery = await sendVerificationOtpEmail({
      to: challenge.email,
      code: newCode,
      purpose: challenge.purpose,
    });
    const newHash =
      delivery.provider === "supabase"
        ? "supabase_otp"
        : hashOtpCode(challenge.email, challenge.purpose, newCode);

    const nextChallengeId = await updateOtpChallenge(challenge.id, {
      code_hash: newHash,
      attempts: 0,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + OTP_TTL_MS).toISOString(),
    });

    const response = NextResponse.json(
      {
        success: true,
        challengeId: nextChallengeId,
        maskedEmail: maskEmailAddress(challenge.email),
        expiresInSeconds: 600,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
    attachOtpStateCookie(response, request, nextChallengeId, 0, 600);
    return response;
  } catch (error) {
    if (error instanceof EmailDeliveryConfigError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal mengirim ulang kode verifikasi.",
      },
      { status: 500 }
    );
  }
}
