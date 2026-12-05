"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useRef, useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  ImagePlus,
  Loader2,
  Paperclip,
  Search,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import {
  ChatImageAttachment,
  formatFileSize,
  MAX_IMAGES_PER_MESSAGE,
} from "@/lib/chat/attachments";
import {
  ChatDocumentAttachment,
  DOCUMENT_ACCEPT_ATTRIBUTE,
  MAX_DOCUMENTS_PER_MESSAGE,
} from "@/lib/chat/documents";
import {
  AIModelOption,
  AIProvider,
  AIProviderStatus,
  AIResponseMode,
  ContextUsage,
} from "@/types";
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
  providerStatuses: AIProviderStatus[];
  selectedModelId: string | null;
  onModelChange: (modelId: string) => void;
  responseMode: AIResponseMode;
  onResponseModeChange: (mode: AIResponseMode) => void;
  contextUsage: ContextUsage | null;
  modelNotice: string | null;
  attachments: ChatImageAttachment[];
  documentAttachments: ChatDocumentAttachment[];
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveAttachment: (id: string) => void;
  onRemoveDocument: (id: string) => void;
  isProcessingAttachments?: boolean;
  attachmentStatus?: { type: "success" | "error"; message: string } | null;
  onDismissAttachmentStatus?: () => void;
}

const providerNames: Record<AIProvider, string> = {
  google: "Google",
  openai: "OpenAI",
  anthropic: "Anthropic",
  groq: "Groq",
  openrouter: "OpenRouter",
};

const HIDDEN_PROVIDERS = new Set<AIProvider>(["openai", "anthropic"]);
const RESPONSE_MODE_OPTIONS = [
  {
    value: "fast",
    labelKey: "responseModeFast",
    descriptionKey: "responseModeFastDescription",
  },
  {
    value: "balanced",
    labelKey: "responseModeBalanced",
    descriptionKey: "responseModeBalancedDescription",
  },
  {
    value: "deep",
    labelKey: "responseModeDeep",
    descriptionKey: "responseModeDeepDescription",
  },
] as const;

