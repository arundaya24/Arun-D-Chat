import { NextResponse } from "next/server";
import { requireRequestSession, verifySameOrigin } from "@/lib/auth/session";
import {
  fetchConversationById,
  fetchConversationModelPreference,
  saveConversationModelPreference,
} from "@/lib/chat/database";
import { ChatModelPreference } from "@/types";

interface RouteParams {
  params: { id: string };
}

export async function GET(request: Request, { params }: RouteParams) {
  const auth = await requireRequestSession(request);
  if (!auth.ok) return auth.response;

  if (auth.session.mode === "guest") {
    return NextResponse.json(
      {
        modelId: null,
        usedTokens: null,
        contextLimit: null,
        usageModelId: null,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const chat = await fetchConversationById(params.id);
  if (!chat) {
    return NextResponse.json(
      { error: "Percakapan tidak ditemukan." },
      { status: 404 }
    );
  }
  if (chat.user_id !== auth.session.userId) {
    return NextResponse.json(
      { error: "Anda tidak memiliki akses ke percakapan ini." },
      { status: 403 }
    );
  }

  try {
    const preference = await fetchConversationModelPreference(params.id);
    return NextResponse.json(preference, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal memuat model percakapan.",
      },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request, { params }: RouteParams) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const auth = await requireRequestSession(request);
  if (!auth.ok) return auth.response;

  if (auth.session.mode === "guest") {
    const body = await request.json().catch(() => ({}));
    return NextResponse.json(
      {
        modelId: typeof body.modelId === "string" ? body.modelId : null,
        usedTokens: null,
        contextLimit: null,
        usageModelId: null,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const chat = await fetchConversationById(params.id);
  if (!chat) {
    return NextResponse.json(
      { error: "Percakapan tidak ditemukan." },
      { status: 404 }
    );
  }
  if (chat.user_id !== auth.session.userId) {
    return NextResponse.json(
      { error: "Anda tidak memiliki akses ke percakapan ini." },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();
    const rawModelId =
      typeof body.modelId === "string" ? body.modelId.trim() : "";
    if (
      !rawModelId ||
      rawModelId.length > 256 ||
      /[\u0000-\u001f\u007f]/.test(rawModelId)
    ) {
      return NextResponse.json(
        { error: "ID model tidak valid." },
        { status: 400 }
      );
    }

    const preference: ChatModelPreference = {
      modelId: rawModelId,
      usedTokens: null,
      contextLimit: null,
      usageModelId: null,
    };
    await saveConversationModelPreference(params.id, preference);
    return NextResponse.json(preference, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal menyimpan model percakapan.",
      },
      { status: 500 }
    );
  }
}
