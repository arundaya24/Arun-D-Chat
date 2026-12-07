import { NextResponse } from "next/server";
import { AIModelOption, AIProvider } from "@/types";
import {
  AI_PROVIDERS,
  AISettingsScope,
  getProviderKey,
  getProviderKeySource,
  loadAISettings,
  saveAISettings,
} from "@/lib/ai/settings";
import {
  getAIModelCatalog,
  getDefaultModelOption,
  isAIModelSelectable,
  testProviderConnection,
  VISIBLE_AI_PROVIDERS,
} from "@/lib/ai/models";
import { verifyPassword } from "@/lib/auth/crypto";
import {
  attachGuestKeysCookie,
  attachUserKeysCookie,
  getAISettingsScopeFromSession,
  getClientIp,
  RequestAuthSession,
  requireRequestSession,
  verifySameOrigin,
} from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

function providerFrom(value: unknown): AIProvider | null {
  return typeof value === "string" &&
    AI_PROVIDERS.includes(value as AIProvider)
    ? (value as AIProvider)
    : null;
}

function scopeFromSession(session: RequestAuthSession): AISettingsScope {
  return getAISettingsScopeFromSession(session);
}

function attachSettingsCookie(
  response: NextResponse,
  request: Request,
  session: RequestAuthSession,
  saved: Awaited<ReturnType<typeof loadAISettings>>
): void {
  if (session.mode === "guest") {
    attachGuestKeysCookie(response, request, session.guestId, saved);
  } else {
    // Keeps API keys consistent across stateless Vercel instances
    attachUserKeysCookie(response, request, session.userId, saved);
  }
}

async function authorize(
  request: Request
): Promise<
  | { ok: true; session: RequestAuthSession; scope: AISettingsScope }
  | { ok: false; response: NextResponse }
> {
  if (request.method !== "GET" && !verifySameOrigin(request)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Permintaan lintas asal ditolak." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      ),
    };
  }

  const auth = await requireRequestSession(request);
  if (!auth.ok) return auth;

  const { session } = auth;
  const scope = scopeFromSession(session);

  // Guest mode uses volatile session-only API keys (no registered account password).
  if (session.mode === "guest") {
    return { ok: true, session, scope };
  }

  const ip = getClientIp(request);
  const limit = checkRateLimit(
    `ai-settings:${session.userId}:${ip}`,
    15,
    60 * 1000
  );
  if (!limit.allowed) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Terlalu banyak percobaan. Coba lagi sebentar." },
        { status: 429, headers: { "Cache-Control": "no-store" } }
      ),
    };
  }

  const candidatePassword =
    request.headers.get("x-ai-settings-password") || "";
  if (!verifyPassword(candidatePassword, session.userRecord.password_hash)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Password akun Anda salah." },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      ),
    };
  }

  return { ok: true, session, scope };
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
    defaultModelId:
      getDefaultModelOption(models, settings.defaultModelId)?.id || null,
    fallbackEnabled: settings.fallbackEnabled,
  };
}

export async function GET(request: Request) {
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;

  try {
    const settings = await loadAISettings(auth.scope);
    const catalog = await getAIModelCatalog(settings);
    const visibleModels = catalog.models.filter(
      (model) =>
        VISIBLE_AI_PROVIDERS.includes(model.provider) &&
        isAIModelSelectable(model)
    );
    return NextResponse.json(
      {
        settings: sanitizeSettings(settings, visibleModels),
        models: visibleModels,
        mode: auth.session.mode,
      },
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
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const provider = providerFrom(body.provider);
    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    if (!provider || !VISIBLE_AI_PROVIDERS.includes(provider)) {
      return NextResponse.json(
        { error: "Provider tidak didukung." },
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

    const settings = await loadAISettings(auth.scope);
    settings.keys[provider] = apiKey;
    const saved = await saveAISettings(settings, auth.scope);
    const response = NextResponse.json(
      { success: true, keySource: "stored" },
      { headers: { "Cache-Control": "no-store" } }
    );
    attachSettingsCookie(response, request, auth.session, saved);
    return response;
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Gagal menyimpan API key.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function PATCH(request: Request) {
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const settings = await loadAISettings(auth.scope);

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

    const saved = await saveAISettings(settings, auth.scope);
    const catalog = await getAIModelCatalog(saved);
    const visibleModels = catalog.models.filter((model) =>
      VISIBLE_AI_PROVIDERS.includes(model.provider)
    );
    const response = NextResponse.json(
      { settings: sanitizeSettings(saved, visibleModels) },
      { headers: { "Cache-Control": "no-store" } }
    );
    attachSettingsCookie(response, request, auth.session, saved);
    return response;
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
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const provider = providerFrom(searchParams.get("provider"));
  if (!provider || !VISIBLE_AI_PROVIDERS.includes(provider)) {
    return NextResponse.json(
      { error: "Provider tidak didukung." },
      { status: 400 }
    );
  }

  try {
    const settings = await loadAISettings(auth.scope);
    delete settings.keys[provider];
    const saved = await saveAISettings(settings, auth.scope);
    const response = NextResponse.json(
      { success: true, keySource: getProviderKeySource(saved, provider) },
      { headers: { "Cache-Control": "no-store" } }
    );
    attachSettingsCookie(response, request, auth.session, saved);
    return response;
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Gagal menghapus API key.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(request: Request) {
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const provider = providerFrom(body.provider);
    if (!provider) {
      return NextResponse.json(
        { error: "Provider tidak dikenal." },
        { status: 400 }
      );
    }
    const settings = await loadAISettings(auth.scope);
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
