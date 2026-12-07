"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import dynamic from "next/dynamic";
import { useChat } from "ai/react";
import { Message } from "ai";
import { Sidebar } from "@/components/Sidebar";
import { ChatArea } from "@/components/ChatArea";
import { ChatInput } from "@/components/ChatInput";
import { AISettingsModal } from "@/components/AISettingsModal";
import { AccountSettingsModal } from "@/components/AccountSettingsModal";
import { AuthScreen, InitialOtpChallenge } from "@/components/AuthScreen";
import { ChatSearchModal } from "@/components/ChatSearchModal";
import { MemoryManagerModal } from "@/components/MemoryManagerModal";
import { DisplayNameModal } from "@/components/DisplayNameModal";
import { LanguageProvider, useLanguage } from "@/components/LanguageProvider";
import { ThemeToggle } from "@/components/ThemeToggle";
import type {
  AccentColor,
  AIModelOption,
  AIProviderStatus,
  AIResponseMode,
  AuthMode,
  AuthSessionResponse,
  ChatModelPreference,
  ChatSession,
  ContextUsage,
  PublicAuthUser,
} from "@/types";
import { DEFAULT_AI_RESPONSE_MODE } from "@/types";
import { getClientSystemContext } from "@/lib/client-context";
import { generateFastTitle } from "@/lib/utils";
import { MAX_PERSONALITY_INSTRUCTIONS_LENGTH } from "@/lib/ai/personality";
import {
  AI_RESPONSE_MODE_STORAGE_KEY,
  isAIResponseMode,
} from "@/lib/ai/response-mode";
import { shouldSearchWeb } from "@/lib/web/search-common";
import {
  ChatImageAttachment,
  MAX_IMAGE_FILE_BYTES,
  MAX_IMAGES_PER_MESSAGE,
  normalizeImageMimeType,
  parseValidatedImageAttachment,
  stripAllMessageAttachments,
} from "@/lib/chat/attachments";
import {
  appendDocumentAttachments,
  ChatDocumentAttachment,
  MAX_DOCUMENT_FILE_BYTES,
  MAX_DOCUMENTS_PER_MESSAGE,
  normalizeDocumentFormat,
} from "@/lib/chat/documents";
import {
  Brain,
  ChevronRight,
  KeyRound,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserRound,
} from "lucide-react";

const ArtisanalCanvas = dynamic(
  () => import("@/components/ArtisanalCanvas").then((mod) => mod.ArtisanalCanvas),
  { ssr: false }
);
const PERSONALITY_STORAGE_KEY = "arun_ai_personality";
const CHAT_REQUEST_IDLE_TIMEOUT_MS = 45_000;

const fetchChatWithIdleTimeout: typeof fetch = async (input, init) => {
  const controller = new AbortController();
  const sourceSignal = init?.signal;
  let timeout: ReturnType<typeof setTimeout> | undefined;

  const cleanup = () => {
    if (timeout) clearTimeout(timeout);
    sourceSignal?.removeEventListener("abort", abortFromSource);
  };
  const abortFromSource = () => controller.abort(sourceSignal?.reason);
  const resetTimeout = () => {
    if (timeout) clearTimeout(timeout);
    timeout = setTimeout(() => {
      const error = new Error("AI response timed out.");
      error.name = "TimeoutError";
      controller.abort(error);
    }, CHAT_REQUEST_IDLE_TIMEOUT_MS);
  };

  if (sourceSignal?.aborted) {
    abortFromSource();
  } else {
    sourceSignal?.addEventListener("abort", abortFromSource, { once: true });
  }
  resetTimeout();

  try {
    const response = await fetch(input, {
      ...init,
      signal: controller.signal,
    });
    resetTimeout();
    if (!response.body) {
      cleanup();
      return response;
    }

    const reader = response.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      async pull(streamController) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            cleanup();
            streamController.close();
            return;
          }
          resetTimeout();
          streamController.enqueue(value);
        } catch (error) {
          cleanup();
          if (streamController.desiredSize !== null) {
            streamController.error(error);
          }
        }
      },
      cancel(reason) {
        cleanup();
        controller.abort(reason);
        return reader.cancel(reason);
      },
    });

    return new Response(body, {
      headers: response.headers,
      status: response.status,
      statusText: response.statusText,
    });
  } catch (error) {
    cleanup();
    throw error;
  }
};

export default function ChatPage() {
  return (
    <LanguageProvider>
      <ChatWorkspace />
    </LanguageProvider>
  );
}

