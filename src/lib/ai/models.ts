import { createHash } from "crypto";
import {
  AIModelOption,
  AIProvider,
  ModelLifecycleStatus,
} from "@/types";
import { getProviderKey, StoredAISettings } from "@/lib/ai/settings";

interface ModelListResult {
  models: AIModelOption[];
  errors: Partial<Record<AIProvider, string>>;
  diagnostics: Partial<Record<AIProvider, ProviderCatalogError>>;
}

interface LifecycleRecord {
  status: ModelLifecycleStatus;
  source: string;
  replacementModelId?: string;
  retiresAt?: string | null;
}

interface ProviderCatalogError {
  message: string;
  status: number | null;
  category:
    | "authentication"
    | "permission"
    | "endpoint"
    | "temporary"
    | "unknown";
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
const LIFECYCLE_DOCUMENT_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const PROVIDER_LIFECYCLE_DOCUMENTS: Partial<Record<AIProvider, string>> = {
  google: "https://ai.google.dev/gemini-api/docs/deprecations.md",
  openai: "https://developers.openai.com/api/docs/deprecations.md",
  anthropic:
    "https://platform.claude.com/docs/en/about-claude/model-deprecations.md",
  groq: "https://console.groq.com/docs/deprecations.md",
  kimi: "https://platform.kimi.ai/docs/models.md",
};

declare global {
  var __ai_provider_model_cache:
    | Map<string, { expiresAt: number; models: AIModelOption[] }>
    | undefined;
  var __ai_provider_stale_cache: Map<string, AIModelOption[]> | undefined;
  var __openrouter_model_directory:
    | { expiresAt: number; entries: OpenRouterEntry[] }
    | undefined;
  var __ai_provider_lifecycle_cache:
    | Map<string, { expiresAt: number; records: Map<string, LifecycleRecord> }>
    | undefined;
}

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

class CatalogFetchError extends Error {
  constructor(
    message: string,
    readonly status: number | null
  ) {
    super(message);
    this.name = "CatalogFetchError";
  }
}

function isSelectableModel(model: AIModelOption): boolean {
  return (
    model.availability === "active" &&
    model.lifecycleStatus !== "retired" &&
    model.lifecycleStatus !== "unknown"
  );
}

function lifecycleStatusFromDate(
  date: string | null,
  activeStatus: ModelLifecycleStatus = "deprecated"
): ModelLifecycleStatus {
  if (!date) return activeStatus;
  const timestamp = Date.parse(date);
  if (!Number.isFinite(timestamp)) return activeStatus;
  return timestamp < Date.now() ? "retired" : activeStatus;
}

function extractModelIds(value: string): string[] {
  const codeIds = Array.from(value.matchAll(/`([^`]+)`/g), (match) =>
    match[1].trim()
  ).filter((id) => /^[\w./:-]+$/.test(id));
  if (codeIds.length > 0) return codeIds;

  return value
    .split(/[,;]|\s+or\s+/i)
    .map((item) => item.trim().replace(/^\*+|\*+$/g, ""))
    .filter((item) => /^[\w][\w./:-]*$/.test(item));
}

function parseLifecycleDocument(
  provider: AIProvider,
  source: string,
  document: string
): Map<string, LifecycleRecord> {
  const records = new Map<string, LifecycleRecord>();
  const add = (
    modelCell: string,
    status: ModelLifecycleStatus,
    replacementCell?: string,
    retiresAt?: string | null
  ) => {
    for (const id of extractModelIds(modelCell)) {
      records.set(id, {
        status,
        source,
        replacementModelId: replacementCell
          ? extractModelIds(replacementCell)[0]
          : undefined,
        retiresAt,
      });
    }
  };

  const normalized = document
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#x27;|&#39;/gi, "'");

  if (provider === "google") {
    const tableMatches = Array.from(
      normalized.matchAll(/\{% table %\}([\s\S]*?)\{% \/table %\}/gi)
    );
    for (const tableMatch of tableMatches) {
      const block = tableMatch[1];
      const rows = block.split("---").slice(1);
      for (const row of rows) {
        const cells = Array.from(
          row.matchAll(/^\s*\*\s*(.*?)\s*$/gm),
          (match) => match[1].trim()
        );
        if (cells.length < 3) continue;
        const id = extractModelIds(cells[0])[0];
        if (!id) continue;
        const shutdownText = cells[2];
        const shutdownDate = Date.parse(shutdownText);
        const retiresAt = Number.isFinite(shutdownDate)
          ? new Date(shutdownDate).toISOString()
          : null;
        const tableIndex = tableMatch.index || 0;
        const precedingHeadings = Array.from(
          normalized
            .slice(0, tableIndex)
            .matchAll(/^#{1,6}\s+.*$/gm),
          (match) => match[0]
        );
        const sectionHeading =
          precedingHeadings[precedingHeadings.length - 1] || "";
        const rowIndex = normalized.indexOf(id, tableIndex);
        const surroundingText = normalized.slice(
          Math.max(0, rowIndex - 500),
          rowIndex + 1200
        );
        const autoRoutes =
          new RegExp(
            `\\b${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b[\\s\\S]{0,500}automatically route`,
            "i"
          ).test(surroundingText);
        const deprecatedSection = /deprecated models/i.test(sectionHeading);
        let status: ModelLifecycleStatus = "active";
        if (autoRoutes) {
          status = "deprecated";
        } else if (Number.isFinite(shutdownDate)) {
          status = lifecycleStatusFromDate(shutdownText);
        } else if (deprecatedSection) {
          status = "retired";
        } else if (/n\/a/i.test(shutdownText)) {
          status = "deprecated";
        }
        if (status === "active") continue;
        add(cells[0], status, cells[3], retiresAt);
      }
    }

    const calloutPattern =
      /`([^`]+)`\s+is deprecated[\s\S]{0,700}?(?:replacement|route(?:d|s)?)\D{0,180}`([^`]+)`/gi;
    let calloutMatch: RegExpExecArray | null;
    while ((calloutMatch = calloutPattern.exec(normalized)) !== null) {
      add(calloutMatch[1], "deprecated", calloutMatch[2]);
    }
  } else {
    const tableLines = normalized.split(/\r?\n/);
    let header: string[] | null = null;
    let inKimiDeprecatedSection = false;
    for (const line of tableLines) {
      if (/^#{1,4}\s+/.test(line)) {
        inKimiDeprecatedSection = /^#{1,4}\s+deprecated models\b/i.test(line);
      }
      if (!line.trim().startsWith("|")) continue;
      const cells = line
        .trim()
        .replace(/^\|/,"")
        .replace(/\|$/,"")
        .split("|")
        .map((cell) => cell.trim());
      if (cells.every((cell) => /^:?-{2,}:?$/.test(cell))) continue;
      if (
        cells.some((cell) => /model/i.test(cell)) &&
        cells.some((cell) => /replacement|description|current state|status/i.test(cell))
      ) {
        header = cells.map((cell) => cell.toLowerCase());
        continue;
      }
      if (!header) {
        if (
          provider === "kimi" &&
          inKimiDeprecatedSection &&
          cells.length >= 2
        ) {
          add(cells[0], "deprecated");
        }
        continue;
      }

      const modelIndex = header.findIndex((cell) => /model/.test(cell));
      const dateIndex = header.findIndex((cell) =>
        /shutdown date|retirement date|retires|tentative retirement date/.test(cell)
      );
      const replacementIndex = header.findIndex((cell) => /replacement/.test(cell));
      const statusIndex = header.findIndex((cell) =>
        /^(?:status|current state)$/.test(cell)
      );
      if (modelIndex < 0 || !cells[modelIndex]) continue;

      const date = dateIndex >= 0 ? cells[dateIndex] : "";
      const parsedDate = Date.parse(date);
      const retiresAt = Number.isFinite(parsedDate)
        ? new Date(parsedDate).toISOString()
        : null;
      const explicitStatus =
        statusIndex >= 0 ? cells[statusIndex].toLowerCase() : "";
      const status: ModelLifecycleStatus =
        /\bretired|shutdown\b/.test(explicitStatus)
          ? "retired"
          : /\bdeprecated\b/.test(explicitStatus) ||
              (provider === "kimi" && inKimiDeprecatedSection)
            ? "deprecated"
            : /\bactive\b/.test(explicitStatus)
              ? "active"
              : lifecycleStatusFromDate(
                  Number.isFinite(parsedDate) ? date : null
                );
      if (status === "active") continue;
      add(
        cells[modelIndex],
        status,
        replacementIndex >= 0 ? cells[replacementIndex] : undefined,
        retiresAt
      );
    }
  }

  if (provider === "google") {
    let header: string[] | null = null;
    let deprecatedSection = false;
    for (const line of normalized.split(/\r?\n/)) {
      if (/^#{1,6}\s+/.test(line)) {
        deprecatedSection = /^#{1,6}\s+deprecated models\b/i.test(line);
      }
      if (!line.includes("|")) continue;
      const cells = line
        .trim()
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((cell) => cell.trim().replace(/^\*\s*/, ""));
      if (cells.every((cell) => /^:?-{2,}:?$/.test(cell))) continue;
      if (
        cells.some((cell) => /model/i.test(cell)) &&
        cells.some((cell) => /shutdown date|replacement/i.test(cell))
      ) {
        header = cells.map((cell) => cell.toLowerCase());
        continue;
      }
      if (!header) continue;

      const modelIndex = header.findIndex((cell) => /model/.test(cell));
      const shutdownIndex = header.findIndex((cell) => /shutdown date/.test(cell));
      const replacementIndex = header.findIndex((cell) => /replacement/.test(cell));
      const modelCell = modelIndex >= 0 ? cells[modelIndex] : "";
      if (!modelCell) continue;
      const id = extractModelIds(modelCell)[0];
      if (!id || records.has(id)) continue;

      const shutdownText =
        shutdownIndex >= 0 ? cells[shutdownIndex] || "" : "";
      const shutdownTime = Date.parse(shutdownText);
      const surroundingText = normalized.slice(
        Math.max(0, normalized.indexOf(id) - 400),
        normalized.indexOf(id) + 1000
      );
      const autoRoutes = /automatically route/i.test(surroundingText);
      let status: ModelLifecycleStatus = "active";
      if (autoRoutes) {
        status = "deprecated";
      } else if (Number.isFinite(shutdownTime)) {
        status = lifecycleStatusFromDate(shutdownText);
      } else if (deprecatedSection) {
        status = "retired";
      }
      if (status === "active") continue;
      add(
        modelCell,
        status,
        replacementIndex >= 0 ? cells[replacementIndex] : undefined,
        Number.isFinite(shutdownTime)
          ? new Date(shutdownTime).toISOString()
          : null
      );
    }
  }

  return records;
}

async function getOfficialLifecycleRecords(
  provider: AIProvider
): Promise<Map<string, LifecycleRecord>> {
  const source = PROVIDER_LIFECYCLE_DOCUMENTS[provider];
  if (!source) return new Map();
  if (!globalThis.__ai_provider_lifecycle_cache) {
    globalThis.__ai_provider_lifecycle_cache = new Map();
  }

  const cached = globalThis.__ai_provider_lifecycle_cache.get(provider);
  if (cached && cached.expiresAt > Date.now()) return cached.records;

  const response = await fetch(source, {
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
    headers: { Accept: "text/markdown, text/plain, text/html" },
  });
  if (!response.ok) {
    throw new CatalogFetchError(
      `Official lifecycle documentation returned HTTP ${response.status}.`,
      response.status
    );
  }
  const records = parseLifecycleDocument(provider, source, await response.text());
  globalThis.__ai_provider_lifecycle_cache.set(provider, {
    expiresAt: Date.now() + LIFECYCLE_DOCUMENT_CACHE_TTL_MS,
    records,
  });
  return records;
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
    throw new CatalogFetchError(`Provider catalog returned HTTP ${response.status}.`, response.status);
  }
  return response.json();
}

async function fetchOpenRouterDirectory(): Promise<OpenRouterEntry[]> {
  const cached = globalThis.__openrouter_model_directory;
  if (cached && cached.expiresAt > Date.now()) return cached.entries;

  const json = await fetchJSON("https://openrouter.ai/api/v1/models");
  if (!isRecord(json) || !Array.isArray(json.data)) {
    throw new Error("OpenRouter returned an invalid model catalog.");
  }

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
  capabilities: string[] = ["text", "streaming"],
  lifecycle: Partial<LifecycleRecord> = {},
  availability: AIModelOption["availability"] = "active"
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
    availability,
    tier,
    lifecycleStatus: lifecycle.status || "active",
    lifecycleSource: lifecycle.source,
    lifecycleCheckedAt: new Date().toISOString(),
    replacementModelId: lifecycle.replacementModelId,
    retiresAt: lifecycle.retiresAt,
  };
}

async function getGoogleModels(apiKey: string): Promise<AIModelOption[]> {
  const entries: Record<string, unknown>[] = [];
  let pageToken = "";
  for (let page = 0; page < 10; page += 1) {
    const query = new URLSearchParams({ pageSize: "1000" });
    if (pageToken) query.set("pageToken", pageToken);
    const json = await fetchJSON(
      `https://generativelanguage.googleapis.com/v1beta/models?${query}`,
      { "x-goog-api-key": apiKey }
    );
    if (!isRecord(json) || !Array.isArray(json.models)) {
      throw new Error("Google returned an invalid model catalog.");
    }
    entries.push(
      ...arrayFrom(json.models).filter(
        (entry): entry is Record<string, unknown> => isRecord(entry)
      )
    );
    pageToken = asString(json.nextPageToken);
    if (!pageToken) break;
  }

