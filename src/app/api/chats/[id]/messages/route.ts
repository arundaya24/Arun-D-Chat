import { NextResponse } from "next/server";
import {
  fetchConversationMessages,
  replaceConversationUserMessage,
} from "@/lib/chat/database";

export async function GET(
  _req: Request,
  { params }: { params: { id: string } }
) {
  try {
    const chatId = params.id;
    if (!chatId) {
      return NextResponse.json({ messages: [] });
    }

    const messages = await fetchConversationMessages(chatId);
    return NextResponse.json({ messages: messages || [] });
  } catch (err: any) {
    return NextResponse.json({ messages: [] });
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: { id: string } }
) {
  const chatId = params.id;
  if (!chatId) {
    return NextResponse.json({ error: "Percakapan tidak ditemukan." }, { status: 404 });
  }

  let body: {
    messageIndex?: number;
    originalContent?: string;
    content?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Permintaan tidak valid." }, { status: 400 });
  }

  const { messageIndex, originalContent, content } = body;
  if (
    !Number.isInteger(messageIndex) ||
    (messageIndex as number) < 0 ||
    typeof originalContent !== "string" ||
    typeof content !== "string" ||
    !content.trim()
  ) {
    return NextResponse.json({ error: "Isi pesan tidak valid." }, { status: 400 });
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
