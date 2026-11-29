import { NextResponse } from "next/server";
import { getAIModelCatalog } from "@/lib/ai/models";
import { loadAISettings } from "@/lib/ai/settings";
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
    const modelId = typeof body.modelId === "string" ? body.modelId : null;
    if (!modelId) {
      return NextResponse.json({ error: "ID model tidak valid." }, { status: 400 });
    }

    const settings = await loadAISettings();
    const catalog = await getAIModelCatalog(settings);
    const model = catalog.models.find((candidate) => candidate.id === modelId);
    if (!model) {
      return NextResponse.json(
        { error: "Model tidak aktif atau provider belum terhubung." },
        { status: 400 }
      );
    }

    const preference: ChatModelPreference = {
      modelId: model.id,
      promptTokens: null,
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
