import type { AIModelOption, AIResponseMode } from "@/types";
import {
  AI_RESPONSE_MODES,
  DEFAULT_AI_RESPONSE_MODE,
} from "@/types";

export const AI_RESPONSE_MODE_STORAGE_KEY = "arun_ai_response_mode";

const RESPONSE_MODE_MAX_TOKENS: Record<AIResponseMode, number> = {
  fast: 1024,
  balanced: 4096,
  deep: 8192,
};

export function isAIResponseMode(value: unknown): value is AIResponseMode {
  return (
    typeof value === "string" &&
    AI_RESPONSE_MODES.includes(value as AIResponseMode)
  );
}

export function normalizeAIResponseMode(value: unknown): AIResponseMode {
  return isAIResponseMode(value) ? value : DEFAULT_AI_RESPONSE_MODE;
}

export function getResponseModeMaxTokens(
  model: AIModelOption,
  mode: AIResponseMode
): number {
  return Math.max(1, Math.min(model.outputLimit, RESPONSE_MODE_MAX_TOKENS[mode]));
}

export function getResponseModeInstruction(mode: AIResponseMode): string {
  switch (mode) {
    case "fast":
      return "Response mode: prioritize a fast, direct answer and keep it concise. Avoid unnecessary detail.";
    case "deep":
      return "Response mode: analyze complex questions, code, and tradeoffs carefully. Give a thorough, well-supported answer with useful steps; do not reveal hidden internal reasoning.";
    case "balanced":
      return "Response mode: balance response speed and completeness. Explain the key points without unnecessary elaboration.";
  }
}
