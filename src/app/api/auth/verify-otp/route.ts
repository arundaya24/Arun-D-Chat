import { NextResponse } from "next/server";
import {
  decryptAuthBlob,
  hashPassword,
  hashToken,
  validatePasswordStrength,
  verifyOtpHash,
} from "@/lib/auth/crypto";
import { verifySupabaseEmailOtp } from "@/lib/auth/email";
import {
  attachOtpStateCookie,
  attachUserSessionCookie,
  clearOtpStateCookie,
  getClientIp,
  getRequestSession,
  mergeUserRecord,
  readOtpStateFromRequest,
  verifySameOrigin,
} from "@/lib/auth/session";
import {
  createUserRecord,
  findUserByEmail,
  findUserById,
  getOtpChallengeById,
  toPublicAuthUser,
  updateOtpChallenge,
  updateUserRecord,
} from "@/lib/auth/store";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const MAX_OTP_ATTEMPTS = 5;

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const ip = getClientIp(request);
  const limit = checkRateLimit(`auth-verify-otp:${ip}`, 20, 10 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak percobaan verifikasi. Tunggu sebentar." },
      { status: 429, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const body = await request.json().catch(() => ({}));
    const challengeId =
      typeof body.challengeId === "string" ? body.challengeId.trim() : "";
    const code = typeof body.code === "string" ? body.code.trim() : "";
    const newPassword =
      typeof body.password === "string" ? body.password : "";

    if (!challengeId || !/^\d{6}$/.test(code)) {
      return NextResponse.json(
        { error: "Masukkan kode verifikasi 6 digit yang valid." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const challengeRate = checkRateLimit(
      `auth-verify-cid:${hashToken(challengeId).slice(0, 24)}`,
      10,
      10 * 60 * 1000
    );
    if (!challengeRate.allowed) {
      return NextResponse.json(
        { error: "Terlalu banyak percobaan pada kode ini. Silakan ulangi proses." },
        { status: 429, headers: { "Cache-Control": "no-store" } }
      );
    }

    const challenge = await getOtpChallengeById(challengeId);
    if (!challenge) {
      return NextResponse.json(
        { error: "Sesi verifikasi tidak ditemukan. Silakan ulangi proses." },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }

    const isStatelessOtp = challengeId.startsWith("otp2.");
    const otpCookieState = isStatelessOtp
      ? readOtpStateFromRequest(request)
      : null;
    if (isStatelessOtp) {
      if (!otpCookieState || otpCookieState.cidHash !== hashToken(challengeId)) {
        return NextResponse.json(
          {
            error:
              "Kode verifikasi sudah digunakan atau sesi verifikasi tidak cocok. Silakan ulangi.",
          },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
      }
      if (otpCookieState.attempts >= MAX_OTP_ATTEMPTS) {
        return NextResponse.json(
          {
            error:
              "Batas percobaan kode verifikasi terlampaui. Silakan ulangi proses login/daftar.",
          },
          { status: 429, headers: { "Cache-Control": "no-store" } }
        );
      }
    }

    const effectiveAttempts = Math.max(
      challenge.attempts,
      otpCookieState?.attempts ?? 0
    );

    if (challenge.consumed_at) {
      return NextResponse.json(
        { error: "Kode verifikasi ini sudah digunakan. Silakan minta kode baru." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (new Date(challenge.expires_at).getTime() <= Date.now()) {
      return NextResponse.json(
        { error: "Kode verifikasi sudah kedaluwarsa. Silakan kirim ulang kode." },
        { status: 410, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (effectiveAttempts >= MAX_OTP_ATTEMPTS) {
      return NextResponse.json(
        {
          error:
            "Batas percobaan kode verifikasi terlampaui. Silakan ulangi proses login/daftar.",
        },
        { status: 429, headers: { "Cache-Control": "no-store" } }
      );
    }

    const isMatch =
      challenge.code_hash === "supabase_otp"
        ? await verifySupabaseEmailOtp(challenge.email, code)
        : verifyOtpHash(
            challenge.email,
            challenge.purpose,
            code,
            challenge.code_hash
          );
    if (!isMatch) {
      const nextAttempts = effectiveAttempts + 1;
      await updateOtpChallenge(challenge.id, { attempts: nextAttempts });
      const remaining = Math.max(0, MAX_OTP_ATTEMPTS - nextAttempts);
      const failResponse = NextResponse.json(
        {
          error:
            remaining > 0
              ? `Kode verifikasi 6 digit salah. Sisa percobaan: ${remaining}.`
              : "Kode verifikasi salah terlalu banyak. Silakan ulangi proses dari awal.",
        },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      );
      if (isStatelessOtp) {
        if (remaining <= 0) {
          clearOtpStateCookie(failResponse, request);
        } else {
          const remainingTtl = Math.max(
            60,
            Math.ceil((new Date(challenge.expires_at).getTime() - Date.now()) / 1000)
          );
          attachOtpStateCookie(
            failResponse,
            request,
            challengeId,
            nextAttempts,
            remainingTtl
          );
        }
      }
      return failResponse;
    }

    const consumedAt = new Date().toISOString();

    if (challenge.purpose === "register") {
      if (!challenge.pending_payload) {
        return NextResponse.json(
          { error: "Data pendaftaran tidak valid." },
          { status: 400 }
        );
      }
      const pending = decryptAuthBlob<{
        email: string;
        passwordHash: string;
        displayName: string;
      }>(challenge.pending_payload, `otp:register:${challenge.email}`);

      const existing = await findUserByEmail(pending.email);
      if (existing) {
        await updateOtpChallenge(challenge.id, { consumed_at: consumedAt });
        return NextResponse.json(
          { error: "Akun dengan email ini sudah terdaftar. Silakan login." },
          { status: 409 }
        );
      }

      const createdUser = await createUserRecord({
        email: pending.email,
        passwordHash: pending.passwordHash,
        displayName: pending.displayName,
        googleEmail: pending.email,
        emailVerified: true,
      });

      await updateOtpChallenge(challenge.id, { consumed_at: consumedAt });
      const response = NextResponse.json(
        {
          verified: true,
          user: toPublicAuthUser(createdUser),
        },
        { headers: { "Cache-Control": "no-store" } }
      );
      await attachUserSessionCookie(
        response,
        createdUser,
        request,
        createdUser.session_version || 1
      );
      clearOtpStateCookie(response, request);
      return response;
    }

    if (challenge.purpose === "google_oauth_signup") {
      const passwordError = validatePasswordStrength(newPassword);
      if (passwordError) {
        return NextResponse.json(
          {
            error: `Atur password akun terlebih dahulu (digunakan juga untuk membuka Pengaturan AI). ${passwordError}`,
          },
          { status: 400 }
        );
      }
      if (!challenge.pending_payload) {
        return NextResponse.json(
          { error: "Data pendaftaran Google tidak valid." },
          { status: 400 }
        );
      }
      const pending = decryptAuthBlob<{
        email: string;
        googleSub: string;
        displayName: string;
        picture: string | null;
      }>(challenge.pending_payload, `otp:google_oauth_signup:${challenge.email}`);

      let user = await findUserByEmail(pending.email);
      if (!user) {
        user = await createUserRecord({
          email: pending.email,
          passwordHash: hashPassword(newPassword),
          displayName: pending.displayName,
          googleSub: pending.googleSub,
          googleEmail: pending.email,
          googleAvatarUrl: pending.picture,
          emailVerified: true,
        });
      }

      await updateOtpChallenge(challenge.id, { consumed_at: consumedAt });
      const response = NextResponse.json(
        {
          verified: true,
          user: toPublicAuthUser(user),
        },
        { headers: { "Cache-Control": "no-store" } }
      );
      await attachUserSessionCookie(
        response,
        user,
        request,
        user.session_version || 1
      );
      clearOtpStateCookie(response, request);
      return response;
    }

    if (challenge.purpose === "login") {
      const userId = challenge.pending_payload || "";
      const user = await findUserById(userId);
      if (!user) {
        return NextResponse.json(
          { error: "Akun tidak ditemukan." },
          { status: 404 }
        );
      }

      const updatedUser =
        (await updateUserRecord(user.id, {
          failed_login_attempts: 0,
          locked_until: null,
          email_verified: true,
        })) || user;

      await updateOtpChallenge(challenge.id, { consumed_at: consumedAt });
      const response = NextResponse.json(
        {
          verified: true,
          user: toPublicAuthUser(updatedUser),
        },
        { headers: { "Cache-Control": "no-store" } }
      );
      await attachUserSessionCookie(
        response,
        updatedUser,
        request,
        updatedUser.session_version || 1
      );
      clearOtpStateCookie(response, request);
      return response;
    }

    if (challenge.purpose === "google_link") {
      const session = await getRequestSession(request);
      if (!session || session.mode !== "user") {
        return NextResponse.json(
          { error: "Anda harus login untuk memperbarui akun Google." },
          { status: 401 }
        );
      }
      if (!challenge.pending_payload) {
        return NextResponse.json(
          { error: "Data perubahan akun Google tidak valid." },
          { status: 400 }
        );
      }
      const pending = decryptAuthBlob<{
        userId: string;
        newEmail: string;
      }>(challenge.pending_payload, `otp:google_link:${challenge.email}`);

      if (pending.userId !== session.userId) {
        return NextResponse.json(
          { error: "Sesi verifikasi tidak cocok dengan akun Anda." },
          { status: 403 }
        );
      }

      const existingOther = await findUserByEmail(pending.newEmail);
      if (existingOther && existingOther.id !== session.userId) {
        return NextResponse.json(
          { error: "Email Google tersebut sudah digunakan akun lain." },
          { status: 409 }
        );
      }

      const linkChanges = {
        email: pending.newEmail,
        google_email: pending.newEmail,
        google_sub: null,
        email_verified: true,
      };
      const updated = mergeUserRecord(
        await updateUserRecord(session.userId, linkChanges),
        session.userRecord,
        linkChanges
      );

      await updateOtpChallenge(challenge.id, { consumed_at: consumedAt });
      const response = NextResponse.json(
        {
          verified: true,
          user: toPublicAuthUser(updated),
        },
        { headers: { "Cache-Control": "no-store" } }
      );
      await attachUserSessionCookie(response, updated, request);
      clearOtpStateCookie(response, request);
      return response;
    }

    return NextResponse.json(
      { error: "Tujuan verifikasi tidak dikenal." },
      { status: 400 }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal memverifikasi kode 6 digit.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
