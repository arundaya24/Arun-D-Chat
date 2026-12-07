import { NextResponse } from "next/server";
import { requireRequestSession } from "@/lib/auth/session";
import {
  fetchUserConversations,
  createNewConversation,
  deleteConversationRecord,
  deleteAllConversationRecords,
  fetchConversationById,
} from "@/lib/chat/database";

export async function GET(req: Request) {
  const auth = await requireRequestSession(req);
  if (!auth.ok) return auth.response;

  if (auth.session.mode === "guest") {
    return NextResponse.json({ chats: [] });
  }

  try {
    const chats = await fetchUserConversations(auth.session.userId);
    return NextResponse.json({ chats: chats || [] });
  } catch {
    return NextResponse.json({ chats: [] });
  }
}

export async function POST(req: Request) {
  const auth = await requireRequestSession(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const { id, title = "Percakapan Baru" } = body;

  if (auth.session.mode === "guest") {
    return NextResponse.json(
      {
        chat: {
          id: typeof id === "string" && id ? id : crypto.randomUUID(),
          title: typeof title === "string" && title.trim() ? title.trim() : "Percakapan Baru",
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
    const chat = await createNewConversation({
      id,
      title,
      user_id: auth.session.userId,
    });

    return NextResponse.json({ chat }, { status: 201 });
  } catch {
    return NextResponse.json(
      {
        chat: {
          id: crypto.randomUUID(),
          title: "Percakapan Baru",
          user_id: auth.session.userId,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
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
