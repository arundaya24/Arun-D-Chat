import { NextResponse } from "next/server";
import { requireRequestSession, verifySameOrigin } from "@/lib/auth/session";
import {
  fetchConversationById,
  updateConversationTitle,
  deleteConversationRecord,
} from "@/lib/chat/database";

interface RouteParams {
  params: { id: string };
}

export async function GET(req: Request, { params }: RouteParams) {
  const auth = await requireRequestSession(req);
  if (!auth.ok) return auth.response;

  const { id } = params;
  if (!id) {
    return NextResponse.json({ chat: null }, { status: 400 });
  }

  if (auth.session.mode === "guest") {
    return NextResponse.json({ chat: null }, { status: 404 });
  }

  const chat = await fetchConversationById(id);
  if (!chat) {
    return NextResponse.json(
      { error: "Percakapan tidak ditemukan.", chat: null },
      { status: 404 }
    );
  }
  if (chat.user_id !== auth.session.userId) {
    return NextResponse.json(
      { error: "Anda tidak memiliki akses ke percakapan ini." },
      { status: 403 }
    );
  }
  return NextResponse.json({ chat });
}

export async function PATCH(req: Request, { params }: RouteParams) {
  if (!verifySameOrigin(req)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const auth = await requireRequestSession(req);
  if (!auth.ok) return auth.response;

  if (auth.session.mode === "guest") {
    return NextResponse.json({ success: true });
  }

  const { id } = params;

  try {
    const chat = await fetchConversationById(id);
    if (!chat) {
      return NextResponse.json(
        { error: "Percakapan tidak ditemukan." },
        { status: 404 }
      );
    }
    if (chat.user_id !== auth.session.userId) {
      return NextResponse.json(
        { error: "Anda tidak memiliki izin mengubah percakapan ini." },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const { title } = body;

    if (!title || typeof title !== "string" || title.trim().length === 0) {
      return NextResponse.json(
        { error: "Judul chat tidak boleh kosong." },
        { status: 400 }
      );
    }

    await updateConversationTitle(id, title.trim());
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(req: Request, { params }: RouteParams) {
  if (!verifySameOrigin(req)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const auth = await requireRequestSession(req);
  if (!auth.ok) return auth.response;

  if (auth.session.mode === "guest") {
    return NextResponse.json({ success: true });
  }

  const { id } = params;
  if (!id) {
    return NextResponse.json({ success: true });
  }

  const chat = await fetchConversationById(id);
  if (chat && chat.user_id !== auth.session.userId) {
    return NextResponse.json(
      { error: "Anda tidak memiliki izin menghapus percakapan ini." },
      { status: 403 }
    );
  }

  await deleteConversationRecord(id);
  return NextResponse.json({ success: true });
}
