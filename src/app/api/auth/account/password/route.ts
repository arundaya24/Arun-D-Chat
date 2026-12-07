import { NextResponse } from "next/server";
import {
  hashPassword,
  validatePasswordStrength,
  verifyPassword,
} from "@/lib/auth/crypto";
import {
  attachUserSessionCookie,
  getClientIp,
  mergeUserRecord,
  requireRequestSession,
  verifySameOrigin,
} from "@/lib/auth/session";
import {
  deleteAllUserSessions,
  findUserById,
  updateUserRecord,
} from "@/lib/auth/store";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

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
      { error: "Fitur ubah password hanya tersedia untuk akun terdaftar." },
      { status: 403 }
    );
  }

  const ip = getClientIp(request);
  const limit = checkRateLimit(
    `auth-password:${auth.session.userId}:${ip}`,
    8,
    15 * 60 * 1000
  );
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak percobaan ubah password. Tunggu sebentar." },
      { status: 429 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const currentPassword =
    typeof body.currentPassword === "string" ? body.currentPassword : "";
  const newPassword =
    typeof body.newPassword === "string" ? body.newPassword : "";

  if (!verifyPassword(currentPassword, auth.session.userRecord.password_hash)) {
    return NextResponse.json(
      { error: "Password saat ini salah." },
      { status: 401 }
    );
  }

  const strengthError = validatePasswordStrength(newPassword);
  if (strengthError) {
    return NextResponse.json({ error: strengthError }, { status: 400 });
  }

  if (currentPassword === newPassword) {
    return NextResponse.json(
      { error: "Password baru harus berbeda dari password saat ini." },
      { status: 400 }
    );
  }

  const nextSessionVersion = (auth.session.userRecord.session_version || 1) + 1;
  const passwordChanges = {
    password_hash: hashPassword(newPassword),
    failed_login_attempts: 0,
    locked_until: null,
    session_version: nextSessionVersion,
  };
  const updatedUser = mergeUserRecord(
    await updateUserRecord(auth.session.userId, passwordChanges),
    auth.session.userRecord,
    passwordChanges
  );

  // Revoke all other sessions when password changes for security
  await deleteAllUserSessions(auth.session.userId, auth.session.sessionId);

  const response = NextResponse.json(
    {
      success: true,
      message:
        "Password akun berhasil diperbarui. Password ini juga berlaku untuk membuka Pengaturan API AI.",
    },
    { headers: { "Cache-Control": "no-store" } }
  );
  const latest = (await findUserById(auth.session.userId)) || updatedUser;
  await attachUserSessionCookie(
    response,
    { ...latest, password_hash: passwordChanges.password_hash },
    request,
    latest.session_version || nextSessionVersion
  );
  return response;
}
