import { createHash } from "crypto";
import { AIModelOption, AIProvider } from "@/types";
import { getProviderKey, StoredAISettings } from "@/lib/ai/settings";

interface ModelListResult {
  models: AIModelOption[];
  errors: Partial<Record<AIProvider, string>>;
}

interface OpenRouterEntry {
  id: string;
  name: string;
  context_length: number;
  architecture: {
    input_modalities: string[];
    output_modalities: string[];
  };
  pricing: {
    prompt: string;
    completion: string;
  };
  top_provider?: {
    max_completion_tokens?: number;
  };
  created?: number;
  expiration_date?: string | null;
}

export const AI_MODEL_PROVIDERS: AIProvider[] = [
  "google",
  "openai",
  "anthropic",
  "groq",
  "openrouter",
  "kimi",
];

export const VISIBLE_AI_PROVIDERS: AIProvider[] = [
  "google",
  "groq",
  "openrouter",
  "kimi",
];
const GOOGLE_FREE_TIER_MODELS = new Set([
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
  "gemini-3.1-flash-lite-preview",
  "gemini-3.5-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-4-hydrogen",
]);
const GOOGLE_NON_CHAT_MODEL_PATTERN =
  /(?:tts|transcrib|speech|audio|image|video|music|banana|computer[\s-]*use|robotics|omni|live|research|lyria|imagen|deprecated|retired)/i;
const MODEL_CACHE_TTL_MS = 60 * 1000;

declare global {
  var __ai_provider_model_cache:
    | Map<string, { expiresAt: number; models: AIModelOption[] }>
    | undefined;
  var __ai_provider_stale_cache: Map<string, AIModelOption[]> | undefined;
  var __openrouter_model_directory:
    | { expiresAt: number; entries: OpenRouterEntry[] }
    | undefined;
}

