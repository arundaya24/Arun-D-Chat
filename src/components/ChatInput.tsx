"use client";

import React, { useRef, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, Sparkles, Square } from "lucide-react";
import { AIModelOption, AIProvider, ContextUsage } from "@/types";
import { useLanguage } from "./LanguageProvider";

interface ChatInputProps {
  input: string;
  handleInputChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
  handleSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
  isLoading: boolean;
  stop: () => void;
  showScrollToLatest: boolean;
  onScrollToLatest: () => void;
  models: AIModelOption[];
  selectedModelId: string | null;
  onModelChange: (modelId: string) => void;
  contextUsage: ContextUsage | null;
  hasConversation: boolean;
  modelNotice: string | null;
}

const providerNames: Record<AIProvider, string> = {
  google: "Google",
  openai: "OpenAI",
  anthropic: "Anthropic",
  groq: "Groq",
  openrouter: "OpenRouter",
};

export function ChatInput({
  input,
  handleInputChange,
  handleSubmit,
  isLoading,
  stop,
  showScrollToLatest,
  onScrollToLatest,
  models,
  selectedModelId,
  onModelChange,
  contextUsage,
  hasConversation,
  modelNotice,
}: ChatInputProps) {
  const { t } = useLanguage();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const selectorRef = useRef<HTMLDivElement>(null);
  const [isModelMenuOpen, setIsModelMenuOpen] = useState(false);
  const hasContent = Boolean(input.trim());
  const selectedModel = models.find((model) => model.id === selectedModelId);
  const groupedModels = useMemo(() => {
    const groups = new Map<AIProvider, AIModelOption[]>();
    for (const model of models) {
      groups.set(model.provider, [...(groups.get(model.provider) || []), model]);
    }
    return groups;
  }, [models]);

  useEffect(() => {
    if (!isModelMenuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !selectorRef.current?.contains(event.target)
      ) {
        setIsModelMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsModelMenuOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isModelMenuOpen]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(
        textareaRef.current.scrollHeight,
        200
      )}px`;
    }
  }, [input]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      if (e.nativeEvent.isComposing) return;
      e.preventDefault();
      if (hasContent && !isLoading) {
        const form = textareaRef.current?.form;
        if (form) form.requestSubmit();
      }
    }
  };

  return (
    <div className="chat-input-wrap w-full max-w-3xl mx-auto px-4 pb-4 md:pb-6">
      {showScrollToLatest && (
        <button
          type="button"
          onClick={onScrollToLatest}
          className="scroll-to-latest active:scale-95"
          title={t("jumpToLatest")}
          aria-label={t("jumpToLatest")}
        >
          <ArrowDown size={17} aria-hidden="true" />
        </button>
      )}
      <form
        onSubmit={handleSubmit}
        className="chat-composer pointer-events-auto relative flex flex-col w-full rounded-2xl md:rounded-3xl border border-black/10 dark:border-white/10 backdrop-blur-md shadow-2xl transition-[border-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] focus-within:border-black/25 dark:focus-within:border-white/25 focus-within:shadow-md"
      >
        <textarea
          ref={textareaRef}
          value={input}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          placeholder={t("messagePlaceholder")}
          rows={1}
          className="w-full min-h-[44px] max-h-[200px] resize-none border-0 bg-transparent px-4 pt-3.5 pb-2 text-sm md:text-base font-sans not-italic text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:outline-none focus:ring-0 leading-relaxed"
        />

        <div className="composer-model-controls">
          <div className="composer-model-tools">
            <div className="model-selector" ref={selectorRef}>
              <button
                type="button"
                className="model-selector-trigger"
                aria-label={t("modelSelector")}
                aria-haspopup="listbox"
                aria-expanded={isModelMenuOpen}
                onClick={() => setIsModelMenuOpen((open) => !open)}
                disabled={models.length === 0}
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>{selectedModel?.displayName || t("chooseModel")}</span>
                <ChevronDown size={13} aria-hidden="true" />
              </button>
              {isModelMenuOpen && (
                <div className="model-selector-menu" role="listbox">
                  {models.length === 0 ? (
                    <p className="model-selector-empty">
                      {t("noModelsAvailable")}
                    </p>
                  ) : (
                    Array.from(groupedModels.entries()).map(
                      ([provider, options]) => (
                        <div className="model-provider-group" key={provider}>
                          <div className="model-provider-heading">
                            <span className={`provider-mark provider-${provider}`}>
                              {providerNames[provider].slice(0, 1)}
                            </span>
                            {providerNames[provider]}
                          </div>
                          {options.map((model) => {
                            const isSelected = model.id === selectedModelId;
                            return (
                              <button
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                key={`${model.provider}:${model.id}`}
                                className="model-option"
                                onClick={() => {
                                  onModelChange(model.id);
                                  setIsModelMenuOpen(false);
                                }}
                              >
                                <span className="model-option-copy">
                                  <span>{model.displayName}</span>
                                  <small>
                                    {model.contextLimit.toLocaleString()}{" "}
                                    {t("contextTokens")}
                                  </small>
                                </span>
                                <span
                                  className={`model-tier is-${model.tier}`}
                                  title={
                                    model.tier === "free"
                                      ? t("modelFreeHint")
                                      : undefined
                                  }
                                >
                                  {model.tier === "free"
                                    ? t("modelFree")
                                    : t("modelPaid")}
                                </span>
                                {isSelected && <Check size={14} />}
                              </button>
                            );
                          })}
                        </div>
                      )
                    )
                  )}
                </div>
              )}
            </div>

            <ContextUsageMeter
              selectedModel={selectedModel}
              contextUsage={contextUsage}
              hasConversation={hasConversation}
            />
          </div>

          <span className="composer-keyboard-hint">{t("newLineHint")}</span>
          <div className="flex items-center shrink-0">
            {isLoading ? (
              <button
                type="button"
                onClick={stop}
                className="w-8 h-8 rounded-full flex items-center justify-center bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 transition-all duration-150 active:scale-95 shadow-sm"
                title={t("stopGenerationTitle")}
                aria-label={t("stopGeneration")}
              >
                <Square size={13} fill="currentColor" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!hasContent}
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-all duration-200 ${
                  hasContent
                  ? "chat-submit-active active:scale-95 shadow-sm cursor-pointer"
                    : "bg-neutral-200 text-neutral-600 dark:bg-zinc-800 dark:text-zinc-300 cursor-not-allowed"
                }`}
                title={t("sendMessage")}
                aria-label={t("sendMessage")}
              >
                <ArrowUp size={16} strokeWidth={2.2} />
              </button>
            )}
          </div>
        </div>
      </form>

      {modelNotice && (
        <p className="model-fallback-notice" role="status">
          {modelNotice}
        </p>
      )}

      <p className="mt-2.5 text-center text-xs font-sans text-neutral-700 dark:text-neutral-300 select-none tracking-tight">
        {t("disclaimer")}
      </p>
    </div>
  );
}