  return entries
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
        capabilities,
        {
          status: "active",
          source: "https://generativelanguage.googleapis.com/v1beta/models",
        }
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
  if (!isRecord(json) || !Array.isArray(json.data)) {
    throw new Error("OpenAI returned an invalid model catalog.");
  }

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
      const shutdownDate = asString(entry.shutdown_date);
      const hasShutdownDate = Number.isFinite(Date.parse(shutdownDate));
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
        capabilities,
        {
          status: hasShutdownDate
            ? lifecycleStatusFromDate(shutdownDate)
            : "active",
          source: "https://api.openai.com/v1/models",
          retiresAt: hasShutdownDate
            ? new Date(shutdownDate).toISOString()
            : null,
        },
        hasShutdownDate && Date.parse(shutdownDate) < Date.now()
          ? "unknown"
          : "active"
      );
    })
    .filter((entry): entry is AIModelOption => entry !== null);
}

async function getAnthropicModels(apiKey: string): Promise<AIModelOption[]> {
  const entries: Record<string, unknown>[] = [];
  let afterId = "";
  for (let page = 0; page < 10; page += 1) {
    const query = new URLSearchParams({
      limit: "1000",
      lifecycle: "active,deprecated,retired",
    });
    if (afterId) query.set("after_id", afterId);
    const json = await fetchJSON(
      `https://api.anthropic.com/v1/models?${query}`,
      {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      }
    );
    if (!isRecord(json) || !Array.isArray(json.data)) {
      throw new Error("Anthropic returned an invalid model catalog.");
    }
    entries.push(
      ...arrayFrom(json.data).filter(
        (entry): entry is Record<string, unknown> => isRecord(entry)
      )
    );
    afterId = asString(json.last_id);
    if (json.has_more !== true || !afterId) break;
  }

  return entries.map((entry) => {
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
        capabilities,
        {
          status:
            entry.lifecycle === "deprecated" || entry.lifecycle === "retired"
              ? entry.lifecycle
              : "active",
          source: "https://platform.claude.com/docs/en/api/models/list",
          retiresAt:
            typeof entry.retires_at === "string" ? entry.retires_at : null,
        },
        entry.lifecycle === "retired" ? "unknown" : "active"
      );
    })
    .filter((entry): entry is AIModelOption => entry !== null);
}

