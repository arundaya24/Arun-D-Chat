import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { embed } from "ai";
import { AIModelOption, AIProvider } from "@/types";

export function createChatModel(model: AIModelOption, apiKey: string) {
  if (model.provider === "google") {
    return createGoogleGenerativeAI({ apiKey })(model.id);
  }
  if (model.provider === "anthropic") {
    return createAnthropic({ apiKey })(model.id);
  }
  if (model.provider === "groq") {
    return createOpenAI({
      apiKey,
      baseURL: "https://api.groq.com/openai/v1",
    })(model.id);
  }
  if (model.provider === "openrouter") {
    return createOpenAI({
      apiKey,
      baseURL: "https://openrouter.ai/api/v1",
      headers: {
        "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
        "X-Title": "Arun-D'Chat",
      },
    })(model.id);
  }
  return createOpenAI({ apiKey })(model.id);
}

export function getEnvironmentEmbeddingProvider(): AIProvider | null {
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY) return "google";
  if (process.env.OPENAI_API_KEY) return "openai";
  return null;
}

export function isAIConfigured(): boolean {
  return getEnvironmentEmbeddingProvider() !== null;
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

export function getEmbeddingModel() {
  const provider = getEnvironmentEmbeddingProvider();

  if (provider === "openai") {
    const openai = createOpenAI({
      apiKey: process.env.OPENAI_API_KEY || "",
    });
    const modelName = process.env.EMBEDDING_MODEL || "text-embedding-3-small";
    return openai.textEmbeddingModel(modelName);
  }

  const google = createGoogleGenerativeAI({
    apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY || "",
  });
  const modelName = process.env.EMBEDDING_MODEL || "gemini-embedding-001";
  const outputDimensionality = process.env.EMBEDDING_DIMENSIONS
    ? parseInt(process.env.EMBEDDING_DIMENSIONS, 10)
    : 768;
  return google.textEmbeddingModel(modelName, {
    outputDimensionality,
  });
}

export async function generateEmbedding(text: string): Promise<number[]> {
  if (!getEnvironmentEmbeddingProvider()) {
    throw new Error(
      "Embedding memori memerlukan GOOGLE_GENERATIVE_AI_API_KEY atau OPENAI_API_KEY di environment."
    );
  }
  const { embedding } = await embed({
    model: getEmbeddingModel(),
    value: text.replace(/\n/g, " ").trim(),
  });
  return embedding;
}