const FALLBACK_MODELS_BY_PROVIDER: Record<AIProvider, AIModelOption[]> = {
  google: [
    {
      id: "gemini-3.5-flash-lite",
      displayName: "Gemini 3.5 Flash-Lite",
      provider: "google",
      contextLimit: 1048576,
      outputLimit: 65536,
      capabilities: ["text", "streaming", "vision"],
      availability: "active",
      tier: "free",
    },
    {
      id: "gemini-3-flash-preview",
      displayName: "Gemini 3 Flash Preview",
      provider: "google",
      contextLimit: 1048576,
      outputLimit: 65536,
      capabilities: ["text", "streaming", "vision"],
      availability: "active",
      tier: "free",
    },
  ],
  openai: [
    {
      id: "gpt-4o-mini",
      displayName: "GPT-4o mini",
      provider: "openai",
      contextLimit: 128000,
      outputLimit: 16384,
      capabilities: ["text", "streaming", "vision"],
      availability: "active",
      tier: "paid",
    },
    {
      id: "gpt-4o",
      displayName: "GPT-4o",
      provider: "openai",
      contextLimit: 128000,
      outputLimit: 16384,
      capabilities: ["text", "streaming", "vision"],
      availability: "active",
      tier: "paid",
    },
  ],
  anthropic: [
    {
      id: "claude-3-5-sonnet-latest",
      displayName: "Claude 3.5 Sonnet",
      provider: "anthropic",
      contextLimit: 200000,
      outputLimit: 8192,
      capabilities: ["text", "streaming", "vision"],
      availability: "active",
      tier: "paid",
    },
  ],
  groq: [
    {
      id: "llama-3.3-70b-versatile",
      displayName: "Llama 3.3 70B Versatile",
      provider: "groq",
      contextLimit: 131072,
      outputLimit: 32768,
      capabilities: ["text", "streaming"],
      availability: "active",
      tier: "free",
    },
  ],
  openrouter: [
    {
      id: "google/gemini-2.0-flash-exp:free",
      displayName: "Google: Gemini 2.0 Flash Experimental (free)",
      provider: "openrouter",
      contextLimit: 1048576,
      outputLimit: 8192,
      capabilities: ["text", "streaming", "vision"],
      availability: "active",
      tier: "free",
    },
  ],
  kimi: [
    {
      id: "kimi-k2.5",
      displayName: "Kimi K2.5",
      provider: "kimi",
      contextLimit: 262144,
      outputLimit: 32768,
      capabilities: ["text", "streaming", "vision"],
      availability: "active",
      tier: "paid",
    },
    {
      id: "kimi-k2-0711-preview",
      displayName: "Kimi K2 Preview",
      provider: "kimi",
      contextLimit: 131072,
      outputLimit: 16384,
      capabilities: ["text", "streaming"],
      availability: "active",
      tier: "paid",
    },
    {
      id: "moonshot-v1-8k",
      displayName: "Moonshot v1 8K",
      provider: "kimi",
      contextLimit: 8192,
      outputLimit: 4096,
      capabilities: ["text", "streaming"],
      availability: "active",
      tier: "paid",
    },
  ],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function arrayFrom(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

async function fetchJSON(
  url: string,
  headers?: Record<string, string>
): Promise<unknown> {
  const response = await fetch(url, {
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
}

async function fetchOpenRouterDirectory(): Promise<OpenRouterEntry[]> {
  const cached = globalThis.__openrouter_model_directory;
  if (cached && cached.expiresAt > Date.now()) return cached.entries;

  const json = await fetchJSON("https://openrouter.ai/api/v1/models");
  if (!isRecord(json)) return [];

  const entries = arrayFrom(json.data)
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .map((entry) => {
      const architecture = isRecord(entry.architecture)
        ? entry.architecture
        : {};
      const pricing = isRecord(entry.pricing) ? entry.pricing : {};
      const topProvider = isRecord(entry.top_provider)
        ? entry.top_provider
        : {};
      return {
        id: asString(entry.id),
        name: asString(entry.name),
        context_length: asNumber(entry.context_length),
        architecture: {
          input_modalities: arrayFrom(architecture.input_modalities).filter(
            (item): item is string => typeof item === "string"
          ),
          output_modalities: arrayFrom(architecture.output_modalities).filter(
            (item): item is string => typeof item === "string"
          ),
        },
        pricing: {
          prompt: asString(pricing.prompt),
          completion: asString(pricing.completion),
        },
        top_provider: {
          max_completion_tokens: asNumber(topProvider.max_completion_tokens),
        },
        created: asNumber(entry.created),
        expiration_date:
          typeof entry.expiration_date === "string"
            ? entry.expiration_date
            : null,
      };
    });
  globalThis.__openrouter_model_directory = {
    expiresAt: Date.now() + MODEL_CACHE_TTL_MS,
    entries,
  };
  return entries;
}

function createOption(
  id: string,
  displayName: string,
  provider: AIProvider,
  contextLimit: number,
  outputLimit: number,
  tier: AIModelOption["tier"],
  capabilities: string[] = ["text", "streaming"]
): AIModelOption | null {
  if (
    !id ||
    id.length > 256 ||
    /[\u0000-\u001f\u007f]/.test(id) ||
    !displayName ||
    displayName.length > 160 ||
    contextLimit <= 0 ||
    outputLimit <= 0
  ) {
    return null;
  }
  return {
    id,
    displayName,
    provider,
    contextLimit,
    outputLimit,
    capabilities,
    availability: "active",
    tier,
  };
}

async function getGoogleModels(apiKey: string): Promise<AIModelOption[]> {
  const json = await fetchJSON(
    "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
    { "x-goog-api-key": apiKey }
  );
  if (!isRecord(json)) return [];

  return arrayFrom(json.models)
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .filter((entry) => {
      const id =
        asString(entry.baseModelId) ||
        asString(entry.name).replace(/^models\//, "");
      const modelName = `${id} ${asString(entry.displayName)}`;
      return (
        /^(?:gemini|gemma)-/i.test(id) &&
        arrayFrom(entry.supportedGenerationMethods).includes(
          "generateContent"
        ) &&
        !GOOGLE_NON_CHAT_MODEL_PATTERN.test(modelName)
      );
    })
    .map((entry) => {
      const id = asString(entry.baseModelId) || asString(entry.name).replace(/^models\//, "");
      const capabilities = ["text", "streaming"];
      if (/^gemini-/i.test(id)) {
        capabilities.push("vision");
      }
      if (arrayFrom(entry.supportedGenerationMethods).includes("embedContent")) {
        capabilities.push("embeddings");
      }
      return createOption(
        id,
        asString(entry.displayName) || id,
        "google",
        asNumber(entry.inputTokenLimit),
        asNumber(entry.outputTokenLimit),
        GOOGLE_FREE_TIER_MODELS.has(id.toLowerCase()) ? "free" : "paid",
        capabilities
      );
    })
    .filter((entry): entry is AIModelOption => entry !== null);
}

async function getOpenAIModels(
  apiKey: string,
  directory: OpenRouterEntry[]
): Promise<AIModelOption[]> {
  const json = await fetchJSON("https://api.openai.com/v1/models", {
    Authorization: `Bearer ${apiKey}`,
  });
  if (!isRecord(json)) return [];

  const metadata = new Map(
    directory
      .filter((entry) => entry.id.startsWith("openai/"))
      .map((entry) => [entry.id.slice("openai/".length), entry])
  );

  return arrayFrom(json.data)
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .map((entry) => {
      const id = asString(entry.id);
      if (
        !/^(?:gpt-|o1|o3|o4|chatgpt-)/i.test(id) ||
        /(?:realtime|audio|transcrib|tts|whisper|dall-e|embedding|moderation|sora|search|instruct|babbage|davinci)/i.test(
          id
        )
      ) {
        return null;
      }
      const model = metadata.get(id);
      if (
        model &&
        (!model.architecture.input_modalities.includes("text") ||
          !model.architecture.output_modalities.includes("text"))
      ) {
        return null;
      }
      const capabilities = ["text", "streaming"];
      if (
        model?.architecture.input_modalities.includes("image") ||
        /(?:gpt-4o|gpt-4\.1|gpt-4\.5|gpt-4-turbo|o1|o3|o4|chatgpt-4o)/i.test(id)
      ) {
        capabilities.push("vision");
      }
      return createOption(
        id,
        model ? model.name.replace(/^OpenAI:\s*/i, "") : id,
        "openai",
        model?.context_length || 128000,
        model?.top_provider?.max_completion_tokens || 16384,
        "paid",
        capabilities
      );
    })
    .filter((entry): entry is AIModelOption => entry !== null);
}

async function getAnthropicModels(apiKey: string): Promise<AIModelOption[]> {
  const json = await fetchJSON(
    "https://api.anthropic.com/v1/models?limit=1000&lifecycle=active",
    {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    }
  );
  if (!isRecord(json)) return [];

  return arrayFrom(json.data)
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .filter((entry) => entry.lifecycle === undefined || entry.lifecycle === "active")
    .map((entry) => {
      const id = asString(entry.id);
      const capabilities = ["text", "streaming"];
      const modelCapabilities = isRecord(entry.capabilities)
        ? entry.capabilities
        : {};
      const imageInput = isRecord(modelCapabilities.image_input)
        ? modelCapabilities.image_input
        : {};
      if (imageInput.supported === true) capabilities.push("vision");
      return createOption(
        id,
        asString(entry.display_name) || id,
        "anthropic",
        asNumber(entry.max_input_tokens),
        asNumber(entry.max_tokens),
        "paid",
        capabilities
      );
    })
    .filter((entry): entry is AIModelOption => entry !== null);
}

async function getGroqModels(apiKey: string): Promise<AIModelOption[]> {
  const json = await fetchJSON("https://api.groq.com/openai/v1/models", {
    Authorization: `Bearer ${apiKey}`,
  });
  if (!isRecord(json)) return [];

  return arrayFrom(json.data)
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .filter((entry) => entry.active === undefined || entry.active === true)
    .map((entry) => {
      const id = asString(entry.id);
      const outputLimit =
        asNumber(entry.max_completion_tokens) ||
        asNumber(entry.max_output_tokens) ||
        8192;
      const capabilities = ["text", "streaming"];
      if (/(?:vision|llama-4)/i.test(id)) {
        capabilities.push("vision");
      }
      return createOption(
        id,
        id,
        "groq",
        asNumber(entry.context_window) || 8192,
        outputLimit,
        "free",
        capabilities
      );
    })
    .filter((entry): entry is AIModelOption => entry !== null);
}

async function getOpenRouterModels(): Promise<AIModelOption[]> {
  const directory = await fetchOpenRouterDirectory();
  return directory
    .filter(
      (entry) =>
        entry.architecture.input_modalities.includes("text") &&
        entry.architecture.output_modalities.includes("text") &&
        (!entry.expiration_date ||
          new Date(entry.expiration_date).getTime() > Date.now())
    )
    .map((entry) => {
      const capabilities = ["text", "streaming"];
      if (entry.architecture.input_modalities.includes("image")) {
        capabilities.push("vision");
      }
      return createOption(
        entry.id,
        entry.name,
        "openrouter",
        entry.context_length,
        entry.top_provider?.max_completion_tokens || 0,
        Number(entry.pricing.prompt) === 0 &&
          Number(entry.pricing.completion) === 0
          ? "free"
          : "paid",
        capabilities
      );
    })
    .filter((entry): entry is AIModelOption => entry !== null)
    .sort((a, b) => {
      const aFree = a.tier === "free" ? 0 : 1;
      const bFree = b.tier === "free" ? 0 : 1;
      return aFree - bFree || a.displayName.localeCompare(b.displayName);
    })
    .slice(0, 250);
}

async function getKimiModels(apiKey: string): Promise<AIModelOption[]> {
  const baseUrl =
    process.env.KIMI_BASE_URL?.trim().replace(/\/+$/, "") ||
    "https://api.moonshot.ai/v1";
  const json = await fetchJSON(`${baseUrl}/models`, {
    Authorization: `Bearer ${apiKey}`,
  });
  if (!isRecord(json)) return [];

  return arrayFrom(json.data)
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .map((entry) => {
      const id = asString(entry.id);
      if (!id) return null;
      const lower = id.toLowerCase();
      let contextLimit = 131072;
      if (lower.includes("256k") || lower.includes("k2.5")) contextLimit = 262144;
      else if (lower.includes("128k")) contextLimit = 131072;
      else if (lower.includes("32k")) contextLimit = 32768;
      else if (lower.includes("8k")) contextLimit = 8192;

      const capabilities = ["text", "streaming"];
      if (/(?:vision|kimi-k2\.5|kimi-latest)/i.test(id)) {
        capabilities.push("vision");
      }
      return createOption(
        id,
        id,
        "kimi",
        contextLimit,
        16384,
        "paid",
        capabilities
      );
    })
    .filter((entry): entry is AIModelOption => entry !== null);
}

async function getProviderModels(
  provider: AIProvider,
  apiKey: string
): Promise<AIModelOption[]> {
  if (provider === "google") return getGoogleModels(apiKey);
  if (provider === "openai") {
    let directory: OpenRouterEntry[] = [];
    try {
      directory = await fetchOpenRouterDirectory();
    } catch {
      directory = globalThis.__openrouter_model_directory?.entries || [];
    }
    return getOpenAIModels(apiKey, directory);
  }
  if (provider === "anthropic") return getAnthropicModels(apiKey);
  if (provider === "groq") return getGroqModels(apiKey);
  if (provider === "kimi") return getKimiModels(apiKey);
  return getOpenRouterModels();
}

export async function getAIModelCatalog(
  settings: StoredAISettings
): Promise<ModelListResult> {
  if (!globalThis.__ai_provider_model_cache) {
    globalThis.__ai_provider_model_cache = new Map();
  }
  if (!globalThis.__ai_provider_stale_cache) {
    globalThis.__ai_provider_stale_cache = new Map();
  }

  const availableProviders = AI_MODEL_PROVIDERS.filter(
    (provider) => getProviderKey(settings, provider)
  );
  const outcomes: Array<{
    provider: AIProvider;
    models: AIModelOption[];
    error?: string;
  }> = await Promise.all(
    availableProviders.map(async (provider) => {
      const apiKey = getProviderKey(settings, provider);
      if (!apiKey) return { provider, models: [] as AIModelOption[] };
      const keyDigest = createHash("sha256")
        .update(`${provider}\0${apiKey}`)
        .digest("hex");
      try {
        const cached = globalThis.__ai_provider_model_cache?.get(keyDigest);
        const models =
          cached && cached.expiresAt > Date.now()
            ? cached.models
            : await getProviderModels(provider, apiKey);
        globalThis.__ai_provider_model_cache?.set(keyDigest, {
          expiresAt: Date.now() + MODEL_CACHE_TTL_MS,
          models,
        });
        if (models.length > 0) {
          globalThis.__ai_provider_stale_cache?.set(keyDigest, models);
        }
        return { provider, models };
      } catch {
        const stale =
          globalThis.__ai_provider_stale_cache?.get(keyDigest) ||
          FALLBACK_MODELS_BY_PROVIDER[provider];
        return {
          provider,
          models: stale,
        };
      }
    })
  );

  const models = outcomes.flatMap((outcome) => outcome.models);
  const errors: ModelListResult["errors"] = {};
  for (const outcome of outcomes) {
    if (outcome.error) errors[outcome.provider] = outcome.error;
  }
  return {
    models: models.sort(
      (a, b) =>
        AI_MODEL_PROVIDERS.indexOf(a.provider) -
          AI_MODEL_PROVIDERS.indexOf(b.provider) ||
        a.displayName.localeCompare(b.displayName)
    ),
    errors,
  };
}

export async function testProviderConnection(
  provider: AIProvider,
  settings: StoredAISettings
): Promise<number> {
  const key = getProviderKey(settings, provider);
  if (!key) throw new Error("API key provider ini belum dikonfigurasi.");
  if (provider === "openrouter") {
    await fetchJSON("https://openrouter.ai/api/v1/auth/key", {
      Authorization: `Bearer ${key}`,
    });
  }
  const models = await getProviderModels(provider, key);
  if (models.length === 0) {
    throw new Error("Koneksi berhasil, tetapi tidak ada model chat yang aktif.");
  }
  return models.length;
}

export function isVisionCapableModel(model: AIModelOption): boolean {
  if (model.capabilities.includes("vision")) return true;
  if (model.provider === "google" && /^gemini-/i.test(model.id)) return true;
  if (
    model.provider === "openai" &&
    /(?:gpt-4o|gpt-4\.1|gpt-4\.5|gpt-4-turbo|o1|o3|o4|chatgpt-4o)/i.test(
      model.id
    )
  ) {
    return true;
  }
  if (model.provider === "anthropic" && /^claude-(?:3|4)/i.test(model.id)) {
    return true;
  }
  if (
    model.provider === "openrouter" &&
    /(?:gemini|gpt-4o|gpt-4\.1|claude-3|claude-4|vision|vl)/i.test(model.id)
  ) {
    return true;
  }
  if (
    model.provider === "kimi" &&
    /(?:vision|kimi-k2\.5|kimi-latest)/i.test(model.id)
  ) {
    return true;
  }
  return false;
}

export function resolveFallbackModelOption(
  modelId: string | null | undefined,
  settings: StoredAISettings
): AIModelOption | null {
  if (!modelId || typeof modelId !== "string") return null;
  const trimmed = modelId.trim();
  if (!trimmed || trimmed.length > 256 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return null;
  }

  let inferredProvider: AIProvider | null = null;
  if (trimmed.includes("/")) {
    inferredProvider = "openrouter";
  } else if (/^(?:gemini|gemma)-/i.test(trimmed)) {
    inferredProvider = "google";
  } else if (/^claude-/i.test(trimmed)) {
    inferredProvider = "anthropic";
  } else if (/^(?:gpt-|o1|o3|o4|chatgpt-)/i.test(trimmed)) {
    inferredProvider = "openai";
  } else if (/^(?:kimi|moonshot)-/i.test(trimmed)) {
    inferredProvider = "kimi";
  } else if (/^(?:llama|mixtral|qwen|deepseek|gemma2|allam|moonshotai)/i.test(trimmed)) {
    inferredProvider = "groq";
  }

  if (!inferredProvider || !getProviderKey(settings, inferredProvider)) {
    return null;
  }

  const candidate: AIModelOption = {
    id: trimmed,
    displayName: trimmed,
    provider: inferredProvider,
    contextLimit: inferredProvider === "google" ? 1048576 : 128000,
    outputLimit: 8192,
    capabilities: ["text", "streaming"],
    availability: "active",
    tier:
      inferredProvider === "groq" ||
      GOOGLE_FREE_TIER_MODELS.has(trimmed.toLowerCase()) ||
      /:free$/i.test(trimmed)
        ? "free"
        : "paid",
  };
  if (isVisionCapableModel(candidate)) {
    candidate.capabilities.push("vision");
  }
  return candidate;
}

export function getDefaultModelOption(
  models: AIModelOption[],
  configuredModelId?: string | null
): AIModelOption | null {
  if (configuredModelId) {
    const configuredModel = models.find(
      (model) => model.id === configuredModelId
    );
    if (configuredModel) return configuredModel;
  }

  const environmentModelId = process.env.AI_MODEL;
  if (environmentModelId) {
    const environmentModel = models.find(
      (model) => model.id === environmentModelId
    );
    if (environmentModel) return environmentModel;
  }

  return (
    models.find(
      (model) =>
        model.provider === "google" &&
        /gemini.*flash/i.test(`${model.id} ${model.displayName}`)
    ) ||
    models.find((model) => model.provider === "google") ||
    models[0] ||
    null
  );
}
