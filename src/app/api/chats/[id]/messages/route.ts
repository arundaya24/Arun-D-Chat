import { NextResponse } from "next/server";
import { requireRequestSession, verifySameOrigin } from "@/lib/auth/session";
import {
  fetchConversationById,
  fetchConversationMessages,
  replaceConversationUserMessage,
} from "@/lib/chat/database";

export async function GET(
  req: Request,
  { params }: { params: { id: string } }
) {
  const auth = await requireRequestSession(req);
  if (!auth.ok) return auth.response;

  if (auth.session.mode === "guest") {
    return NextResponse.json({ messages: [] });
  }

  try {
    const chatId = params.id;
    if (!chatId) {
      return NextResponse.json({ messages: [] });
    }

    const chat = await fetchConversationById(chatId);
    if (!chat) {
      return NextResponse.json(
        { error: "Percakapan tidak ditemukan.", messages: [] },
        { status: 404 }
      );
    }
    if (chat.user_id !== auth.session.userId) {
      return NextResponse.json(
        { error: "Anda tidak memiliki akses ke percakapan ini." },
        { status: 403 }
      );
    }

    const messages = await fetchConversationMessages(chatId);
    return NextResponse.json({ messages: messages || [] });
  } catch (error) {
    console.error("Gagal memuat pesan percakapan:", error);
    return NextResponse.json(
      { error: "Gagal memuat pesan dari penyimpanan persisten." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: { id: string } }
) {
  if (!verifySameOrigin(req)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const auth = await requireRequestSession(req);
  if (!auth.ok) return auth.response;

  const chatId = params.id;
  if (!chatId) {
    return NextResponse.json(
      { error: "Percakapan tidak ditemukan." },
      { status: 404 }
    );
  }

  let body: {
    messageIndex?: number;
    originalContent?: string;
    content?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Permintaan tidak valid." },
      { status: 400 }
    );
  }

  const { messageIndex, originalContent, content } = body;
  if (
    !Number.isInteger(messageIndex) ||
    (messageIndex as number) < 0 ||
    typeof originalContent !== "string" ||
    typeof content !== "string" ||
    !content.trim()
  ) {
    return NextResponse.json(
      { error: "Isi pesan tidak valid." },
      { status: 400 }
    );
  }

  if (auth.session.mode === "guest") {
    return NextResponse.json({
      message: {
        id: crypto.randomUUID(),
        role: "user",
        content: content.trim(),
      },
    });
  }

  const chat = await fetchConversationById(chatId);
  if (!chat || chat.user_id !== auth.session.userId) {
    return NextResponse.json(
      { error: "Anda tidak memiliki akses ke percakapan ini." },
      { status: 403 }
    );
  }

  try {
    const message = await replaceConversationUserMessage(
      chatId,
      messageIndex as number,
      originalContent,
      content.trim()
    );
    if (!message) {
      return NextResponse.json(
        { error: "Pesan sudah berubah atau tidak ditemukan." },
        { status: 409 }
      );
    }
    return NextResponse.json({ message });
  } catch (error) {
    console.error("Gagal mengedit pesan percakapan:", error);
    return NextResponse.json(
      { error: "Pesan tidak dapat diperbarui saat ini." },
      { status: 500 }
    );
  }
}