export function ChatInput({
  input,
  handleInputChange,
  handleSubmit,
  isLoading,
  stop,
  showScrollToLatest,
  onScrollToLatest,
  models,
  providerStatuses,
  selectedModelId,
  onModelChange,
  responseMode,
  onResponseModeChange,
  contextUsage,
  modelNotice,
  attachments,
  documentAttachments,
  onAddFiles,
  onRemoveAttachment,
  onRemoveDocument,
  isProcessingAttachments = false,
  attachmentStatus,
  onDismissAttachmentStatus,
}: ChatInputProps) {
  const { t } = useLanguage();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const selectorRef = useRef<HTMLDivElement>(null);
  const responseModeSelectorRef = useRef<HTMLDivElement>(null);
  const dragDepthRef = useRef(0);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isModelMenuOpen, setIsModelMenuOpen] = useState(false);
  const [isResponseModeMenuOpen, setIsResponseModeMenuOpen] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<AIProvider | null>(
    null
  );
  const [modelSearch, setModelSearch] = useState("");
  const hasContent =
    Boolean(input.trim()) ||
    attachments.length > 0 ||
    documentAttachments.length > 0;
  const selectedModel = models.find((model) => model.id === selectedModelId);
  const providerModels = useMemo(
    () =>
      models
        .filter((model) => model.provider === selectedProvider)
        .filter((model) => {
          const query = modelSearch.trim().toLocaleLowerCase();
          return (
            !query ||
            model.displayName.toLocaleLowerCase().includes(query) ||
            model.id.toLocaleLowerCase().includes(query)
          );
        })
        .sort(
          (a, b) =>
            (a.tier === "free" ? 0 : 1) - (b.tier === "free" ? 0 : 1) ||
            a.displayName.localeCompare(b.displayName)
        ),
    [models, modelSearch, selectedProvider]
  );

  useEffect(() => {
    if (!isModelMenuOpen && !isResponseModeMenuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (
        isModelMenuOpen &&
        !selectorRef.current?.contains(event.target)
      ) {
        setIsModelMenuOpen(false);
        setSelectedProvider(null);
        setModelSearch("");
      }
      if (
        isResponseModeMenuOpen &&
        !responseModeSelectorRef.current?.contains(event.target)
      ) {
        setIsResponseModeMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (isResponseModeMenuOpen) {
        setIsResponseModeMenuOpen(false);
        return;
      }
      if (!isModelMenuOpen) return;
      if (selectedProvider) {
        setSelectedProvider(null);
        setModelSearch("");
      } else {
        setIsModelMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isModelMenuOpen, isResponseModeMenuOpen, selectedProvider]);

  useEffect(() => {
    const frameId = requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(
        textareaRef.current.scrollHeight,
        200
      )}px`;
    });
    return () => cancelAnimationFrame(frameId);
  }, [input]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      if (e.nativeEvent.isComposing) return;
      e.preventDefault();
      if (hasContent && !isLoading && !isProcessingAttachments) {
        const form = textareaRef.current?.form;
        if (form) form.requestSubmit();
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.files;
    if (items && items.length > 0) {
      const pastedFiles = Array.from(items);
      if (pastedFiles.length > 0) {
        e.preventDefault();
        onAddFiles(pastedFiles);
      }
    }
  };

  const handleDragEnter = (e: React.DragEvent<HTMLFormElement>) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLFormElement>) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLFormElement>) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLFormElement>) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragOver(false);
    onAddFiles(e.dataTransfer.files);
  };

  const renderModelOption = (model: AIModelOption) => {
    const isSelected = model.id === selectedModelId;
    const lifecycleStatus = model.lifecycleStatus || "active";
    const isSelectable =
      model.availability === "active" &&
      lifecycleStatus !== "retired" &&
      lifecycleStatus !== "unknown";
    const lifecycleLabel =
      model.availability === "temporarily-unavailable"
        ? t("modelTemporarilyUnavailable")
        : lifecycleStatus === "deprecated"
          ? t("modelDeprecated")
          : lifecycleStatus === "retired"
            ? t("modelRetired")
            : lifecycleStatus === "unknown" || model.availability === "unknown"
              ? t("modelStatusUnknown")
              : null;
    return (
      <button
        type="button"
        role="option"
        aria-selected={isSelected}
        disabled={!isSelectable}
        key={`${model.provider}:${model.id}`}
        className={`model-option${!isSelectable ? " is-unavailable" : ""}`}
        onClick={() => {
          onModelChange(model.id);
          setIsModelMenuOpen(false);
          setSelectedProvider(null);
          setModelSearch("");
        }}
      >
        <span className="model-option-copy">
          <span>{model.displayName}</span>
          <small>
            {model.contextLimit.toLocaleString()} {t("contextTokens")}
          </small>
          {lifecycleLabel && (
            <small className="model-lifecycle-label">
              {lifecycleLabel}
              {model.replacementModelId
                ? ` · ${t("modelReplacement")}: ${model.replacementModelId}`
                : ""}
              {model.retiresAt
                ? ` · ${new Date(model.retiresAt).toLocaleDateString()}`
                : ""}
            </small>
          )}
        </span>
        <span
          className={`model-tier is-${model.tier}`}
          title={model.tier === "free" ? t("modelFreeHint") : undefined}
        >
          {model.tier === "free" ? t("modelFree") : t("modelPaid")}
        </span>
        {isSelected && <Check size={14} />}
      </button>
    );
  };
  const freeProviderModels = providerModels.filter(
    (model) => model.tier === "free"
  );
  const paidProviderModels = providerModels.filter(
    (model) => model.tier === "paid"
  );
  const responseModeShortLabel = {
    fast: t("responseModeFastShort"),
    balanced: t("responseModeBalancedShort"),
    deep: t("responseModeDeepShort"),
  }[responseMode];

  return (
    <div className="chat-input-wrap w-full max-w-3xl mx-auto px-4 pb-4 md:pb-6">
      {showScrollToLatest && (
        <button
          type="button"
          onClick={onScrollToLatest}
          className="scroll-to-latest"
          title={t("jumpToLatest")}
          aria-label={t("jumpToLatest")}
        >
          <ArrowDown size={17} aria-hidden="true" />
        </button>
      )}
      <form
        onSubmit={handleSubmit}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`chat-composer pointer-events-auto relative flex flex-col w-full rounded-2xl md:rounded-3xl border border-black/10 dark:border-white/10 backdrop-blur-md shadow-2xl transition-[border-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] focus-within:border-black/25 dark:focus-within:border-white/25 focus-within:shadow-md${isDragOver ? " is-drag-over" : ""}`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={`image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp,${DOCUMENT_ACCEPT_ATTRIBUTE}`}
          multiple
          className="hidden"
          onChange={(event) => {
            if (event.target.files && event.target.files.length > 0) {
              onAddFiles(event.target.files);
              event.target.value = "";
            }
          }}
        />

        {isDragOver && (
          <div className="composer-drop-overlay" aria-hidden="true">
            <ImagePlus size={18} />
            <span>{t("dropFilesHere")}</span>
          </div>
        )}

        {(attachments.length > 0 ||
          documentAttachments.length > 0 ||
          isProcessingAttachments ||
          attachmentStatus) && (
          <div className="composer-attachments-area">
            {attachmentStatus && (
              <div
                className={
                  attachmentStatus.type === "success"
                    ? "composer-attachment-success"
                    : "composer-attachment-error"
                }
                role={attachmentStatus.type === "success" ? "status" : "alert"}
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  {attachmentStatus.type === "success" && (
                    <CheckCircle2 size={13} className="shrink-0" aria-hidden="true" />
                  )}
                  <span>{attachmentStatus.message}</span>
                </span>
                {onDismissAttachmentStatus && (
                  <button
                    type="button"
                    onClick={onDismissAttachmentStatus}
                    className="composer-attachment-error-close"
                    aria-label={t("close")}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            )}

            {isProcessingAttachments && (
              <div className="composer-attachment-loading" role="status">
                <Loader2 size={14} className="animate-spin" />
                <span>{t("processingFiles")}</span>
              </div>
            )}

            {(attachments.length > 0 || documentAttachments.length > 0) && (
              <div
                className="composer-attachment-strip"
                aria-label={
                  documentAttachments.length > 0
                    ? t("documentPreview")
                    : t("imagePreview")
                }
              >
                {attachments.map((attachment) => (
                  <div key={attachment.id} className="composer-attachment-card">
                    <img
                      src={attachment.dataUrl}
                      alt={attachment.name}
                      className="composer-attachment-thumb"
                    />
                    <div className="composer-attachment-meta">
                      <span className="composer-attachment-name">
                        {attachment.name}
                      </span>
                      <span className="composer-attachment-size">
                        {formatFileSize(attachment.size)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveAttachment(attachment.id)}
                      className="composer-attachment-remove active:scale-95"
                      title={t("removeImage")}
                      aria-label={`${t("removeImage")}: ${attachment.name}`}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}

                {documentAttachments.map((doc) => {
                  const isSheet = doc.format === "xlsx" || doc.format === "csv";
                  return (
                    <div
                      key={doc.id}
                      className="composer-attachment-card is-document"
                      title={doc.warning || doc.name}
                    >
                      <div
                        className={`composer-document-icon is-${doc.format}`}
                        aria-hidden="true"
                      >
                        {isSheet ? (
                          <FileSpreadsheet size={17} />
                        ) : (
                          <FileText size={17} />
                        )}
                      </div>
                      <div className="composer-attachment-meta">
                        <span className="composer-attachment-name">
                          {doc.name}
                        </span>
                        <span className="composer-attachment-size">
                          {doc.format.toUpperCase()} • {formatFileSize(doc.size)}
                          {doc.unitLabel ? ` • ${doc.unitLabel}` : ""}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveDocument(doc.id)}
                        className="composer-attachment-remove active:scale-95"
                        title={t("removeDocument")}
                        aria-label={`${t("removeDocument")}: ${doc.name}`}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <textarea
          ref={textareaRef}
          value={input}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={t("messagePlaceholder")}
          rows={1}
          className="w-full min-h-[44px] max-h-[200px] resize-none border-0 bg-transparent px-4 pt-3.5 pb-2 text-sm md:text-base font-sans not-italic text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:outline-none focus:ring-0 leading-relaxed"
        />

        <div className="composer-model-controls">
          <div className="composer-model-tools">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={
                isLoading ||
                isProcessingAttachments ||
                (attachments.length >= MAX_IMAGES_PER_MESSAGE &&
                  documentAttachments.length >= MAX_DOCUMENTS_PER_MESSAGE)
              }
              className="composer-attach-button active:scale-95"
              title={t("attachFiles")}
              aria-label={t("attachFiles")}
            >
              <Paperclip size={15} aria-hidden="true" />
            </button>
            <div className="model-selector" ref={selectorRef}>
              <button
                type="button"
                className="model-selector-trigger"
                aria-label={t("modelSelector")}
                aria-haspopup="dialog"
                aria-expanded={isModelMenuOpen}
                onClick={() => {
                  setIsResponseModeMenuOpen(false);
                  if (isModelMenuOpen) {
                    setIsModelMenuOpen(false);
                    setSelectedProvider(null);
                    setModelSearch("");
                  } else {
                    setSelectedProvider(null);
                    setModelSearch("");
                    setIsModelMenuOpen(true);
                  }
                }}
                disabled={providerStatuses.length === 0}
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>{selectedModel?.displayName || t("chooseModel")}</span>
                <ChevronDown size={13} aria-hidden="true" />
              </button>
              {isModelMenuOpen && (
                <div
                  className="model-selector-menu"
                  role="dialog"
                  aria-label={t("modelSelector")}
                >
                  <ContextUsageSummary
                    selectedModel={selectedModel}
                    contextUsage={contextUsage}
                  />
                  <div className="model-selector-content">
                    {selectedProvider ? (
                      <>
                        <div className="model-selector-level-header">
                          <button
                            type="button"
                            className="model-selector-back"
                            onClick={() => {
                              setSelectedProvider(null);
                              setModelSearch("");
                            }}
                          >
                            <ArrowLeft size={14} aria-hidden="true" />
                            {t("back")}
                          </button>
                          <span
                            className={`provider-mark provider-${selectedProvider}`}
                            aria-hidden="true"
                          >
                            {providerNames[selectedProvider].slice(0, 1)}
                          </span>
                          <strong>{providerNames[selectedProvider]}</strong>
                        </div>
                        {models.filter(
                          (model) => model.provider === selectedProvider
                        ).length > 8 && (
                          <label className="model-selector-search">
                            <Search size={14} aria-hidden="true" />
                            <input
                              type="search"
                              value={modelSearch}
                              onChange={(event) =>
                                setModelSearch(event.target.value)
                              }
                              placeholder={t("searchModels")}
                              aria-label={t("searchModels")}
                            />
                          </label>
                        )}
                        {providerModels.length === 0 ? (
                          <p className="model-selector-empty">
                            {models.some(
                              (model) => model.provider === selectedProvider
                            )
                              ? t("noMatchingModels")
                              : t("noModelsForProvider")}
                          </p>
                        ) : (
                          <div
                            className="model-selector-model-list"
                            role="listbox"
                            aria-label={providerNames[selectedProvider]}
                          >
                            {freeProviderModels.length > 0 && (
                              <>
                                <div className="model-tier-heading">
                                  {t("freeModels")}
                                </div>
                                {freeProviderModels.map(renderModelOption)}
                              </>
                            )}
                            {paidProviderModels.length > 0 && (
                              <>
                                <div
                                  className={`model-tier-heading${freeProviderModels.length ? " is-separated" : ""}`}
                                >
                                  {t("paidModels")}
                                </div>
                                {paidProviderModels.map(renderModelOption)}
                              </>
                            )}
                          </div>
                        )}
                      </>
                    ) : (
                      <div
                        className="model-provider-list"
                        aria-label={t("aiProviders")}
                      >
                        {providerStatuses
                          .filter((status) => !HIDDEN_PROVIDERS.has(status.provider))
                          .map((status) => (
                          <button
                            type="button"
                            className="model-provider-row"
                            key={status.provider}
                            disabled={!status.configured}
                            onClick={() => {
                              setSelectedProvider(status.provider);
                              setModelSearch("");
                            }}
                          >
                            <span
                              className={`provider-mark provider-${status.provider}`}
                              aria-hidden="true"
                            >
                              {providerNames[status.provider].slice(0, 1)}
                            </span>
                            <span className="model-provider-copy">
                              <strong>{providerNames[status.provider]}</strong>
                              {status.configured && (
                                <small>
                                  {status.modelCount} {t("availableModels")}
                                </small>
                              )}
                            </span>
                            <span
                              className={`model-provider-status${status.configured ? " is-configured" : ""}`}
                            >
                              {status.configured
                                ? t("keyConfigured")
                                : t("notConfigured")}
                            </span>
                            <ChevronRight size={14} aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
            <div
              className="response-mode-selector"
              ref={responseModeSelectorRef}
            >
              <button
                type="button"
                className="response-mode-trigger"
                aria-label={`${t("responseMode")}: ${responseModeShortLabel}`}
                aria-haspopup="dialog"
                aria-expanded={isResponseModeMenuOpen}
                title={t("responseModeHint")}
                onClick={() => {
                  const shouldOpen = !isResponseModeMenuOpen;
                  setIsModelMenuOpen(false);
                  setSelectedProvider(null);
                  setModelSearch("");
                  setIsResponseModeMenuOpen(shouldOpen);
                }}
              >
                <Brain size={14} aria-hidden="true" />
                <span>{responseModeShortLabel}</span>
                <ChevronDown size={12} aria-hidden="true" />
              </button>
              {isResponseModeMenuOpen && (
                <div
                  className="response-mode-menu"
                  role="dialog"
                  aria-label={t("responseMode")}
                >
                  <div className="response-mode-menu-heading">
                    <Brain size={16} aria-hidden="true" />
                    <div>
                      <strong>{t("responseMode")}</strong>
                      <small>{t("responseModeHint")}</small>
                    </div>
                  </div>
                  <div
                    className="response-mode-option-list"
                    role="listbox"
                    aria-label={t("responseMode")}
                  >
                    {RESPONSE_MODE_OPTIONS.map((option) => {
                      const isSelected = responseMode === option.value;
                      return (
                        <button
                          type="button"
                          className={`response-mode-option${isSelected ? " is-selected" : ""}`}
                          key={option.value}
                          role="option"
                          aria-selected={isSelected}
                          onClick={() => {
                            onResponseModeChange(option.value);
                            setIsResponseModeMenuOpen(false);
                          }}
                        >
                          <span className="response-mode-option-icon">
                            <Sparkles size={14} aria-hidden="true" />
                          </span>
                          <span className="response-mode-option-copy">
                            <strong>{t(option.labelKey)}</strong>
                            <small>{t(option.descriptionKey)}</small>
                          </span>
                          {isSelected && (
                            <Check size={15} aria-hidden="true" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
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
                disabled={!hasContent || isProcessingAttachments}
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-all duration-200 ${
                  hasContent && !isProcessingAttachments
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

function ContextUsageSummary({
  selectedModel,
  contextUsage,
}: {
  selectedModel: AIModelOption | undefined;
  contextUsage: ContextUsage | null;
}) {
  const { t } = useLanguage();
  const usedTokens = contextUsage?.usedTokens ?? 0;
  const contextLimit = contextUsage?.contextLimit ?? 0;
  const isMeasured = Boolean(
    selectedModel &&
      contextUsage &&
      contextUsage.modelId === selectedModel.id &&
      Number.isSafeInteger(usedTokens) &&
      usedTokens >= 0 &&
      Number.isSafeInteger(contextLimit) &&
      contextLimit > 0 &&
      Number.isSafeInteger(selectedModel.contextLimit) &&
      selectedModel.contextLimit > 0
  );
  const usedPercent = isMeasured
    ? Math.min(100, Math.round((usedTokens / contextLimit) * 100))
    : 0;

  return (
    <div
      className={`model-context-usage${isMeasured ? "" : " is-unmeasured"}`}
      aria-label={t("contextUsage")}
      aria-live="polite"
    >
      <div className="model-context-usage-heading">
        <strong>{t("contextUsage")}</strong>
        {isMeasured ? (
          <span>
            {usedTokens.toLocaleString()} / {contextLimit.toLocaleString()}{" "}
            {t("contextTokens")}
          </span>
        ) : (
          <span>{t("usageNotAvailable")}</span>
        )}
      </div>
      {isMeasured && (
        <div className="model-context-usage-meter">
          <div
            className="model-context-usage-track"
            role="progressbar"
            aria-label={t("contextUsage")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={usedPercent}
          >
            <span
              className="model-context-usage-fill"
              style={{ width: `${usedPercent}%` }}
            />
          </div>
          <span>{usedPercent}%</span>
        </div>
      )}
    </div>
  );
}
