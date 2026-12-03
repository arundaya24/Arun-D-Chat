import { NextResponse } from "next/server";
import {
  fetchConversationById,
  fetchConversationModelPreference,
  saveConversationModelPreference,
} from "@/lib/chat/database";
import { ChatModelPreference } from "@/types";

interface RouteParams {
  params: { id: string };
}

export async function GET(_request: Request, { params }: RouteParams) {
  const chat = await fetchConversationById(params.id);
  if (!chat) {
    return NextResponse.json({ error: "Percakapan tidak ditemukan." }, { status: 404 });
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
  const chat = await fetchConversationById(params.id);
  if (!chat) {
    return NextResponse.json({ error: "Percakapan tidak ditemukan." }, { status: 404 });
  }

  try {
    const body = await request.json();
    const rawModelId = typeof body.modelId === "string" ? body.modelId.trim() : "";
    if (
      !rawModelId ||
      rawModelId.length > 256 ||
      /[\u0000-\u001f\u007f]/.test(rawModelId)
    ) {
      return NextResponse.json({ error: "ID model tidak valid." }, { status: 400 });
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
