import { NextResponse } from "next/server";
import { deleteUserAISettings } from "@/lib/ai/settings";
import { verifyPassword } from "@/lib/auth/crypto";
import {
  clearAllAuthCookies,
  getClientIp,
  requireRequestSession,
  verifySameOrigin,
} from "@/lib/auth/session";
import { deleteUserRecord } from "@/lib/auth/store";
import { deleteAllConversationRecords } from "@/lib/chat/database";
import { deleteUserMemories } from "@/lib/memory/service";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

export async function DELETE(request: Request) {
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
      { error: "Penghapusan akun hanya tersedia untuk akun terdaftar." },
      { status: 403 }
    );
  }

  const limit = checkRateLimit(
    `auth-delete:${auth.session.userId}:${getClientIp(request)}`,
    3,
    15 * 60 * 1000
  );
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak percobaan. Coba lagi nanti." },
      { status: 429 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const currentPassword =
    typeof body.currentPassword === "string" ? body.currentPassword : "";
  const confirmation =
    typeof body.confirmation === "string" ? body.confirmation.trim() : "";

  if (!verifyPassword(currentPassword, auth.session.userRecord.password_hash)) {
    return NextResponse.json(
      { error: "Password akun salah." },
      { status: 401 }
    );
  }
  if (confirmation !== "HAPUS AKUN") {
    return NextResponse.json(
      { error: "Ketik HAPUS AKUN untuk mengonfirmasi penghapusan." },
      { status: 400 }
    );
  }

  try {
    await deleteAllConversationRecords(auth.session.userId);
    await deleteUserMemories(auth.session.userId);
    await deleteUserAISettings(auth.session.userId);
    await deleteUserRecord(
      auth.session.userId,
      auth.session.userRecord.email
    );

    const response = NextResponse.json(
      { success: true },
      { headers: { "Cache-Control": "no-store" } }
    );
    await clearAllAuthCookies(response, request);
    return response;
  } catch (error) {
    console.error("Gagal menghapus akun beserta data terkait:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Penghapusan akun gagal. Data akun belum dihapus sepenuhnya.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