async function getGroqModels(apiKey: string): Promise<AIModelOption[]> {
  const json = await fetchJSON("https://api.groq.com/openai/v1/models", {
    Authorization: `Bearer ${apiKey}`,
  });
  if (!isRecord(json) || !Array.isArray(json.data)) {
    throw new Error("Groq returned an invalid model catalog.");
  }

  return arrayFrom(json.data)
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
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
        capabilities,
        {
          status: entry.active === false ? "unknown" : "active",
          source: "https://api.groq.com/openai/v1/models",
        },
        entry.active === false ? "unknown" : "active"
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
        entry.architecture.output_modalities.includes("text")
    )
    .map((entry) => {
      const capabilities = ["text", "streaming"];
      if (entry.architecture.input_modalities.includes("image")) {
        capabilities.push("vision");
      }
      const hasExpiration = Boolean(entry.expiration_date);
      const expirationTime = entry.expiration_date
        ? Date.parse(entry.expiration_date)
        : Number.NaN;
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
        capabilities,
        {
          status: hasExpiration
            ? lifecycleStatusFromDate(entry.expiration_date || "")
            : "active",
          source: "https://openrouter.ai/api/v1/models",
          retiresAt: entry.expiration_date || null,
        },
        Number.isFinite(expirationTime) && expirationTime < Date.now()
          ? "unknown"
          : "active"
      );
    })
    .filter((entry): entry is AIModelOption => entry !== null)
    .sort((a, b) => {
      const aRetired = a.lifecycleStatus === "retired" ? 1 : 0;
      const bRetired = b.lifecycleStatus === "retired" ? 1 : 0;
      if (aRetired !== bRetired) return aRetired - bRetired;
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
  if (!isRecord(json) || !Array.isArray(json.data)) {
    throw new Error("Kimi returned an invalid model catalog.");
  }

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
        capabilities,
        {
          status: "active",
          source: `${baseUrl}/models`,
        }
      );
    })
    .filter((entry): entry is AIModelOption => entry !== null);
}