function ChatWorkspace() {
  const { language, setLanguage, t } = useLanguage();
  const [personalityInstructions, setPersonalityInstructions] = useState("");
  const [personalityDraft, setPersonalityDraft] = useState("");
  const [personalitySaveStatus, setPersonalitySaveStatus] = useState<
    "saved" | "error" | "too-long" | null
  >(null);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [accentColor, setAccentColor] = useState<AccentColor>("green");
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<AuthMode | null>(null);
  const [authUser, setAuthUser] = useState<PublicAuthUser | null>(null);
  const [guestInfo, setGuestInfo] = useState<{
    guestId: string;
    displayName: string;
  } | null>(null);
  const [googleOAuthEnabled, setGoogleOAuthEnabled] = useState(false);
  const [emailDeliveryConfigured, setEmailDeliveryConfigured] = useState(true);
  const [authInitialError, setAuthInitialError] = useState<string | null>(null);
  const [authInitialChallenge, setAuthInitialChallenge] =
    useState<InitialOtpChallenge | null>(null);
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [chats, setChats] = useState<ChatSession[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [isMessagesLoading, setIsMessagesLoading] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(272);
  const appShellRef = useRef<HTMLDivElement>(null);
  const sidebarWidthRef = useRef(sidebarWidth);
  const isResizingRef = useRef(false);
  const sidebarResizeStartRef = useRef<{
    x: number;
    width: number;
    wasOpen: boolean;
    pointerId: number;
    shellLeft: number;
    reveal: number;
  } | null>(null);
  const [isClearingHistory, setIsClearingHistory] = useState(false);
  const [isMemoryModalOpen, setIsMemoryModalOpen] = useState(false);
  const [isChatSearchOpen, setIsChatSearchOpen] = useState(false);
  const [isDisplayNameModalOpen, setIsDisplayNameModalOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isAISettingsOpen, setIsAISettingsOpen] = useState(false);
  const [memoryCount, setMemoryCount] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showScrollToLatest, setShowScrollToLatest] = useState(false);
  const [models, setModels] = useState<AIModelOption[]>([]);
  const [providerStatuses, setProviderStatuses] = useState<AIProviderStatus[]>([]);
  const [defaultModelId, setDefaultModelId] = useState<string | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);
  const [responseMode, setResponseMode] = useState<AIResponseMode>(
    DEFAULT_AI_RESPONSE_MODE
  );
  const [contextUsage, setContextUsage] = useState<ContextUsage | null>(null);
  const [modelNotice, setModelNotice] = useState<string | null>(null);
  const [isSearchingWeb, setIsSearchingWeb] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<
    ChatImageAttachment[]
  >([]);
  const [pendingDocuments, setPendingDocuments] = useState<
    ChatDocumentAttachment[]
  >([]);
  const [isProcessingAttachments, setIsProcessingAttachments] = useState(false);
  const [attachmentStatus, setAttachmentStatus] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const isSubmittingRef = useRef(false);
  const isEditingMessageRef = useRef(false);
  const settingsControlRef = useRef<HTMLDivElement>(null);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const activeChatIdRef = useRef<string | null>(null);
  const selectedModelIdRef = useRef<string | null>(null);
  const activeRequestModelIdRef = useRef<string | null>(null);
  const modelCatalogRequestIdRef = useRef(0);
  const loadingChatIdRef = useRef<string | null>(null);
  const selectChatAbortControllerRef = useRef<AbortController | null>(null);
  const messagesCacheRef = useRef<Map<string, Message[]>>(new Map());
  const scrollToLatestRef = useRef<() => void>(() => {});
  const memoryRefreshTimerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    return () => {
      if (memoryRefreshTimerRef.current) {
        clearTimeout(memoryRefreshTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);

  useEffect(() => {
    selectedModelIdRef.current = selectedModelId;
  }, [selectedModelId]);

  const handleSidebarResizeStart = (
    event: React.PointerEvent<HTMLDivElement>
  ) => {
    event.preventDefault();
    const appShell = appShellRef.current;
    appShell?.setPointerCapture(event.pointerId);
    appShell?.classList.add("is-sidebar-resizing");
    appShell?.style.removeProperty("--sidebar-drag-reveal");
    isResizingRef.current = true;
    sidebarResizeStartRef.current = {
      x: event.clientX,
      width: sidebarWidthRef.current,
      wasOpen: isSidebarOpen,
      pointerId: event.pointerId,
      shellLeft: appShell?.getBoundingClientRect().left ?? 0,
      reveal: 0,
    };
  };

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const start = sidebarResizeStartRef.current;
      if (
        !isResizingRef.current ||
        !start ||
        event.pointerId !== start.pointerId
      ) {
        return;
      }
      const delta = event.clientX - start.x;
      const appShell = appShellRef.current;
      if (!start.wasOpen) {
        const reveal = Math.max(0, event.clientX - start.shellLeft);
        start.reveal = reveal;
        if (reveal < start.width) {
          appShell?.style.setProperty("--sidebar-drag-reveal", `${reveal}px`);
          return;
        }
        appShell?.style.removeProperty("--sidebar-drag-reveal");
        setIsSidebarOpen(true);
        const nextWidth = Math.min(480, Math.max(220, reveal));
        sidebarWidthRef.current = nextWidth;
        appShell?.style.setProperty("--sidebar-width", `${nextWidth}px`);
        return;
      }

      const nextWidth = start.width + delta;
      if (nextWidth <= 160) {
        appShell?.classList.remove("is-sidebar-resizing");
        isResizingRef.current = false;
        sidebarResizeStartRef.current = null;
        setIsSidebarOpen(false);
        setSidebarWidth(sidebarWidthRef.current);
        return;
      }
      const boundedWidth = Math.min(480, Math.max(220, nextWidth));
      sidebarWidthRef.current = boundedWidth;
      appShell?.style.setProperty("--sidebar-width", `${boundedWidth}px`);
    };
    const handlePointerEnd = (event: PointerEvent) => {
      const start = sidebarResizeStartRef.current;
      if (!start || event.pointerId !== start.pointerId) return;
      isResizingRef.current = false;
      sidebarResizeStartRef.current = null;
      appShellRef.current?.classList.remove("is-sidebar-resizing");
      appShellRef.current?.style.removeProperty("--sidebar-drag-reveal");
      if (!start.wasOpen && start.reveal >= start.width * 0.35) {
        setIsSidebarOpen(true);
      }
      setSidebarWidth(sidebarWidthRef.current);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
    };
  }, []);

  useEffect(() => {
    if (!isSettingsOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !settingsControlRef.current?.contains(event.target)
      ) {
        setIsSettingsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsSettingsOpen(false);
        settingsButtonRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isSettingsOpen]);

  useEffect(() => {
    const storedTheme = localStorage.getItem("arun_theme") as "dark" | "light" | null;
    const storedAccent = localStorage.getItem("arun_accent");
    const storedDisplayName = localStorage.getItem("arun_display_name")?.trim();
    const storedPersonality =
      localStorage.getItem(PERSONALITY_STORAGE_KEY) || "";
    const storedResponseMode = localStorage.getItem(
      AI_RESPONSE_MODE_STORAGE_KEY
    );
    const initialAccent: AccentColor =
      storedAccent === "red" ||
      storedAccent === "yellow" ||
      storedAccent === "blue" ||
      storedAccent === "gray"
        ? storedAccent
        : "green";
    if (storedDisplayName) setDisplayName(storedDisplayName);
    if (isAIResponseMode(storedResponseMode)) {
      setResponseMode(storedResponseMode);
    }
    const initialTheme =
      storedTheme ||
      (window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light");
    setTheme(initialTheme);
    setAccentColor(initialAccent);
    if (storedPersonality.length <= MAX_PERSONALITY_INSTRUCTIONS_LENGTH) {
      setPersonalityInstructions(storedPersonality);
      setPersonalityDraft(storedPersonality);
    } else {
      setPersonalitySaveStatus("too-long");
    }
    document.documentElement.dataset.accent = initialAccent;
    document.documentElement.classList.remove("dark", "light");
    document.documentElement.classList.add(initialTheme);
  }, []);

  const handleResponseModeChange = useCallback((nextMode: AIResponseMode) => {
    setResponseMode(nextMode);
    try {
      localStorage.setItem(AI_RESPONSE_MODE_STORAGE_KEY, nextMode);
    } catch (error) {
      console.error("Gagal menyimpan mode respons AI:", error);
    }
  }, []);

  const handleToggleTheme = () => {
    const nextTheme = theme === "dark" ? "light" : "dark";
    setTheme(nextTheme);
    localStorage.setItem("arun_theme", nextTheme);
    document.documentElement.classList.remove("dark", "light");
    document.documentElement.classList.add(nextTheme);
  };

  const handleAccentChange = (nextAccentColor: AccentColor) => {
    setAccentColor(nextAccentColor);
    document.documentElement.dataset.accent = nextAccentColor;
    try {
      localStorage.setItem("arun_accent", nextAccentColor);
    } catch (error) {
      console.error("Gagal menyimpan warna aksen:", error);
    }
  };

  const handleSavePersonality = () => {
    const nextPersonality = personalityDraft.trim();
    if (nextPersonality.length > MAX_PERSONALITY_INSTRUCTIONS_LENGTH) {
      setPersonalitySaveStatus("too-long");
      return;
    }

    try {
      if (nextPersonality) {
        localStorage.setItem(PERSONALITY_STORAGE_KEY, nextPersonality);
      } else {
        localStorage.removeItem(PERSONALITY_STORAGE_KEY);
      }
      setPersonalityInstructions(nextPersonality);
      setPersonalityDraft(nextPersonality);
      setPersonalitySaveStatus("saved");
    } catch (error) {
      console.error("Gagal menyimpan kepribadian AI:", error);
      setPersonalitySaveStatus("error");
    }
  };

  const handleCloseDisplayNameModal = useCallback(() => {
    setIsDisplayNameModalOpen(false);
  }, []);

  const handleSaveDisplayName = useCallback(
    async (name: string) => {
      try {
        const res = await fetch("/api/auth/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ displayName: name }),
          cache: "no-store",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return false;

        if (data.user) {
          setAuthUser(data.user as PublicAuthUser);
          setDisplayName((data.user as PublicAuthUser).displayName);
          try {
            localStorage.setItem(
              "arun_display_name",
              (data.user as PublicAuthUser).displayName
            );
          } catch {}
        } else if (data.guest) {
          setGuestInfo(data.guest);
          setDisplayName(data.guest.displayName);
        } else {
          setDisplayName(name);
        }
        return true;
      } catch (err) {
        console.error("Gagal menyimpan nama tampilan:", err);
        return false;
      }
    },
    []
  );

  const loadChats = useCallback(async () => {
    if (authMode !== "user") return;
    try {
      const res = await fetch("/api/chats", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (data.chats && Array.isArray(data.chats)) {
        setChats(data.chats);
        try {
          localStorage.setItem("arun_chats_cache", JSON.stringify(data.chats));
        } catch {}
      }
    } catch (err) {
      console.warn("Gagal memuat daftar chat:", err);
    }
  }, [authMode]);

  const loadMemoryCount = useCallback(async () => {
    if (authMode !== "user") {
      setMemoryCount(0);
      return;
    }
    try {
      const res = await fetch("/api/memories", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (data.memories && Array.isArray(data.memories)) {
        setMemoryCount(data.memories.length);
      }
    } catch (err) {
      console.warn("Gagal memuat jumlah memori:", err);
    }
  }, [authMode]);

  const loadAIModels = useCallback(async () => {
    if (!authMode) return;
    const requestId = ++modelCatalogRequestIdRef.current;
    try {
      const response = await fetch("/api/ai/models", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Gagal memuat daftar model AI.");
      }
      if (requestId !== modelCatalogRequestIdRef.current) return;

      const nextModels: AIModelOption[] = Array.isArray(data.models)
        ? data.models
        : [];
      const nextProviderStatuses: AIProviderStatus[] = Array.isArray(
        data.providers
      )
        ? data.providers
        : [];
      const nextDefaultId =
        typeof data.defaultModelId === "string" ? data.defaultModelId : null;
      setModels(nextModels);
      setProviderStatuses(nextProviderStatuses);
      setDefaultModelId(nextDefaultId);
      setSelectedModelId((current) =>
        current && nextModels.some((model) => model.id === current)
          ? current
          : nextDefaultId
      );
      setModelsLoaded(true);
      const catalogError =
        data.errors && typeof data.errors === "object"
          ? Object.values(data.errors).find(
              (value): value is string => typeof value === "string"
            )
          : undefined;
      setModelNotice(catalogError || null);
    } catch (error) {
      if (requestId !== modelCatalogRequestIdRef.current) return;
      setModelsLoaded(true);
      console.warn("Gagal memuat katalog model AI:", error);
      setModelNotice(
        error instanceof Error ? error.message : "Gagal memuat model AI."
      );
    }
  }, [authMode]);

  const loadConversationPreference = useCallback(
    async (chatId: string) => {
      try {
        const response = await fetch(`/api/chats/${chatId}/model`, {
          cache: "no-store",
        });
        const data = (await response.json().catch(() => ({}))) as
          | ChatModelPreference
          | { error?: string };
        if (!response.ok) {
          throw new Error(
            "error" in data && data.error
              ? data.error
              : "Gagal memuat model percakapan."
          );
        }

        const preference = data as ChatModelPreference;
        if (activeChatIdRef.current !== chatId) return;
        const selected = preference.modelId || defaultModelId;
        setSelectedModelId(selected);
        setContextUsage(
          preference.usedTokens !== null &&
            preference.contextLimit !== null &&
            preference.usageModelId
            ? {
                usedTokens: preference.usedTokens,
                contextLimit: preference.contextLimit,
                modelId: preference.usageModelId,
              }
            : null
        );
      } catch (error) {
        console.warn("Gagal memuat preferensi model chat:", error);
        setModelNotice(
          error instanceof Error ? error.message : "Gagal memuat model chat."
        );
      }
    },
    [defaultModelId]
  );

  const {
    messages,
    input,
    handleInputChange,
    handleSubmit,
    isLoading,
    stop,
    reload,
    append,
    setMessages,
    setInput,
  } = useChat({
    api: "/api/chat",
    fetch: fetchChatWithIdleTimeout,
    keepLastMessageOnError: true,
    experimental_throttle: 45,
    body: {
      chatId: activeChatId,
      modelId: selectedModelId,
      personalityInstructions,
      responseMode,
      displayName: displayName || undefined,
    },
    onResponse: (response) => {
      const requestModelId = activeRequestModelIdRef.current;
      if (!requestModelId || requestModelId !== selectedModelIdRef.current) {
        return;
      }
      setIsSearchingWeb(false);
      const modelId = response.headers.get("x-arun-model-id");
      const fallbackFrom = response.headers.get("x-arun-fallback-from");
      if (modelId && modelId !== selectedModelIdRef.current) {
        selectedModelIdRef.current = modelId;
        activeRequestModelIdRef.current = modelId;
        setSelectedModelId(modelId);
      }
      if (fallbackFrom && modelId) {
        const selectedModel = models.find((model) => model.id === modelId);
        setModelNotice(
          `${t("providerFallbackNotice")} ${
            selectedModel?.displayName || modelId
          }.`
        );
      } else {
        setModelNotice(null);
      }
    },
    onFinish: () => {
      if (
        !activeRequestModelIdRef.current ||
        activeRequestModelIdRef.current !== selectedModelIdRef.current
      ) {
        return;
      }
      setIsSearchingWeb(false);
      setErrorMessage(null);
      if (authMode === "user") {
        loadMemoryCount();
        loadChats();
        const completedChatId = activeChatIdRef.current;
        if (completedChatId) {
          void fetch(`/api/chats/${completedChatId}/model`, {
            cache: "no-store",
          })
            .then(async (response) => {
              const data = await response.json();
              if (!response.ok)
                throw new Error(data.error || "Gagal memuat penggunaan konteks.");
              if (
                activeChatIdRef.current === completedChatId &&
                data.usedTokens !== null &&
                data.contextLimit !== null &&
                data.usageModelId
              ) {
                setContextUsage({
                  usedTokens: data.usedTokens,
                  contextLimit: data.contextLimit,
                  modelId: data.usageModelId,
                });
              }
            })
            .catch((error) =>
              console.warn("Gagal memperbarui penggunaan konteks:", error)
            );
        }
        if (memoryRefreshTimerRef.current) {
          clearTimeout(memoryRefreshTimerRef.current);
        }
        memoryRefreshTimerRef.current = setTimeout(() => {
          loadMemoryCount();
        }, 2200);
      }
    },
    onError: (err) => {
      if (
        !activeRequestModelIdRef.current ||
        activeRequestModelIdRef.current !== selectedModelIdRef.current
      ) {
        return;
      }
      setIsSearchingWeb(false);
      console.warn("Kesalahan streaming AI:", err);
      let msg =
        err.name === "TimeoutError"
          ? t("chatRequestTimeout")
          : err.message || t("chatCommunicationError");
      try {
        if (
          typeof err.message === "string" &&
          err.message.trim().startsWith("{")
        ) {
          const parsed = JSON.parse(err.message);
          if (parsed.error) msg = parsed.error;
        }
      } catch {}
      setErrorMessage(msg);
    },
  });

  const handleStop = () => {
    setIsSearchingWeb(false);
    activeRequestModelIdRef.current = null;
    stop();
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const errParam = params.get("authError");
    const challengeParam = params.get("authChallenge");
    const purposeParam = params.get("authPurpose");
    const emailParam = params.get("authEmail");
    const accountNotice = params.get("accountNotice");

    if (errParam) {
      setAuthInitialError(errParam);
    }
    if (
      challengeParam &&
      (purposeParam === "login" ||
        purposeParam === "register" ||
        purposeParam === "google_oauth_signup")
    ) {
      setAuthInitialChallenge({
        challengeId: challengeParam,
        purpose: purposeParam,
        maskedEmail: emailParam || "",
      });
    }
    if (accountNotice === "google-linked") {
      setIsAccountModalOpen(true);
    }
    if (errParam || challengeParam || accountNotice) {
      window.history.replaceState({}, "", window.location.pathname);
    }

    let active = true;
    void (async () => {
      try {
        const res = await fetch("/api/auth/session", { cache: "no-store" });
        const data = (await res.json().catch(() => ({}))) as Partial<AuthSessionResponse>;
        if (!active) return;
        setGoogleOAuthEnabled(Boolean(data.googleOAuthEnabled));
        setEmailDeliveryConfigured(data.emailDeliveryConfigured !== false);

        if (data.authenticated && data.mode === "user" && data.user) {
          setAuthMode("user");
          setAuthUser(data.user);
          setGuestInfo(null);
          setDisplayName(data.user.displayName);
        } else if (data.authenticated && data.mode === "guest" && data.guest) {
          setAuthMode("guest");
          setAuthUser(null);
          setGuestInfo(data.guest);
          setDisplayName(data.guest.displayName);
        } else {
          setAuthMode(null);
          setAuthUser(null);
          setGuestInfo(null);
        }
      } catch {
        if (active) setAuthMode(null);
      } finally {
        if (active) setAuthLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  // Guest mode: strictly wipe ephemeral chats & volatile server API keys when app/tab closes
  useEffect(() => {
    if (authMode !== "guest") return;
    const handleGuestClose = () => {
      messagesCacheRef.current.clear();
      try {
        sessionStorage.clear();
      } catch {}
      if (typeof navigator !== "undefined" && navigator.sendBeacon) {
        navigator.sendBeacon("/api/auth/guest/cleanup");
      }
    };
    window.addEventListener("pagehide", handleGuestClose);
    window.addEventListener("beforeunload", handleGuestClose);
    return () => {
      window.removeEventListener("pagehide", handleGuestClose);
      window.removeEventListener("beforeunload", handleGuestClose);
    };
  }, [authMode]);

  useEffect(() => {
    if (!authMode) return;
    void loadAIModels();
    const refreshInterval = window.setInterval(() => {
      void loadAIModels();
    }, 5 * 60 * 1000);
    return () => window.clearInterval(refreshInterval);
  }, [authMode, loadAIModels]);

  useEffect(() => {
    if (!activeChatId && defaultModelId && !selectedModelId) {
      setSelectedModelId(defaultModelId);
    }
  }, [activeChatId, defaultModelId, selectedModelId]);

  useEffect(() => {
    if (activeChatId && messages.length > 0) {
      messagesCacheRef.current.set(activeChatId, messages);
    }
  }, [activeChatId, messages]);

  const handleSelectChat = useCallback(
    async (chatId: string) => {
      if (isEditingMessageRef.current) return;
      if (chatId === activeChatIdRef.current && !isMessagesLoading) return;
      setIsSearchingWeb(false);

      if (isLoading) {
        activeRequestModelIdRef.current = null;
        stop();
      }

      if (selectChatAbortControllerRef.current) {
        selectChatAbortControllerRef.current.abort();
      }

      loadingChatIdRef.current = chatId;
      activeChatIdRef.current = chatId;
      setActiveChatId(chatId);
      setIsSidebarOpen(false);
      setErrorMessage(null);
      setPendingAttachments([]);
      setPendingDocuments([]);
      setAttachmentStatus(null);
      setShowScrollToLatest(false);
      setSelectedModelId(defaultModelId);
      activeRequestModelIdRef.current = null;
      setContextUsage(null);
      setModelNotice(null);
      if (authMode === "guest") {
        const cached = messagesCacheRef.current.get(chatId) || [];
        setMessages(cached);
        setIsMessagesLoading(false);
        return;
      }

      void loadConversationPreference(chatId);

      try {
        localStorage.setItem("arun_active_chat_id", chatId);
      } catch {}

      const cached = messagesCacheRef.current.get(chatId);
      if (cached && cached.length > 0) {
        setMessages(cached);
        setIsMessagesLoading(false);
      } else {
        setMessages([]);
        setIsMessagesLoading(true);
      }

      const controller = new AbortController();
      selectChatAbortControllerRef.current = controller;

      try {
        const res = await fetch(`/api/chats/${chatId}/messages`, {
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));

        if (loadingChatIdRef.current === chatId) {
          if (data.messages && Array.isArray(data.messages)) {
            const formatted: Message[] = data.messages.map(
              (m: { id: string; role: string; content: string }) => ({
                id: m.id,
                role: m.role as "user" | "assistant" | "system",
                content: m.content,
              })
            );
            messagesCacheRef.current.set(chatId, formatted);
            setMessages(formatted);
          } else {
            messagesCacheRef.current.set(chatId, []);
            setMessages([]);
          }
        }
      } catch (err: any) {
        if (err.name !== "AbortError") {
          console.warn("Gagal memuat histori pesan:", err);
          if (loadingChatIdRef.current === chatId) {
            if (!cached || cached.length === 0) {
              setMessages([]);
            }
          }
        }
      } finally {
        if (loadingChatIdRef.current === chatId) {
          setIsMessagesLoading(false);
        }
      }
    },
    [authMode, defaultModelId, isLoading, loadConversationPreference, stop, setMessages, isMessagesLoading]
  );

  useEffect(() => {
    if (authMode !== "user") {
      setChats([]);
      setMemoryCount(0);
      return;
    }

    try {
      const cached = localStorage.getItem("arun_chats_cache");
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setChats(parsed);
        }
      }
    } catch {}

    const init = async () => {
      try {
        localStorage.removeItem("arun_active_chat_id");
      } catch {}

      await loadChats();
      await loadMemoryCount();
    };

    init();
  }, [authMode, loadChats, loadMemoryCount]);

  const handleNewChat = useCallback(() => {
    if (isEditingMessageRef.current) return;
    setIsSearchingWeb(false);
    if (isLoading) {
      activeRequestModelIdRef.current = null;
      stop();
    }
    if (selectChatAbortControllerRef.current) {
      selectChatAbortControllerRef.current.abort();
    }
    loadingChatIdRef.current = null;
    activeChatIdRef.current = null;
    setIsMessagesLoading(false);
    setActiveChatId(null);
    activeRequestModelIdRef.current = null;
    setMessages([]);
    setInput("");
    setPendingAttachments([]);
    setPendingDocuments([]);
    setAttachmentStatus(null);
    setErrorMessage(null);
    setShowScrollToLatest(false);
    setIsSidebarOpen(false);
    setSelectedModelId(defaultModelId);
    setContextUsage(null);
    setModelNotice(null);

    try {
      localStorage.removeItem("arun_active_chat_id");
    } catch {}
  }, [defaultModelId, isLoading, stop, setMessages, setInput]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isMemoryModalOpen || isSidebarOpen) return;
      const activeEl = document.activeElement;
      const isInput =
        activeEl?.tagName === "INPUT" ||
        activeEl?.tagName === "TEXTAREA" ||
        (activeEl as HTMLElement)?.isContentEditable;
      if (isInput) return;

      if (
        (event.key === "n" || event.key === "N") &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        event.preventDefault();
        handleNewChat();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleNewChat, isMemoryModalOpen, isSidebarOpen]);

  const handleDeleteChat = async (chatId: string) => {
    if (isEditingMessageRef.current) return;
    if (!confirm(t("confirmDeleteConversation"))) return;

    messagesCacheRef.current.delete(chatId);

    if (activeChatId === chatId) {
      handleNewChat();
    }

    try {
      if (authMode === "user") {
        await fetch(`/api/chats?id=${chatId}`, { method: "DELETE" }).catch(() => {});
      }
      setChats((prev) => {
        const updated = prev.filter((chat) => chat.id !== chatId);
        if (authMode === "user") {
          try {
            localStorage.setItem("arun_chats_cache", JSON.stringify(updated));
          } catch {}
        }
        return updated;
      });
    } catch (err) {
      console.warn("Gagal menghapus chat:", err);
    }
  };

  const handleClearAllChats = async () => {
    if (
      isEditingMessageRef.current ||
      isClearingHistory ||
      chats.length === 0
    ) {
      return;
    }
    if (!confirm(t("confirmClearAllHistory"))) return;

    setIsClearingHistory(true);
    setErrorMessage(null);
    if (isLoading) stop();

    try {
      if (authMode === "user") {
        const response = await fetch("/api/chats?all=true", {
          method: "DELETE",
        });
        if (!response.ok) {
          throw new Error(
            `Permintaan hapus riwayat gagal (${response.status}).`
          );
        }
      }

      messagesCacheRef.current.clear();
      handleNewChat();
      setChats([]);
      setIsSidebarOpen(false);
      setIsSettingsOpen(false);
      if (authMode === "user") {
        try {
          localStorage.setItem("arun_chats_cache", "[]");
        } catch {}
      }
    } catch (err) {
      console.error("Gagal menghapus seluruh riwayat chat:", err);
      setErrorMessage(t("clearHistoryFailed"));
    } finally {
      setIsClearingHistory(false);
    }
  };

  const handleLogout = useCallback(
    async (allDevices = false) => {
      try {
        if (isLoading) stop();
        await fetch("/api/auth/logout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ allDevices }),
          cache: "no-store",
        });
      } catch {}
      messagesCacheRef.current.clear();
      activeChatIdRef.current = null;
      selectedModelIdRef.current = null;
      activeRequestModelIdRef.current = null;
      setChats([]);
      setMessages([]);
      setActiveChatId(null);
      setModels([]);
      setProviderStatuses([]);
      setDefaultModelId(null);
      setSelectedModelId(null);
      setModelsLoaded(false);
      setMemoryCount(0);
      setContextUsage(null);
      setModelNotice(null);
      setErrorMessage(null);
      setIsSettingsOpen(false);
      setIsAccountModalOpen(false);
      setIsAISettingsOpen(false);
      setAuthUser(null);
      setGuestInfo(null);
      setAuthMode(null);
      setDisplayName(null);
      try {
        localStorage.removeItem("arun_chats_cache");
        localStorage.removeItem("arun_active_chat_id");
        localStorage.removeItem("arun_display_name");
        sessionStorage.clear();
      } catch {}
    },
    [isLoading, setMessages, stop]
  );

  const handleSendPreset = useCallback((presetText: string) => {
    setInput(presetText);
    setErrorMessage(null);
  }, [setInput]);

  const handleAddFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      setAttachmentStatus(null);
      let remainingImageSlots =
        MAX_IMAGES_PER_MESSAGE - pendingAttachments.length;
      let remainingDocSlots =
        MAX_DOCUMENTS_PER_MESSAGE - pendingDocuments.length;

      setIsProcessingAttachments(true);
      try {
        const addedImages: ChatImageAttachment[] = [];
        const addedDocuments: ChatDocumentAttachment[] = [];
        let lastError: string | null = null;

        for (const file of files) {
          const imageMime = normalizeImageMimeType(file.type, file.name);
          if (imageMime) {
            if (remainingImageSlots <= 0) {
              lastError = t("tooManyImages");
              continue;
            }
            if (file.size > MAX_IMAGE_FILE_BYTES) {
              lastError = t("imageTooLarge");
              continue;
            }
            try {
              const attachment = await prepareClientImageAttachment(
                file,
                imageMime
              );
              if (!attachment) {
                lastError = t("imageReadError");
                continue;
              }
              addedImages.push(attachment);
              remainingImageSlots -= 1;
            } catch {
              lastError = t("imageReadError");
            }
            continue;
          }

          const docFormat = normalizeDocumentFormat(file.type, file.name);
          if (docFormat) {
            if (remainingDocSlots <= 0) {
              lastError = t("tooManyDocuments");
              continue;
            }
            if (file.size === 0) {
              lastError = t("documentReadError");
              continue;
            }
            if (file.size > MAX_DOCUMENT_FILE_BYTES) {
              lastError = t("documentTooLarge");
              continue;
            }

            try {
              const formData = new FormData();
              formData.append("file", file);
              const response = await fetch("/api/documents/extract", {
                method: "POST",
                body: formData,
                signal: AbortSignal.timeout(45_000),
              });
              const data = await response.json().catch(() => ({}));
              if (!response.ok || !data.document) {
                lastError =
                  typeof data.error === "string" && data.error
                    ? data.error
                    : t("documentReadError");
                continue;
              }
              addedDocuments.push(data.document as ChatDocumentAttachment);
              remainingDocSlots -= 1;
            } catch {
              lastError = t("documentReadError");
            }
            continue;
          }

          lastError = t("invalidFileType");
        }

        if (addedImages.length > 0) {
          setPendingAttachments((prev) =>
            [...prev, ...addedImages].slice(0, MAX_IMAGES_PER_MESSAGE)
          );
        }

        if (addedDocuments.length > 0) {
          setPendingDocuments((prev) =>
            [...prev, ...addedDocuments].slice(0, MAX_DOCUMENTS_PER_MESSAGE)
          );
        }

        if (lastError) {
          setAttachmentStatus({ type: "error", message: lastError });
        } else if (addedDocuments.length > 0) {
          const latestDoc = addedDocuments[addedDocuments.length - 1];
          const details = [
            latestDoc.unitLabel,
            `${latestDoc.totalChunks} ${t("documentChunksLabel")}`,
          ]
            .filter(Boolean)
            .join(" • ");
          setAttachmentStatus({
            type: "success",
            message: `${t("documentReadyPrefix")} "${latestDoc.name}" (${details})${latestDoc.warning ? ` — ${latestDoc.warning}` : ""}`,
          });
        }
      } finally {
        setIsProcessingAttachments(false);
      }
    },
    [pendingAttachments.length, pendingDocuments.length, t]
  );

  const handleRemoveAttachment = useCallback((id: string) => {
    setPendingAttachments((prev) => prev.filter((item) => item.id !== id));
    setAttachmentStatus(null);
  }, []);

  const handleRemoveDocument = useCallback((id: string) => {
    setPendingDocuments((prev) => prev.filter((item) => item.id !== id));
    setAttachmentStatus(null);
  }, []);

  const handleModelChange = useCallback(
    (modelId: string) => {
      if (modelId === selectedModelIdRef.current) return;
      if (isLoading) {
        activeRequestModelIdRef.current = null;
        stop();
      }
      activeRequestModelIdRef.current = null;
      selectedModelIdRef.current = modelId;
      setSelectedModelId(modelId);
      setContextUsage(null);
      setModelNotice(null);

      const chatId = activeChatIdRef.current;
      if (chatId) {
        void fetch(`/api/chats/${chatId}/model`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ modelId }),
        }).catch((error) => {
          console.warn("Gagal menyimpan preferensi model:", error);
        });
      }
    },
    [isLoading, stop]
  );

  const handleChatSubmit = useCallback((event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const prompt = input.trim();
    const currentAttachments = pendingAttachments;
    const currentDocuments = pendingDocuments;
    if (
      (!prompt &&
        currentAttachments.length === 0 &&
        currentDocuments.length === 0) ||
      isLoading ||
      isProcessingAttachments ||
      isSubmittingRef.current ||
      isMessagesLoading
    ) {
      return;
    }

    activeRequestModelIdRef.current = selectedModelIdRef.current;
    setErrorMessage(null);
    setAttachmentStatus(null);
    setContextUsage(null);
    const hasExplicitWebAsk =
      /(?:https?:\/\/|www\.|\b(?:cari(?:kan|in)?\s+(?:di\s+)?(?:web|internet|google|online)|telusuri\s+(?:web|internet)|search\s+(?:the\s+)?web)\b)/i.test(
        prompt
      );
    setIsSearchingWeb(
      Boolean(prompt) &&
        shouldSearchWeb(prompt) &&
        (currentDocuments.length === 0 || hasExplicitWebAsk)
    );
    const clientContext = getClientSystemContext();
    const sdkAttachments = currentAttachments.map((att) => ({
      name: att.name,
      contentType: att.mimeType,
      url: att.dataUrl,
    }));
    const contentWithDocuments =
      currentDocuments.length > 0
        ? appendDocumentAttachments(prompt, currentDocuments)
        : prompt;

    if (activeChatId) {
      setPendingAttachments([]);
      setPendingDocuments([]);
      if (currentDocuments.length > 0) {
        setInput("");
        void append(
          { role: "user", content: contentWithDocuments },
          {
            experimental_attachments:
              sdkAttachments.length > 0 ? sdkAttachments : undefined,
            body: {
              chatId: activeChatId,
              modelId: selectedModelIdRef.current,
              clientContext,
              personalityInstructions,
              responseMode,
              displayName: displayName || undefined,
              ...(currentAttachments.length > 0
                ? { attachments: currentAttachments }
                : {}),
              documents: currentDocuments,
            },
          }
        ).catch((err) => {
          console.error("Gagal mengirim dokumen:", err);
          setPendingAttachments(currentAttachments);
          setPendingDocuments(currentDocuments);
          setInput(prompt);
          setErrorMessage(
            err instanceof Error ? err.message : t("chatCommunicationError")
          );
        });
        return;
      }

      handleSubmit(event, {
        allowEmptySubmit: currentAttachments.length > 0,
        experimental_attachments:
          sdkAttachments.length > 0 ? sdkAttachments : undefined,
        body: {
          chatId: activeChatId,
          modelId: selectedModelIdRef.current,
          clientContext,
          personalityInstructions,
          responseMode,
          displayName: displayName || undefined,
          ...(currentAttachments.length > 0
            ? { attachments: currentAttachments }
            : {}),
        },
      });
      return;
    }

    setInput("");
    setPendingAttachments([]);
    setPendingDocuments([]);
    isSubmittingRef.current = true;

    void (async () => {
      try {
        const fastTitle = prompt
          ? generateFastTitle(prompt)
          : currentDocuments.length > 0
            ? generateFastTitle(`Analisis ${currentDocuments[0].name}`)
            : "Analisis Gambar";
        let newChat: ChatSession;
        if (authMode === "guest") {
          newChat = {
            id: crypto.randomUUID(),
            title: fastTitle,
            user_id: guestInfo?.guestId || "guest",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
        } else {
          const res = await fetch("/api/chats", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: fastTitle,
              modelId: selectedModelIdRef.current,
            }),
          });

          const data = await res.json().catch(() => ({}));
          newChat = data.chat || {
            id: crypto.randomUUID(),
            title: fastTitle,
            user_id: authUser?.id || "user",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
        }

        setActiveChatId(newChat.id);
        activeChatIdRef.current = newChat.id;
        if (authMode === "user") {
          try {
            localStorage.setItem("arun_active_chat_id", newChat.id);
          } catch {}
        }

        setChats((prev) => [
          newChat,
          ...prev.filter((c) => c.id !== newChat.id),
        ]);

        await append(
          { role: "user", content: contentWithDocuments },
          {
            experimental_attachments:
              sdkAttachments.length > 0 ? sdkAttachments : undefined,
            body: {
              chatId: newChat.id,
              modelId: selectedModelIdRef.current,
              clientContext,
              personalityInstructions,
              responseMode,
              displayName: displayName || undefined,
              ...(currentAttachments.length > 0
                ? { attachments: currentAttachments }
                : {}),
              ...(currentDocuments.length > 0
                ? { documents: currentDocuments }
                : {}),
            },
          }
        );
      } catch (err) {
        console.error("Gagal mengirim prompt:", err);
        setIsSearchingWeb(false);
        setPendingAttachments(currentAttachments);
        setPendingDocuments(currentDocuments);
        setInput(prompt);
        setErrorMessage(
          err instanceof Error ? err.message : t("chatCommunicationError")
        );
      } finally {
        isSubmittingRef.current = false;
      }
    })();
  }, [
    activeChatId,
    append,
    authMode,
    authUser?.id,
    displayName,
    guestInfo?.guestId,
    handleSubmit,
    input,
    isLoading,
    isMessagesLoading,
    isProcessingAttachments,
    pendingAttachments,
    pendingDocuments,
    personalityInstructions,
    responseMode,
    setActiveChatId,
    setChats,
    setContextUsage,
    setErrorMessage,
    setInput,
    t,
  ]);

  const handleReload = useCallback(() => {
    if (isLoading || !activeChatId) return;
    activeRequestModelIdRef.current = selectedModelIdRef.current;
    const rawLastUser =
      [...messages].reverse().find((message) => message.role === "user")
        ?.content || "";
    const lastUserPrompt = stripAllMessageAttachments(rawLastUser).trim();
    setIsSearchingWeb(
      Boolean(lastUserPrompt) && shouldSearchWeb(lastUserPrompt)
    );
    setContextUsage(null);
    reload({
      body: {
        chatId: activeChatId,
        modelId: selectedModelIdRef.current,
        clientContext: getClientSystemContext(),
        personalityInstructions,
        responseMode,
        displayName: displayName || undefined,
      },
    });
  }, [
    activeChatId,
    displayName,
    isLoading,
    messages,
    personalityInstructions,
    responseMode,
    reload,
    setContextUsage,
  ]);

  const handleEditMessage = useCallback(async (
    messageIndex: number,
    originalContent: string,
    editedContent: string
  ) => {
    const chatId = activeChatIdRef.current;
    if (
      !chatId ||
      isLoading ||
      isMessagesLoading ||
      isEditingMessageRef.current
    ) {
      throw new Error(t("editMessageFailed"));
    }

    isEditingMessageRef.current = true;
    try {
      const response = await fetch(`/api/chats/${chatId}/messages`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messageIndex,
          originalContent,
          content: editedContent,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          response.status === 409
            ? t("editMessageConflict")
            : t("editMessageFailed")
        );
      }

      const editedMessage: Message = {
        id: data.message?.id || messages[messageIndex]?.id || crypto.randomUUID(),
        role: "user",
        content: data.message?.content || editedContent.trim(),
      };
      const updatedMessages = [
        ...messages.slice(0, messageIndex),
        editedMessage,
      ];
      messagesCacheRef.current.set(chatId, updatedMessages);
      setMessages(updatedMessages);
      setErrorMessage(null);
      setContextUsage(null);
      setIsSearchingWeb(shouldSearchWeb(editedContent));
      activeRequestModelIdRef.current = selectedModelIdRef.current;

      void reload({
        body: {
          chatId,
          modelId: selectedModelId,
          clientContext: getClientSystemContext(),
          editedMessage: true,
          personalityInstructions,
          responseMode,
          displayName: displayName || undefined,
        },
      });
    } catch (error) {
      setIsSearchingWeb(false);
      console.error("Gagal mengedit pesan:", error);
      throw error instanceof Error ? error : new Error(t("editMessageFailed"));
    } finally {
      isEditingMessageRef.current = false;
    }
  }, [
    displayName,
    isLoading,
    isMessagesLoading,
    messages,
    personalityInstructions,
    responseMode,
    reload,
    selectedModelId,
    setContextUsage,
    setErrorMessage,
    setMessages,
    t,
  ]);

  const dismissChatError = useCallback(() => setErrorMessage(null), []);
  const handleScrollToLatest = useCallback(
    () => scrollToLatestRef.current(),
    []
  );

  const activeChatTitle =
    chats.find((chat) => chat.id === activeChatId)?.title || t("newChat");
  const isEmptyChat = messages.length === 0 && !isMessagesLoading;
  const needsOwnApiKey = modelsLoaded && models.length === 0;

  if (authLoading) {
    return (
      <div className="app-shell">
        <ArtisanalCanvas theme={theme} accent={accentColor} />
        <div className="auth-loading-screen" role="status">
          <div className="chat-loading-spinner" />
          <span>Arun-D&apos;Chat</span>
        </div>
      </div>
    );
  }

  if (!authMode) {
    return (
      <div className="app-shell">
        <ArtisanalCanvas theme={theme} accent={accentColor} />
        <AuthScreen
          theme={theme}
          onToggleTheme={handleToggleTheme}
          googleOAuthEnabled={googleOAuthEnabled}
          emailDeliveryConfigured={emailDeliveryConfigured}
          initialError={authInitialError}
          initialChallenge={authInitialChallenge}
          onAuthenticated={(payload) => {
            setAuthInitialError(null);
            setAuthInitialChallenge(null);
            if (payload.mode === "user" && payload.user) {
              setAuthMode("user");
              setAuthUser(payload.user);
              setGuestInfo(null);
              setDisplayName(payload.user.displayName);
            } else if (payload.mode === "guest" && payload.guest) {
              setAuthMode("guest");
              setAuthUser(null);
              setGuestInfo(payload.guest);
              setDisplayName(payload.guest.displayName);
            }
          }}
        />
      </div>
    );
  }

  return (
    <div
      className="app-shell"
      ref={appShellRef}
      style={{ "--sidebar-width": `${sidebarWidth}px` } as React.CSSProperties}
    >
      <ArtisanalCanvas theme={theme} accent={accentColor} />
      <Sidebar
        chats={chats}
        activeChatId={activeChatId}
        onSelectChat={handleSelectChat}
        onNewChat={handleNewChat}
        onDeleteChat={handleDeleteChat}
        onOpenChatSearch={() => setIsChatSearchOpen(true)}
        onOpenMemoryModal={() => {
          if (authMode === "user") setIsMemoryModalOpen(true);
          else setIsAccountModalOpen(true);
        }}
        isOpen={isSidebarOpen}
        onToggleSidebar={() => setIsSidebarOpen((open) => !open)}
        memoryCount={memoryCount}
        onResizeStart={handleSidebarResizeStart}
      />

      <main className="workspace">
        <header className="workspace-header">
          <div className="workspace-title-wrap">
            <button
              type="button"
              onClick={() => setIsSidebarOpen(true)}
              className="mobile-menu active:scale-95"
              aria-label={t("openSidebar")}
            >
              <Menu size={17} />
            </button>
            <span className="workspace-title">{activeChatTitle}</span>
            {authMode === "guest" && (
              <span className="guest-header-badge" title={t("guestBannerText")}>
                {t("guestModeBadge")}
              </span>
            )}
          </div>
          <div className="workspace-actions">
            <div className="settings-control" ref={settingsControlRef}>
              <button
                ref={settingsButtonRef}
                type="button"
                onClick={() => setIsSettingsOpen((open) => !open)}
                className="settings-trigger active:scale-95"
                aria-label={t("settings")}
                title={t("settings")}
                aria-expanded={isSettingsOpen}
                aria-controls="settings-menu"
              >
                <Settings size={16} aria-hidden="true" />
              </button>
              {isSettingsOpen && (
                <div
                  id="settings-menu"
                  className="settings-menu"
                  role="group"
                  aria-label={t("settings")}
                >
                  <button
                    type="button"
                    className="settings-item"
                    onClick={() => {
                      setIsSettingsOpen(false);
                      setIsAccountModalOpen(true);
                    }}
                  >
                    <ShieldCheck size={15} aria-hidden="true" />
                    <span className="settings-item-copy">
                      <span>{t("accountMenuTitle")}</span>
                      <small>
                        {authMode === "user" && authUser
                          ? authUser.googleEmail || authUser.email
                          : t("accountMenuGuestHint")}
                      </small>
                    </span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="settings-item"
                    onClick={() => {
                      setIsSettingsOpen(false);
                      setIsAISettingsOpen(true);
                    }}
                  >
                    <Sparkles size={15} aria-hidden="true" />
                    <span className="settings-item-copy">
                      <span>{t("aiProviders")}</span>
                      <small>{t("aiSettingsTitle")}</small>
                    </span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                  <div className="settings-theme-row">
                    <span className="settings-section-label">{t("theme")}</span>
                    <ThemeToggle theme={theme} onToggle={handleToggleTheme} />
                  </div>
                  <div className="settings-accent-row">
                    <span className="settings-section-label">
                      {t("accentColor")}
                    </span>
                    <div
                      className="settings-accent-options"
                      role="group"
                      aria-label={t("accentColor")}
                    >
                      <button
                        type="button"
                        onClick={() => handleAccentChange("red")}
                        className="settings-accent-option is-red active:scale-95"
                        aria-label={t("accentRed")}
                        aria-pressed={accentColor === "red"}
                        title={t("accentRed")}
                      />
                      <button
                        type="button"
                        onClick={() => handleAccentChange("yellow")}
                        className="settings-accent-option is-yellow active:scale-95"
                        aria-label={t("accentYellow")}
                        aria-pressed={accentColor === "yellow"}
                        title={t("accentYellow")}
                      />
                      <button
                        type="button"
                        onClick={() => handleAccentChange("green")}
                        className="settings-accent-option is-green active:scale-95"
                        aria-label={t("accentGreen")}
                        aria-pressed={accentColor === "green"}
                        title={t("accentGreen")}
                      />
                      <button
                        type="button"
                        onClick={() => handleAccentChange("blue")}
                        className="settings-accent-option is-blue active:scale-95"
                        aria-label={t("accentBlue")}
                        aria-pressed={accentColor === "blue"}
                        title={t("accentBlue")}
                      />
                      <button
                        type="button"
                        onClick={() => handleAccentChange("gray")}
                        className="settings-accent-option is-gray active:scale-95"
                        aria-label={t("accentGray")}
                        aria-pressed={accentColor === "gray"}
                        title={t("accentGray")}
                      />
                    </div>
                  </div>
                  <div className="settings-personality-section">
                    <label
                      className="settings-section-label"
                      htmlFor="settings-personality"
                    >
                      {t("aiPersonality")}
                    </label>
                    <p className="settings-personality-description">
                      {t("aiPersonalityDescription")}
                    </p>
                    <textarea
                      id="settings-personality"
                      className="settings-personality-input"
                      value={personalityDraft}
                      maxLength={MAX_PERSONALITY_INSTRUCTIONS_LENGTH}
                      onChange={(event) => {
                        setPersonalityDraft(event.target.value);
                        setPersonalitySaveStatus(null);
                      }}
                      placeholder={t("aiPersonalityPlaceholder")}
                    />
                    <div className="settings-personality-footer">
                      <span>
                        {personalityDraft.length}/
                        {MAX_PERSONALITY_INSTRUCTIONS_LENGTH}{" "}
                        {t("characters")}
                      </span>
                      <button
                        type="button"
                        className="settings-personality-save"
                        onClick={handleSavePersonality}
                        disabled={
                          personalityDraft.trim() === personalityInstructions &&
                          personalitySaveStatus !== "too-long"
                        }
                      >
                        {t("savePersonality")}
                      </button>
                    </div>
                    {personalitySaveStatus && (
                      <p
                        className={`settings-personality-status${personalitySaveStatus !== "saved" ? " is-error" : ""}`}
                        role={personalitySaveStatus === "saved" ? "status" : "alert"}
                      >
                        {personalitySaveStatus === "saved"
                          ? t("personalitySaved")
                          : personalitySaveStatus === "too-long"
                            ? t("personalityTooLong")
                            : t("personalitySaveFailed")}
                      </p>
                    )}
                  </div>
                  <div className="settings-language-row">
                    <span className="settings-section-label">{t("language")}</span>
                    <div
                      className="settings-language-toggle"
                      role="group"
                      aria-label={t("chooseLanguage")}
                    >
                      <button
                        type="button"
                        onClick={() => setLanguage("id")}
                        className="settings-language-option active:scale-95"
                        aria-label={t("indonesian")}
                        aria-pressed={language === "id"}
                      >
                        ID
                      </button>
                      <button
                        type="button"
                        onClick={() => setLanguage("en")}
                        className="settings-language-option active:scale-95"
                        aria-label={t("english")}
                        aria-pressed={language === "en"}
                      >
                        EN
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="settings-item"
                    onClick={() => {
                      setIsSettingsOpen(false);
                      setIsDisplayNameModalOpen(true);
                    }}
                  >
                    <UserRound size={15} aria-hidden="true" />
                    <span className="settings-item-copy">
                      <span>{t("yourName")}</span>
                      <small>{displayName || t("defaultUserName")}</small>
                    </span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="settings-item"
                    onClick={() => {
                      setIsSettingsOpen(false);
                      if (authMode === "user") setIsMemoryModalOpen(true);
                      else setIsAccountModalOpen(true);
                    }}
                  >
                    <Brain size={15} aria-hidden="true" />
                    <span className="settings-item-copy">
                      <span>{t("memoryAI")}</span>
                      <small>
                        {authMode === "user"
                          ? t("manageFacts")
                          : t("guestMemoryUnavailable")}
                      </small>
                    </span>
                    <span className="settings-count">{memoryCount}</span>
                  </button>
                  <button
                    type="button"
                    className={`settings-item is-danger${isClearingHistory ? " is-busy" : ""}`}
                    onClick={() => {
                      void handleClearAllChats();
                    }}
                    disabled={isClearingHistory || chats.length === 0}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                    <span className="settings-item-copy">
                      <span>
                        {isClearingHistory
                          ? t("clearingHistory")
                          : t("clearAllHistory")}
                      </span>
                      <small>{t("clearAllHistoryHint")}</small>
                    </span>
                    <span className="settings-count">{chats.length}</span>
                  </button>
                  <button
                    type="button"
                    className="settings-item is-danger"
                    onClick={() => void handleLogout(false)}
                  >
                    <LogOut size={15} aria-hidden="true" />
                    <span className="settings-item-copy">
                      <span>{t("logout")}</span>
                      <small>
                        {authMode === "guest"
                          ? t("accountSwitchToLogin")
                          : authUser?.email || ""}
                      </small>
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <div
          className={`workspace-body${isEmptyChat ? " is-empty" : ""}`}
          onDragOver={(event) => {
            if (event.dataTransfer?.types?.includes("Files")) {
              event.preventDefault();
            }
          }}
          onDrop={(event) => {
            if (event.dataTransfer?.files?.length) {
              event.preventDefault();
              void handleAddFiles(event.dataTransfer.files);
            }
          }}
        >
          {needsOwnApiKey && (
            <div className="workspace-key-banner" role="status">
              <div className="workspace-key-banner-copy">
                <KeyRound size={15} aria-hidden="true" />
                <span>{t("configureOwnKeyBanner")}</span>
              </div>
              <button
                type="button"
                className="workspace-key-banner-btn active:scale-95"
                onClick={() => setIsAISettingsOpen(true)}
              >
                {t("openAISettingsAction")}
              </button>
            </div>
          )}

          <ChatArea
            messages={messages}
            displayName={displayName || t("defaultUserName")}
            isLoading={isLoading}
            isSearchingWeb={isSearchingWeb}
            isMessagesLoading={isMessagesLoading}
            activeChatId={activeChatId}
            onSendPreset={handleSendPreset}
            errorMessage={errorMessage}
            onDismissError={dismissChatError}
            onReload={handleReload}
            onEditMessage={handleEditMessage}
            onShowScrollToLatestChange={setShowScrollToLatest}
            scrollToLatestRef={scrollToLatestRef}
          />

          <footer className="workspace-footer">
            <ChatInput
              input={input}
              handleInputChange={handleInputChange}
              handleSubmit={handleChatSubmit}
              isLoading={isLoading}
              stop={handleStop}
              showScrollToLatest={showScrollToLatest}
              onScrollToLatest={handleScrollToLatest}
              models={models}
              providerStatuses={providerStatuses}
              selectedModelId={selectedModelId}
              onModelChange={handleModelChange}
              responseMode={responseMode}
              onResponseModeChange={handleResponseModeChange}
              contextUsage={contextUsage}
              modelNotice={modelNotice}
              attachments={pendingAttachments}
              documentAttachments={pendingDocuments}
              onAddFiles={handleAddFiles}
              onRemoveAttachment={handleRemoveAttachment}
              onRemoveDocument={handleRemoveDocument}
              isProcessingAttachments={isProcessingAttachments}
              attachmentStatus={attachmentStatus}
              onDismissAttachmentStatus={() => setAttachmentStatus(null)}
            />
          </footer>
        </div>
      </main>

      <MemoryManagerModal
        isOpen={isMemoryModalOpen}
        onClose={() => {
          setIsMemoryModalOpen(false);
          loadMemoryCount();
        }}
        userId={authUser?.id || "guest"}
        onMemoriesReset={loadMemoryCount}
      />
      <ChatSearchModal
        isOpen={isChatSearchOpen}
        onClose={() => setIsChatSearchOpen(false)}
        onSelectChat={handleSelectChat}
      />
      <DisplayNameModal
        isOpen={isDisplayNameModalOpen}
        currentName={displayName || t("defaultUserName")}
        onClose={handleCloseDisplayNameModal}
        onSave={handleSaveDisplayName}
      />
      <AISettingsModal
        isOpen={isAISettingsOpen}
        authMode={authMode}
        onClose={() => {
          setIsAISettingsOpen(false);
          if (!activeChatIdRef.current) setSelectedModelId(null);
          void loadAIModels();
        }}
      />
      <AccountSettingsModal
        isOpen={isAccountModalOpen}
        onClose={() => setIsAccountModalOpen(false)}
        authMode={authMode}
        user={authUser}
        googleOAuthEnabled={googleOAuthEnabled}
        onUserUpdated={(updatedUser) => {
          setAuthUser(updatedUser);
          setDisplayName(updatedUser.displayName);
        }}
        onLogout={handleLogout}
      />
    </div>
  );
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Invalid file data"));
      }
    };
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

