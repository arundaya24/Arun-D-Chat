import { NextResponse } from "next/server";
import { verifyPassword } from "@/lib/auth/crypto";
import { isBasicEmailValid, normalizeEmail } from "@/lib/auth/email";
import {
  attachUserSessionCookie,
  getClientIp,
  verifySameOrigin,
} from "@/lib/auth/session";
import {
  findUserByEmail,
  toPublicAuthUser,
  updateUserRecord,
} from "@/lib/auth/store";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const ip = getClientIp(request);
  const ipLimit = checkRateLimit(`auth-login:${ip}`, 15, 10 * 60 * 1000);
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak percobaan login. Silakan tunggu beberapa menit." },
      { status: 429, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const body = await request.json().catch(() => ({}));
    const rawEmail = typeof body.email === "string" ? body.email : "";
    const password = typeof body.password === "string" ? body.password : "";
    const normalizedEmail = normalizeEmail(rawEmail);

    if (!isBasicEmailValid(normalizedEmail) || !password) {
      return NextResponse.json(
        { error: "Email dan password wajib diisi dengan benar." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const user = await findUserByEmail(normalizedEmail);
    if (!user) {
      return NextResponse.json(
        {
          error:
            "Email tidak ditemukan atau password salah. Login tidak dapat dilanjutkan.",
        },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (!user.email_verified) {
      return NextResponse.json(
        {
          error:
            "Akun belum diverifikasi. Silakan selesaikan verifikasi 6 digit saat pendaftaran.",
        },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      const remainingMinutes = Math.max(
        1,
        Math.ceil(
          (new Date(user.locked_until).getTime() - Date.now()) / 60_000
        )
      );
      return NextResponse.json(
        {
          error: `Akun dikunci sementara karena terlalu banyak percobaan gagal. Coba lagi dalam ${remainingMinutes} menit.`,
        },
        { status: 423, headers: { "Cache-Control": "no-store" } }
      );
    }

    const passwordValid = verifyPassword(password, user.password_hash);
    if (!passwordValid) {
      const nextAttempts = (user.failed_login_attempts || 0) + 1;
      const shouldLock = nextAttempts >= MAX_FAILED_ATTEMPTS;
      await updateUserRecord(user.id, {
        failed_login_attempts: nextAttempts,
        locked_until: shouldLock
          ? new Date(Date.now() + LOCKOUT_DURATION_MS).toISOString()
          : null,
      });

      return NextResponse.json(
        {
          error: shouldLock
            ? "Password salah berulang kali. Akun dikunci sementara selama 15 menit demi keamanan."
            : "Email tidak ditemukan atau password salah. Login tidak dapat dilanjutkan.",
        },
        { status: shouldLock ? 423 : 401, headers: { "Cache-Control": "no-store" } }
      );
    }

    const updatedUser =
      (await updateUserRecord(user.id, {
        failed_login_attempts: 0,
        locked_until: null,
      })) || user;

    const response = NextResponse.json(
      {
        authenticated: true,
        requiresOtp: false,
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
    return response;
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Gagal memproses login.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
