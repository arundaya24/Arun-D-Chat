import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { embed } from "ai";
import type { AIModelOption, AIResponseMode } from "@/types";
import { getProviderKey, loadAISettings } from "@/lib/ai/settings";

type ReasoningEffort = "low" | "medium" | "high";
const OPENAI_REASONING_EFFORT_BY_MODE: Record<
  AIResponseMode,
  ReasoningEffort
> = {
  fast: "low",
  balanced: "medium",
  deep: "high",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getOpenAIReasoningEffort(
  model: AIModelOption,
  responseMode?: AIResponseMode
): ReasoningEffort | null {
  if (
    model.provider !== "openai" ||
    !responseMode ||
    !/^(?:o[1-9](?:-|$)|gpt-[5-9](?:[.-]|$))/i.test(model.id)
  ) {
    return null;
  }

  return OPENAI_REASONING_EFFORT_BY_MODE[responseMode];
}

function createOpenAIReasoningFetch(
  effort: ReasoningEffort
): typeof fetch {
  return async (input, init) => {
    const requestUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (!requestUrl.includes("/chat/completions")) {
      return fetch(input, init);
    }
    if (typeof init?.body !== "string") {
      console.warn(
        "OpenAI reasoning effort skipped because the request body is not serialized JSON."
      );
      return fetch(input, init);
    }

    const parsedBody: unknown = JSON.parse(init.body);
    if (!isRecord(parsedBody)) {
      throw new Error("OpenAI chat request body must be a JSON object.");
    }
    const requestBody: Record<string, unknown> = {
      ...parsedBody,
      reasoning_effort: effort,
    };
    if (typeof requestBody.max_tokens === "number") {
      requestBody.max_completion_tokens = requestBody.max_tokens;
      delete requestBody.max_tokens;
    }

    return fetch(input, {
      ...init,
      body: JSON.stringify(requestBody),
    });
  };
}

export function createChatModel(
  model: AIModelOption,
  apiKey: string,
  responseMode?: AIResponseMode
) {
  switch (model.provider) {
    case "google":
      return createGoogleGenerativeAI({ apiKey })(model.id);
    case "anthropic":
      return createAnthropic({ apiKey })(model.id);
    case "groq":
      return createOpenAI({
        apiKey,
        baseURL: "https://api.groq.com/openai/v1",
      })(model.id);
    case "openrouter":
      return createOpenAI({
        apiKey,
        baseURL: "https://openrouter.ai/api/v1",
        headers: {
          "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
          "X-Title": "Arun-D'Chat",
        },
      })(model.id);
    case "openai": {
      const reasoningEffort = getOpenAIReasoningEffort(model, responseMode);
      return createOpenAI({
        apiKey,
        ...(reasoningEffort
          ? { fetch: createOpenAIReasoningFetch(reasoningEffort) }
          : {}),
      })(model.id);
    }
    default: {
      const unsupportedProvider: never = model.provider;
      throw new Error(`Unsupported AI provider: ${unsupportedProvider}`);
    }
  }
}

export function getEnvironmentEmbeddingProvider():
  | "google"
  | "openai"
  | null {
  const preferred = (process.env.AI_PROVIDER || "google").toLowerCase();
  if (preferred === "openai" && process.env.OPENAI_API_KEY) return "openai";
  if (preferred === "google" && process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return "google";
  }
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY) return "google";
  if (process.env.OPENAI_API_KEY) return "openai";
  return null;
}

async function getEmbeddingProviderConfig(): Promise<{
  provider: "google" | "openai";
  apiKey: string;
} | null> {
  const environmentProvider = getEnvironmentEmbeddingProvider();
  if (environmentProvider) {
    const apiKey =
      environmentProvider === "google"
        ? process.env.GOOGLE_GENERATIVE_AI_API_KEY
        : process.env.OPENAI_API_KEY;
    if (apiKey) return { provider: environmentProvider, apiKey };
  }

  const settings = await loadAISettings();
  for (const provider of ["google", "openai"] as const) {
    const apiKey = getProviderKey(settings, provider);
    if (apiKey) return { provider, apiKey };
  }
  return null;
}

export function isAIConfigured(): boolean {
  return getEnvironmentEmbeddingProvider() !== null;
}

export async function isEmbeddingConfigured(): Promise<boolean> {
  return Boolean(await getEmbeddingProviderConfig());
}

export function getFastModel() {
  const provider = getEnvironmentEmbeddingProvider();
  if (provider === "openai") {
    const openai = createOpenAI({
      apiKey: process.env.OPENAI_API_KEY || "",
    });
    return openai(process.env.AI_FAST_MODEL || "gpt-4o-mini");
  }

  const google = createGoogleGenerativeAI({
    apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY || "",
  });
  return google(process.env.AI_FAST_MODEL || "gemini-2.5-flash");
}

function getEmbeddingModel(provider: "google" | "openai", apiKey: string) {
  if (provider === "openai") {
    const openai = createOpenAI({ apiKey });
    const modelName = process.env.EMBEDDING_MODEL || "text-embedding-3-small";
    const dimensions = process.env.EMBEDDING_DIMENSIONS
      ? parseInt(process.env.EMBEDDING_DIMENSIONS, 10)
      : 768;
    return openai.textEmbeddingModel(modelName, { dimensions });
  }

  const google = createGoogleGenerativeAI({ apiKey });
  const modelName = process.env.EMBEDDING_MODEL || "gemini-embedding-001";
  const outputDimensionality = process.env.EMBEDDING_DIMENSIONS
    ? parseInt(process.env.EMBEDDING_DIMENSIONS, 10)
    : 768;
  return google.textEmbeddingModel(modelName, {
    outputDimensionality,
  });
}

export async function generateEmbedding(text: string): Promise<number[]> {
  const providerConfig = await getEmbeddingProviderConfig();
  if (!providerConfig) {
    throw new Error(
      "Embedding memori memerlukan provider Google atau OpenAI yang dikonfigurasi."
    );
  }
  const { embedding } = await embed({
    model: getEmbeddingModel(providerConfig.provider, providerConfig.apiKey),
    value: text.replace(/\n/g, " ").trim(),
  });
  return embedding;
}