async function maybeOptimizeImageDataUrl(
  dataUrl: string,
  mimeType: "image/jpeg" | "image/png" | "image/webp",
  fileSize: number
): Promise<string> {
  const MAX_DIMENSION = 2048;
  const OPTIMIZE_THRESHOLD_BYTES = 1_400_000;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const needsResize =
        img.width > MAX_DIMENSION ||
        img.height > MAX_DIMENSION ||
        fileSize > OPTIMIZE_THRESHOLD_BYTES;
      if (!needsResize) {
        resolve(dataUrl);
        return;
      }

      const scale = Math.min(
        1,
        MAX_DIMENSION / Math.max(img.width, img.height)
      );
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const outputMime = mimeType === "image/png" ? "image/png" : mimeType;
      const optimized = canvas.toDataURL(outputMime, 0.9);
      resolve(optimized.length < dataUrl.length ? optimized : dataUrl);
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function prepareClientImageAttachment(
  file: File,
  mimeType: "image/jpeg" | "image/png" | "image/webp"
): Promise<ChatImageAttachment | null> {
  const rawDataUrl = await readFileAsDataUrl(file);
  const directCheck = parseValidatedImageAttachment({
    id: crypto.randomUUID(),
    name: file.name,
    mimeType,
    dataUrl: rawDataUrl,
  });
  if (!directCheck) return null;

  const optimizedDataUrl = await maybeOptimizeImageDataUrl(
    directCheck.dataUrl,
    mimeType,
    directCheck.size
  );

  return (
    parseValidatedImageAttachment({
      id: directCheck.id,
      name: file.name,
      mimeType,
      dataUrl: optimizedDataUrl,
    }) || directCheck
  );
}
