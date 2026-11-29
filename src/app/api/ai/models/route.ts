import { NextResponse } from "next/server";
import {
  getAIModelCatalog,
  getDefaultModelOption,
} from "@/lib/ai/models";
import { loadAISettings } from "@/lib/ai/settings";

export const runtime = "nodejs";

export async function GET() {
  try {
    const settings = await loadAISettings();
    const catalog = await getAIModelCatalog(settings);
    const defaultModel = getDefaultModelOption(
      catalog.models,
      settings.defaultModelId
    );

    return NextResponse.json(
      {
        models: catalog.models,
        errors: catalog.errors,
        defaultModelId: defaultModel?.id || null,
        fallbackEnabled: settings.fallbackEnabled,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal memuat daftar model AI.",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
