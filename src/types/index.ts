export type MessageRole = "user" | "assistant" | "system";

export interface ChatMessage {
  id: string;
  conversation_id: string;
  chat_id?: string;
  role: MessageRole;
  content: string;
  created_at: string;
}

export interface ChatSession {
  id: string;
  title: string;
  user_id: string;
  created_at: string;
  updated_at: string;
}

export interface ChatSearchResult {
  chat: ChatSession;
  snippet: string | null;
}

export type Conversation = ChatSession;

export interface MemoryItem {
  id: string;
  user_id: string;
  content: string;
  category: "preference" | "fact" | "profile" | "goal" | "work" | "general";
  similarity?: number;
  created_at: string;
}

export type AIProvider =
  | "google"
  | "openai"
  | "anthropic"
  | "groq"
  | "openrouter";

export type AIResponseMode = "fast" | "balanced" | "deep";
export const AI_RESPONSE_MODES: readonly AIResponseMode[] = [
  "fast",
  "balanced",
  "deep",
];
export const DEFAULT_AI_RESPONSE_MODE: AIResponseMode = "balanced";

export type ModelTier = "free" | "paid";
export type ModelLifecycleStatus =
  | "active"
  | "deprecated"
  | "retired"
  | "unknown";
export type ModelAvailability =
  | "active"
  | "temporarily-unavailable"
  | "unknown";

export interface AIModelOption {
  id: string;
  displayName: string;
  provider: AIProvider;
  contextLimit: number;
  outputLimit: number;
  capabilities: string[];
  availability: ModelAvailability;
  tier: ModelTier;
  lifecycleStatus?: ModelLifecycleStatus;
  lifecycleSource?: string;
  lifecycleCheckedAt?: string;
  replacementModelId?: string;
  retiresAt?: string | null;
}

export interface AIProviderStatus {
  provider: AIProvider;
  configured: boolean;
  modelCount: number;
}

export interface ContextUsage {
  usedTokens: number;
  contextLimit: number;
  modelId: string;
}

export interface ChatModelPreference {
  modelId: string | null;
  usedTokens: number | null;
  contextLimit: number | null;
  usageModelId: string | null;
}

export type AccentColor = "red" | "yellow" | "green" | "blue" | "gray";

export interface SystemPromptOptions {
  memories?: MemoryItem[];
}

export interface ClientSystemContext {
  timeZone: string;
  formattedDateTime: string;
  dayOfWeek: string;
  isoDate: string;
  deviceOS?: string;
  browser?: string;
}

export type AuthMode = "user" | "guest";

export interface PublicAuthUser {
  id: string;
  email: string;
  displayName: string;
  googleEmail: string | null;
  googleLinked: boolean;
  googleAvatarUrl: string | null;
  emailVerified: boolean;
  createdAt: string;
}

export interface AuthSessionResponse {
  authenticated: boolean;
  mode: AuthMode | null;
  user: PublicAuthUser | null;
  guest: {
    guestId: string;
    displayName: string;
  } | null;
  googleOAuthEnabled: boolean;
  emailDeliveryConfigured: boolean;
}
