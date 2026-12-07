import { NextResponse } from "next/server";
import {
  getClientIp,
  requireRequestSession,
  verifySameOrigin,
} from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  fetchUserConversations,
  createNewConversation,
  deleteConversationRecord,
  deleteAllConversationRecords,
  fetchConversationById,
} from "@/lib/chat/database";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(req: Request) {
  const auth = await requireRequestSession(req);
  if (!auth.ok) return auth.response;

  if (auth.session.mode === "guest") {
    return NextResponse.json({ chats: [] });
  }

  try {
    const chats = await fetchUserConversations(auth.session.userId);
    return NextResponse.json({ chats: chats || [] });
  } catch (error) {
    console.error("Gagal memuat riwayat chat:", error);
    return NextResponse.json(
      { error: "Gagal memuat riwayat chat dari penyimpanan persisten." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(req: Request) {
  if (!verifySameOrigin(req)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const auth = await requireRequestSession(req);
  if (!auth.ok) return auth.response;

  const ip = getClientIp(req);
  if (!checkRateLimit(`chats-create:${auth.session.userId}:${ip}`, 40, 60 * 1000).allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak permintaan pembuatan percakapan." },
      { status: 429 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const { id: rawId, title = "Percakapan Baru" } = body;
  const id =
    typeof rawId === "string" && UUID_PATTERN.test(rawId.trim())
      ? rawId.trim()
      : undefined;
  const safeTitle =
    typeof title === "string" && title.trim()
      ? title.trim().slice(0, 120)
      : "Percakapan Baru";

  if (auth.session.mode === "guest") {
    return NextResponse.json(
      {
        chat: {
          id: id || crypto.randomUUID(),
          title: safeTitle,
          user_id: auth.session.userId,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        ephemeral: true,
      },
      { status: 201 }
    );
  }

  try {
    if (id) {
      const existing = await fetchConversationById(id);
      if (existing) {
        if (existing.user_id !== auth.session.userId) {
          return NextResponse.json(
            { error: "Anda tidak memiliki izin menggunakan ID percakapan ini." },
            { status: 403 }
          );
        }
        return NextResponse.json({ chat: existing }, { status: 200 });
      }
    }

    const chat = await createNewConversation({
      id,
      title: safeTitle,
      user_id: auth.session.userId,
    });

    return NextResponse.json({ chat }, { status: 201 });
  } catch (error) {
    console.error("Gagal membuat percakapan:", error);
    return NextResponse.json(
      { error: "Gagal menyimpan percakapan baru secara permanen." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function DELETE(req: Request) {
  if (!verifySameOrigin(req)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const auth = await requireRequestSession(req);
  if (!auth.ok) return auth.response;

  if (auth.session.mode === "guest") {
    return NextResponse.json({ success: true, deletedCount: 0 });
  }

  try {
    const { searchParams } = new URL(req.url);
    const userId = auth.session.userId;

    if (searchParams.get("all") === "true") {
      const deletedCount = await deleteAllConversationRecords(userId);
      return NextResponse.json({ success: true, deletedCount });
    }

    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json(
        { error: "Parameter ID chat wajib disertakan." },
        { status: 400 }
      );
    }

    const existing = await fetchConversationById(id);
    if (existing && existing.user_id !== userId) {
      return NextResponse.json(
        { error: "Anda tidak memiliki izin menghapus percakapan ini." },
        { status: 403 }
      );
    }

    await deleteConversationRecord(id);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Gagal menghapus riwayat percakapan:", err);
    return NextResponse.json(
      { error: "Gagal menghapus riwayat percakapan." },
      { status: 500 }
    );
  }
}
