import { NextResponse } from "next/server";
import {
  encryptAuthBlob,
  generateSixDigitOtp,
  hashOtpCode,
  maskEmailAddress,
  verifyPassword,
} from "@/lib/auth/crypto";
import {
  EmailDeliveryConfigError,
  sendVerificationOtpEmail,
  validateGoogleEmailAddress,
} from "@/lib/auth/email";
import {
  attachOtpStateCookie,
  attachUserSessionCookie,
  getClientIp,
  mergeUserRecord,
  requireRequestSession,
  verifySameOrigin,
} from "@/lib/auth/session";
import {
  createOtpChallenge,
  findUserByEmail,
  toPublicAuthUser,
  updateUserRecord,
} from "@/lib/auth/store";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const OTP_TTL_MS = 10 * 60 * 1000;

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const auth = await requireRequestSession(request);
  if (!auth.ok) return auth.response;
  if (auth.session.mode !== "user") {
    return NextResponse.json(
      { error: "Pengaturan akun Google hanya tersedia untuk akun terdaftar." },
      { status: 403 }
    );
  }

  const ip = getClientIp(request);
  const limit = checkRateLimit(
    `auth-google-manage:${auth.session.userId}:${ip}`,
    8,
    10 * 60 * 1000
  );
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak permintaan. Coba lagi sebentar." },
      { status: 429 }
    );
  }

  try {
    const body = await request.json().catch(() => ({}));
    const action = typeof body.action === "string" ? body.action : "";

    if (action === "unlink-oauth") {
      const unlinkChanges = { google_sub: null, google_avatar_url: null };
      const updated = mergeUserRecord(
        await updateUserRecord(auth.session.userId, unlinkChanges),
        auth.session.userRecord,
        unlinkChanges
      );
      const response = NextResponse.json(
        {
          success: true,
          user: toPublicAuthUser(updated),
        },
        { headers: { "Cache-Control": "no-store" } }
      );
      await attachUserSessionCookie(response, updated, request);
      return response;
    }

    if (action === "request-email-change") {
      const currentPassword =
        typeof body.currentPassword === "string" ? body.currentPassword : "";
      const newEmailRaw =
        typeof body.newEmail === "string" ? body.newEmail : "";

      if (
        !verifyPassword(currentPassword, auth.session.userRecord.password_hash)
      ) {
        return NextResponse.json(
          { error: "Password akun salah. Verifikasi password diperlukan." },
          { status: 401 }
        );
      }

      const emailCheck = await validateGoogleEmailAddress(newEmailRaw);
      if (!emailCheck.valid) {
        return NextResponse.json(
          { error: emailCheck.error || "Email Google tidak valid." },
          { status: 400 }
        );
      }

      if (emailCheck.normalizedEmail === auth.session.user.email) {
        return NextResponse.json(
          { error: "Email Google baru sama dengan email saat ini." },
          { status: 400 }
        );
      }

      const existing = await findUserByEmail(emailCheck.normalizedEmail);
      if (existing && existing.id !== auth.session.userId) {
        return NextResponse.json(
          { error: "Email Google ini sudah digunakan oleh akun lain." },
          { status: 409 }
        );
      }

      const code = generateSixDigitOtp();
      const pendingPayload = encryptAuthBlob(
        {
          userId: auth.session.userId,
          newEmail: emailCheck.normalizedEmail,
        },
        `otp:google_link:${emailCheck.normalizedEmail}`
      );

      const delivery = await sendVerificationOtpEmail({
        to: emailCheck.normalizedEmail,
        code,
        purpose: "google_link",
        displayName: auth.session.user.displayName,
      });
      const codeHash =
        delivery.provider === "supabase"
          ? "supabase_otp"
          : hashOtpCode(emailCheck.normalizedEmail, "google_link", code);

      const challenge = await createOtpChallenge({
        email: emailCheck.normalizedEmail,
        purpose: "google_link",
        codeHash,
        pendingPayload,
        expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(),
      });

      const response = NextResponse.json(
        {
          requiresOtp: true,
          challengeId: challenge.id,
          maskedEmail: maskEmailAddress(emailCheck.normalizedEmail),
        },
        { headers: { "Cache-Control": "no-store" } }
      );
      attachOtpStateCookie(response, request, challenge.id, 0, 600);
      return response;
    }

    return NextResponse.json(
      { error: "Aksi pengaturan akun Google tidak dikenal." },
      { status: 400 }
    );
  } catch (error) {
    if (error instanceof EmailDeliveryConfigError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal memperbarui pengaturan akun Google.",
      },
      { status: 500 }
    );
  }
}