async function getProviderModels(
  provider: AIProvider,
  apiKey: string
): Promise<AIModelOption[]> {
  let models: AIModelOption[];
  if (provider === "google") {
    models = await getGoogleModels(apiKey);
  } else if (provider === "openai") {
    let directory: OpenRouterEntry[] = [];
    try {
      directory = await fetchOpenRouterDirectory();
    } catch (error) {
      console.warn("OpenRouter metadata unavailable for OpenAI model details.", {
        error: error instanceof Error ? error.message : String(error),
      });
      directory = globalThis.__openrouter_model_directory?.entries || [];
    }
    models = await getOpenAIModels(apiKey, directory);
  } else if (provider === "anthropic") {
    models = await getAnthropicModels(apiKey);
  } else if (provider === "groq") {
    models = await getGroqModels(apiKey);
  } else if (provider === "kimi") {
    models = await getKimiModels(apiKey);
  } else {
    models = await getOpenRouterModels();
  }

  const lifecycleSource = PROVIDER_LIFECYCLE_DOCUMENTS[provider];
  if (!lifecycleSource) return models;
  try {
    const records = await getOfficialLifecycleRecords(provider);
    return models.map((model) => {
      const record = records.get(model.id);
      if (!record) return model;
      return {
        ...model,
        lifecycleStatus: record.status,
        lifecycleSource: record.source,
        lifecycleCheckedAt: new Date().toISOString(),
        replacementModelId: record.replacementModelId,
        retiresAt: record.retiresAt || model.retiresAt,
        availability:
          record.status === "retired" ? "unknown" : model.availability,
      };
    });
  } catch (error) {
    console.warn("Failed to refresh official model lifecycle data.", {
      provider,
      source: lifecycleSource,
      error: error instanceof Error ? error.message : String(error),
    });
    return models;
  }
}

