import { NextResponse } from "next/server";
import {
  getAIModelCatalog,
  getDefaultModelOption,
  VISIBLE_AI_PROVIDERS,
} from "@/lib/ai/models";
import {
  AISettingsScope,
  getProviderKey,
  loadAISettings,
} from "@/lib/ai/settings";
import { getClientIp, requireRequestSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const ip = getClientIp(request);
  if (!checkRateLimit(`ai-model-catalog:${ip}`, 60, 60 * 1000).allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak permintaan katalog model." },
      { status: 429, headers: { "Cache-Control": "no-store" } }
    );
  }

  const auth = await requireRequestSession(request);
  if (!auth.ok) return auth.response;

  const scope: AISettingsScope =
    auth.session.mode === "guest"
      ? {
          mode: "guest",
          guestId: auth.session.guestId,
          cookieSettings: auth.session.guestSettings,
        }
      : { mode: "user", userId: auth.session.userId };

  try {
    const settings = await loadAISettings(scope);
    const catalog = await getAIModelCatalog(settings);
    const visibleModels = catalog.models.filter((model) =>
      VISIBLE_AI_PROVIDERS.includes(model.provider)
    );
    const defaultModel = getDefaultModelOption(
      visibleModels,
      settings.defaultModelId
    );
    const providers = VISIBLE_AI_PROVIDERS.map((provider) => ({
      provider,
      configured: Boolean(getProviderKey(settings, provider)),
      modelCount: visibleModels.filter(
        (model) =>
          model.provider === provider &&
          model.availability === "active" &&
          model.lifecycleStatus !== "retired" &&
          model.lifecycleStatus !== "unknown"
      ).length,
    }));

    return NextResponse.json(
      {
        models: visibleModels,
        providers,
        errors: catalog.errors,
        diagnostics: catalog.diagnostics,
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
