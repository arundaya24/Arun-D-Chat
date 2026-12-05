import { NextResponse } from "next/server";
import { AIModelOption, AIProvider } from "@/types";
import { AI_PROVIDERS, loadAISettings, saveAISettings, verifyAISettingsPassword, hasAISettingsPassword, getProviderKey, getProviderKeySource } from "@/lib/ai/settings";
import {
  getAIModelCatalog,
  getDefaultModelOption,
  isAIModelSelectable,
  testProviderConnection,
  VISIBLE_AI_PROVIDERS,
} from "@/lib/ai/models";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

function providerFrom(value: unknown): AIProvider | null {
  return typeof value === "string" &&
    AI_PROVIDERS.includes(value as AIProvider)
    ? (value as AIProvider)
    : null;
}

function authorize(request: Request): NextResponse | null {
  if (!hasAISettingsPassword()) {
    return NextResponse.json(
      { error: "AI_SETTINGS_PASSWORD belum dikonfigurasi di environment." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const ip = request.headers.get("x-forwarded-for") || "anonymous_client";
  const limit = checkRateLimit(`ai-settings:${ip}`, 12, 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak percobaan. Coba lagi sebentar." },
      { status: 429, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (!verifyAISettingsPassword(request.headers.get("x-ai-settings-password") || "")) {
    return NextResponse.json(
      { error: "Password pengaturan AI salah." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }
  return null;
}

function sanitizeSettings(
  settings: Awaited<ReturnType<typeof loadAISettings>>,
  models: AIModelOption[]
) {
  return {
    providers: VISIBLE_AI_PROVIDERS.map((provider) => ({
      provider,
      configured: Boolean(getProviderKey(settings, provider)),
      keySource: getProviderKeySource(settings, provider),
    })),
    defaultModelId: getDefaultModelOption(
      models,
      settings.defaultModelId
    )?.id || null,
    fallbackEnabled: settings.fallbackEnabled,
  };
}

export async function GET(request: Request) {
  const unauthorized = authorize(request);
  if (unauthorized) return unauthorized;

  try {
    const settings = await loadAISettings();
    const catalog = await getAIModelCatalog(settings);
    const visibleModels = catalog.models.filter((model) =>
      VISIBLE_AI_PROVIDERS.includes(model.provider) &&
      isAIModelSelectable(model)
    );
    return NextResponse.json(
      { settings: sanitizeSettings(settings, visibleModels), models: visibleModels },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal membaca pengaturan AI.",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function PUT(request: Request) {
  const unauthorized = authorize(request);
  if (unauthorized) return unauthorized;

  try {
    const body = await request.json();
    const provider = providerFrom(body.provider);
    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    if (!provider || provider === "google") {
      return NextResponse.json(
        { error: "Provider key ini dikelola melalui environment." },
        { status: 400 }
      );
    }
    if (
      apiKey.length < 10 ||
      apiKey.length > 512 ||
      /[\u0000-\u001f\u007f]/.test(apiKey)
    ) {
      return NextResponse.json(
        { error: "API key harus memiliki panjang 10-512 karakter." },
        { status: 400 }
      );
    }

    const settings = await loadAISettings();
    settings.keys[provider] = apiKey;
    await saveAISettings(settings);
    return NextResponse.json(
      { success: true, keySource: "stored" },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal menyimpan API key.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function PATCH(request: Request) {
  const unauthorized = authorize(request);
  if (unauthorized) return unauthorized;

  try {
    const body = await request.json();
    const settings = await loadAISettings();

    if (typeof body.fallbackEnabled === "boolean") {
      settings.fallbackEnabled = body.fallbackEnabled;
    }

    if (body.defaultModelId === null) {
      settings.defaultModelId = null;
    } else if (typeof body.defaultModelId === "string") {
      const catalog = await getAIModelCatalog(settings);
      const selectedModel = catalog.models.find(
        (model) => model.id === body.defaultModelId
      );
      if (!selectedModel || !isAIModelSelectable(selectedModel)) {
        return NextResponse.json(
          { error: "Model tidak aktif atau provider belum terhubung." },
          { status: 400 }
        );
      }
      settings.defaultModelId = selectedModel.id;
    }

    await saveAISettings(settings);
    const catalog = await getAIModelCatalog(settings);
    const visibleModels = catalog.models.filter((model) =>
      VISIBLE_AI_PROVIDERS.includes(model.provider)
    );
    return NextResponse.json(
      { settings: sanitizeSettings(settings, visibleModels) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal memperbarui pengaturan AI.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function DELETE(request: Request) {
  const unauthorized = authorize(request);
  if (unauthorized) return unauthorized;

  const { searchParams } = new URL(request.url);
  const provider = providerFrom(searchParams.get("provider"));
  if (!provider || provider === "google") {
    return NextResponse.json(
      { error: "Provider key ini dikelola melalui environment." },
      { status: 400 }
    );
  }

  try {
    const settings = await loadAISettings();
    delete settings.keys[provider];
    await saveAISettings(settings);
    return NextResponse.json(
      { success: true, keySource: getProviderKeySource(settings, provider) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal menghapus API key.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(request: Request) {
  const unauthorized = authorize(request);
  if (unauthorized) return unauthorized;

  try {
    const body = await request.json();
    const provider = providerFrom(body.provider);
    if (!provider) {
      return NextResponse.json(
        { error: "Provider tidak dikenal." },
        { status: 400 }
      );
    }
    const settings = await loadAISettings();
    const modelCount = await testProviderConnection(provider, settings);
    return NextResponse.json(
      { success: true, modelCount },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Test koneksi provider gagal.",
      },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}
