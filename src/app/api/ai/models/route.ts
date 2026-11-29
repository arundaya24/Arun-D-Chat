import { NextResponse } from "next/server";
import {
  AI_MODEL_PROVIDERS,
  getAIModelCatalog,
  getDefaultModelOption,
} from "@/lib/ai/models";
import {
  getProviderKey,
  loadAISettings,
} from "@/lib/ai/settings";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const ip = request.headers.get("x-forwarded-for") || "anonymous_client";
  if (!checkRateLimit(`ai-model-catalog:${ip}`, 60, 60 * 1000).allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak permintaan katalog model." },
      { status: 429, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const settings = await loadAISettings();
    const catalog = await getAIModelCatalog(settings);
    const defaultModel = getDefaultModelOption(
      catalog.models,
      settings.defaultModelId
    );
    const providers = AI_MODEL_PROVIDERS.map((provider) => ({
      provider,
      configured: Boolean(getProviderKey(settings, provider)),
      modelCount: catalog.models.filter(
        (model) => model.provider === provider
      ).length,
    }));

    return NextResponse.json(
      {
        models: catalog.models,
        providers,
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