function ContextUsageMeter({
  selectedModel,
  contextUsage,
  hasConversation,
}: {
  selectedModel: AIModelOption | undefined;
  contextUsage: ContextUsage | null;
  hasConversation: boolean;
}) {
  const { t } = useLanguage();
  const usageMatchesModel =
    Boolean(contextUsage) && contextUsage?.modelId === selectedModel?.id;
  const contextLimit = usageMatchesModel
    ? contextUsage?.contextLimit || 0
    : selectedModel?.contextLimit || 0;
  const usedTokens = usageMatchesModel
    ? contextUsage?.usedTokens || 0
    : 0;
  const isMeasured = Boolean(selectedModel) && (!hasConversation || usageMatchesModel);
  const remainingTokens = Math.max(0, contextLimit - usedTokens);
  const remainingPercent =
    contextLimit > 0
      ? Math.round((remainingTokens / contextLimit) * 100)
      : 0;

  return (
    <div
      className={`context-usage${isMeasured ? "" : " is-unmeasured"}`}
      title={
        isMeasured
          ? `${remainingTokens.toLocaleString()} / ${contextLimit.toLocaleString()} ${t("contextTokens")}`
          : t("contextNotMeasured")
      }
      aria-label={
        isMeasured
          ? `${t("contextRemaining")}: ${remainingPercent}%`
          : t("contextNotMeasured")
      }
    >
      <div className="context-usage-label">
        <span>{t("contextRemaining")}</span>
        <span>
          {isMeasured
            ? `${remainingPercent}% · ${remainingTokens.toLocaleString()}`
            : "—"}
        </span>
      </div>
      <div
        className="context-usage-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={isMeasured ? remainingPercent : 0}
      >
        <span
          className="context-usage-fill"
          style={{ width: `${isMeasured ? remainingPercent : 0}%` }}
        />
      </div>
    </div>
  );
}