function catalogErrorDetails(error: unknown): ProviderCatalogError {
  const status =
    error instanceof CatalogFetchError
      ? error.status
      : typeof error === "object" && error !== null && "status" in error &&
          typeof (error as { status?: unknown }).status === "number"
        ? (error as { status: number }).status
        : null;
  const category: ProviderCatalogError["category"] =
    status === 401
      ? "authentication"
      : status === 403
        ? "permission"
        : status === 404
          ? "endpoint"
          : status === 408 ||
              status === 429 ||
              (status !== null && status >= 500) ||
              (error instanceof Error &&
                /timeout|timed out|network|fetch/i.test(error.message))
            ? "temporary"
            : "unknown";
  const message =
    category === "authentication"
      ? "Provider menolak API key. Model tidak dapat divalidasi."
      : category === "permission"
        ? "API key tidak memiliki izin untuk membaca model."
        : category === "endpoint"
          ? "Endpoint katalog model mengembalikan 404; status model tidak disimpulkan."
          : category === "temporary"
            ? "Katalog provider sementara tidak dapat dijangkau."
            : "Katalog model tidak dapat divalidasi.";
  return { message, status, category };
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
    error?: ProviderCatalogError;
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
      } catch (error) {
        const details = catalogErrorDetails(error);
        const stale = globalThis.__ai_provider_stale_cache?.get(keyDigest) || [];
        console.error("AI provider model catalog check failed.", {
          provider,
          category: details.category,
          status: details.status,
          error: error instanceof Error ? error.message : String(error),
        });
        return {
          provider,
          models: stale.map((model) => ({
            ...model,
            availability:
              details.category === "temporary"
                ? "temporarily-unavailable"
                : "unknown",
            lifecycleCheckedAt: model.lifecycleCheckedAt,
          })),
          error: details,
        };
      }
    })
  );

  const models = outcomes.flatMap((outcome) => outcome.models);
  const errors: ModelListResult["errors"] = {};
  const diagnostics: ModelListResult["diagnostics"] = {};
  for (const outcome of outcomes) {
    if (outcome.error) {
      errors[outcome.provider] = outcome.error.message;
      diagnostics[outcome.provider] = outcome.error;
    }
  }
  return {
    models: models.sort(
      (a, b) =>
        AI_MODEL_PROVIDERS.indexOf(a.provider) -
          AI_MODEL_PROVIDERS.indexOf(b.provider) ||
        a.displayName.localeCompare(b.displayName)
    ),
    errors,
    diagnostics,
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
  if (!models.some(isSelectableModel)) {
    throw new Error("Koneksi berhasil, tetapi tidak ada model chat yang aktif.");
  }
  return models.filter(isSelectableModel).length;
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

export function isAIModelSelectable(model: AIModelOption): boolean {
  return isSelectableModel(model);
}

export async function findOfficialModelLifecycle(
  modelId: string,
  settings: StoredAISettings
): Promise<(LifecycleRecord & { provider: AIProvider }) | null> {
  for (const provider of AI_MODEL_PROVIDERS) {
    if (!getProviderKey(settings, provider)) continue;
    try {
      const record = (await getOfficialLifecycleRecords(provider)).get(modelId);
      if (record) return { ...record, provider };
    } catch (error) {
      console.warn("Could not verify a requested model against lifecycle docs.", {
        provider,
        modelId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return null;
}

export function getDefaultModelOption(
  models: AIModelOption[],
  configuredModelId?: string | null
): AIModelOption | null {
  if (configuredModelId) {
    const configuredModel = models.find(
      (model) => model.id === configuredModelId && isSelectableModel(model)
    );
    if (configuredModel) return configuredModel;
  }

  const environmentModelId = process.env.AI_MODEL;
  if (environmentModelId) {
    const environmentModel = models.find(
      (model) => model.id === environmentModelId && isSelectableModel(model)
    );
    if (environmentModel) return environmentModel;
  }

  return (
    models.find(
      (model) =>
        isSelectableModel(model) &&
        model.provider === "google" &&
        /gemini.*flash/i.test(`${model.id} ${model.displayName}`)
    ) ||
    models.find(
      (model) => model.provider === "google" && isSelectableModel(model)
    ) ||
    models.find(isSelectableModel) ||
    null
  );
}
