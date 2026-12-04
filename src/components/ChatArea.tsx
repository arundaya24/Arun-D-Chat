"use client";
/* eslint-disable @next/next/no-img-element */

import React, {
  useCallback,
  useRef,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import { Message } from "ai";
import {
  Sparkles,
  MessageSquare,
  User,
  Copy,
  Check,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Globe,
  Pencil,
  RotateCcw,
  MessageCircle,
  Lightbulb,
  ListChecks,
  Search,
  ChevronDown,
  ChevronUp,
  X,
} from "lucide-react";
import { MarkdownRenderer, sanitizeHref } from "./MarkdownRenderer";
import { useLanguage } from "./LanguageProvider";
import { extractWebSearchSources } from "@/lib/web/search-common";
import {
  ChatImageAttachment,
  extractImageAttachments,
  formatFileSize,
  parseValidatedImageAttachment,
} from "@/lib/chat/attachments";
import {
  extractDocumentAttachments,
} from "@/lib/chat/documents";
import type { ChatDocumentAttachment } from "@/lib/chat/documents";
import { sanitizeUnicode } from "@/lib/utils";

interface ChatAreaProps {
  messages: Message[];
  displayName: string;
  isLoading: boolean;
  isSearchingWeb?: boolean;
  isMessagesLoading?: boolean;
  activeChatId?: string | null;
  onSendPreset: (text: string) => void;
  onReload: () => void;
  onEditMessage: (
    messageIndex: number,
    originalContent: string,
    editedContent: string
  ) => Promise<void>;
  onShowScrollToLatestChange: (show: boolean) => void;
  scrollToLatestRef: React.MutableRefObject<() => void>;
  errorMessage?: string | null;
  onDismissError?: () => void;
}

export const ChatArea = React.memo(function ChatArea({
  messages,
  displayName,
  isLoading,
  isSearchingWeb = false,
  isMessagesLoading,
  activeChatId,
  onSendPreset,
  onReload,
  onEditMessage,
  onShowScrollToLatestChange,
  scrollToLatestRef,
  errorMessage,
  onDismissError,
}: ChatAreaProps) {
  const { t } = useLanguage();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const lastShowScrollRef = useRef(false);
  const prevMessagesLengthRef = useRef(messages.length);
  const prevActiveChatIdRef = useRef<string | null>(activeChatId || null);
  const isSwitchingChatRef = useRef(false);
  const [lightboxImage, setLightboxImage] = useState<{
    src: string;
    name: string;
  } | null>(null);
  const [documentPreview, setDocumentPreview] =
    useState<ChatDocumentAttachment | null>(null);
  const [editingMessageIndex, setEditingMessageIndex] = useState<number | null>(
    null
  );
  const [editText, setEditText] = useState("");
  const [pendingEditIndex, setPendingEditIndex] = useState<number | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const notifyScrollToLatest = useCallback(
    (show: boolean) => {
      if (lastShowScrollRef.current !== show) {
        lastShowScrollRef.current = show;
        onShowScrollToLatestChange(show);
      }
    },
    [onShowScrollToLatestChange]
  );

  const scrollToBottom = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    container.scrollTop = container.scrollHeight;
    isNearBottomRef.current = true;
    notifyScrollToLatest(false);
  }, [notifyScrollToLatest]);

  useEffect(() => {
    scrollToLatestRef.current = scrollToBottom;
    return () => {
      scrollToLatestRef.current = () => {};
    };
  }, [scrollToBottom, scrollToLatestRef]);

  useEffect(() => {
    setEditingMessageIndex(null);
    setPendingEditIndex(null);
    setEditError(null);
    setLightboxImage(null);
    setDocumentPreview(null);
  }, [activeChatId]);

  useEffect(() => {
    if (!lightboxImage && !documentPreview) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setLightboxImage(null);
        setDocumentPreview(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [documentPreview, lightboxImage]);

  const handleScroll = () => {
    if (!scrollContainerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef.current;
    const distanceToBottom = scrollHeight - scrollTop - clientHeight;
    isNearBottomRef.current = distanceToBottom < 100;
    notifyScrollToLatest(
      distanceToBottom >= 100 && messages.length > 0 && !isMessagesLoading
    );
  };

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const chatChanged = activeChatId !== prevActiveChatIdRef.current;
    if (chatChanged) {
      prevActiveChatIdRef.current = activeChatId || null;
      isSwitchingChatRef.current = true;
    }

    if (isMessagesLoading) {
      return;
    }

    if (chatChanged || isSwitchingChatRef.current) {
      container.scrollTop = container.scrollHeight;
      isNearBottomRef.current = true;
      prevMessagesLengthRef.current = messages.length;

      const rafId = requestAnimationFrame(() => {
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop =
            scrollContainerRef.current.scrollHeight;
        }
        isNearBottomRef.current = true;
        notifyScrollToLatest(false);
        isSwitchingChatRef.current = false;
      });

      return () => cancelAnimationFrame(rafId);
    }
  }, [activeChatId, isMessagesLoading, messages.length, notifyScrollToLatest]);

  useEffect(() => {
    if (isMessagesLoading || isSwitchingChatRef.current) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    const isNewMessage = messages.length > prevMessagesLengthRef.current;
    prevMessagesLengthRef.current = messages.length;

    if (isNewMessage && messages[messages.length - 1]?.role === "user") {
      scrollToBottom();
    } else if (isNearBottomRef.current) {
      scrollToBottom();
    }
  }, [messages, isMessagesLoading, scrollToBottom]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const stack = container.querySelector(".message-stack");
    if (!stack) return;

    const observer = new ResizeObserver(() => {
      if (
        scrollContainerRef.current &&
        (isSwitchingChatRef.current || isNearBottomRef.current)
      ) {
        scrollContainerRef.current.scrollTop =
          scrollContainerRef.current.scrollHeight;
      }
    });

    observer.observe(stack);
    return () => observer.disconnect();
  }, [activeChatId, isMessagesLoading]);

  const saveEditedMessage = async (
    messageIndex: number,
    originalContent: string
  ) => {
    const updatedContent = editText.trim();
    if (!updatedContent || pendingEditIndex !== null) return;

    setPendingEditIndex(messageIndex);
    setEditError(null);
    try {
      await onEditMessage(messageIndex, originalContent, updatedContent);
      setEditingMessageIndex(null);
      setEditText("");
      requestAnimationFrame(scrollToBottom);
    } catch (error) {
      setEditError(
        error instanceof Error ? error.message : t("editMessageFailed")
      );
    } finally {
      setPendingEditIndex(null);
    }
  };

  const errorNotice = errorMessage && (
    <div role="alert" className="chat-error-banner">
      <span>{errorMessage}</span>
      {onDismissError && (
        <button
          type="button"
          onClick={onDismissError}
          className="chat-error-dismiss active:scale-95"
        >
          {t("close")}
        </button>
      )}
    </div>
  );

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleScroll}
      className="chat-scroll"
    >
      {messages.length === 0 && isMessagesLoading ? (
        <div className="chat-loading-placeholder">
          <div className="chat-loading-spinner" />
          <span className="chat-loading-text">{t("loadingConversation")}</span>
        </div>
      ) : messages.length === 0 ? (
        <EmptyStateScreen onSendPreset={onSendPreset} />
      ) : (
        <div className="message-stack">
          {messages.map((message, index) => {
            const isUser = message.role === "user";
            const searchMetadata = isUser
              ? { content: message.content, sources: [] }
              : extractWebSearchSources(message.content);
            const docMetadata = isUser
              ? extractDocumentAttachments(searchMetadata.content)
              : { content: searchMetadata.content, documents: [] };
            const imageMetadata = isUser
              ? extractImageAttachmentsAndLive(message, docMetadata.content)
              : { content: docMetadata.content, attachments: [] };
            const visibleContent = sanitizeUnicode(imageMetadata.content);
            const messageAttachments = imageMetadata.attachments;
            const messageDocuments = docMetadata.documents;
            const hasVisibleBody =
              editingMessageIndex === index ||
              visibleContent.trim().length > 0;
            const isLastAssistant =
              !isUser && index === messages.length - 1;

            if (
              !hasVisibleBody &&
              messageAttachments.length === 0 &&
              messageDocuments.length === 0 &&
              searchMetadata.sources.length === 0
            ) {
              return null;
            }

            return (
              <div
                key={message.id ? `${message.id}` : `${activeChatId}-${index}-${message.role}`}
                className={`message-row${isUser ? " is-user" : " is-assistant"}`}
              >
                <div className="message-profile">
                  <div
                    className={`message-mark${isUser ? " is-user" : " is-assistant"}`}
                    aria-hidden="true"
                  >
                    {isUser ? <User size={15} /> : <Sparkles size={15} />}
                  </div>
                  <div className="message-author">
                    <span>{isUser ? displayName : "Arun-D'Chat"}</span>
                  </div>
                </div>

                <div
                  className={`message-main${
                    editingMessageIndex === index ? " is-editing" : ""
                  }`}
                >
                  {isUser && messageAttachments.length > 0 && (
                    <div
                      className={`message-attachments${
                        messageAttachments.length === 1 ? " is-single" : ""
                      }`}
                    >
                      {messageAttachments.map((attachment) => (
                        <button
                          key={attachment.id}
                          type="button"
                          onClick={() =>
                            setLightboxImage({
                              src: attachment.dataUrl,
                              name: attachment.name,
                            })
                          }
                          className="message-attachment-button"
                          title={attachment.name}
                        >
                          <img
                            src={attachment.dataUrl}
                            alt={attachment.name || t("uploadedImageAlt")}
                            className="message-attachment-image"
                          />
                        </button>
                      ))}
                    </div>
                  )}

                  {isUser && messageDocuments.length > 0 && (
                    <div
                      className="message-document-list"
                      aria-label={t("documentPreview")}
                    >
                      {messageDocuments.map((doc) => {
                        const isSheet =
                          doc.format === "xlsx" || doc.format === "csv";
                        return (
                          <button
                            type="button"
                            key={doc.id}
                            className="message-document-chip"
                            title={doc.warning || doc.name}
                            aria-label={`${t("openDocument")}: ${doc.name}`}
                            onClick={() => setDocumentPreview(doc)}
                          >
                            <span
                              className={`composer-document-icon is-${doc.format}`}
                              aria-hidden="true"
                            >
                              {isSheet ? (
                                <FileSpreadsheet size={15} />
                              ) : (
                                <FileText size={15} />
                              )}
                            </span>
                            <span className="message-document-copy">
                              <span className="message-document-name">
                                {doc.name}
                              </span>
                              <span className="message-document-meta">
                                {doc.format.toUpperCase()} •{" "}
                                {formatFileSize(doc.size)}
                                {doc.unitLabel ? ` • ${doc.unitLabel}` : ""}
                              </span>
                            </span>
                            <ExternalLink size={13} aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {hasVisibleBody && (
                    <div
                      className={`message-content${isUser ? " is-user" : ""}${
                        editingMessageIndex === index ? " is-editing" : ""
                      }`}
                    >
                      {isUser && editingMessageIndex === index ? (
                        <div className="message-edit-form">
                          <textarea
                            autoFocus
                            value={editText}
                            onChange={(event) => setEditText(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Escape") {
                                setEditingMessageIndex(null);
                                setEditError(null);
                              } else if (
                                event.key === "Enter" &&
                                (event.metaKey || event.ctrlKey)
                              ) {
                                event.preventDefault();
                                void saveEditedMessage(index, message.content);
                              }
                            }}
                            placeholder={t("editMessagePlaceholder")}
                            aria-label={t("editMessage")}
                            disabled={pendingEditIndex === index}
                            className="message-edit-textarea"
                          />
                          {editError && (
                            <p className="message-edit-error" role="alert">
                              {editError}
                            </p>
                          )}
                          <div className="message-edit-actions">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMessageIndex(null);
                                setEditError(null);
                              }}
                              disabled={pendingEditIndex === index}
                              className="message-edit-button active:scale-95"
                            >
                              {t("cancel")}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void saveEditedMessage(index, message.content)
                              }
                              disabled={
                                pendingEditIndex === index || !editText.trim()
                              }
                              className="message-edit-button is-primary active:scale-95"
                            >
                              {pendingEditIndex === index
                                ? t("saving")
                                : t("saveMessageEdit")}
                            </button>
                          </div>
                        </div>
                      ) : isUser ? (
                        visibleContent
                      ) : (
                        <MarkdownRenderer content={visibleContent} />
                      )}
                    </div>
                  )}

                  {!isUser && searchMetadata.sources.length > 0 && (
                    <WebSourcesSection
                      sources={searchMetadata.sources}
                      label={t("webSources")}
                      publishedLabel={t("published")}
                    />
                  )}

                  {isUser &&
                    editingMessageIndex !== index &&
                    !isLoading &&
                    !isMessagesLoading && (
                      <div className="message-actions is-user">
                        <CopyMessageButton content={visibleContent} />
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMessageIndex(index);
                            setEditText(visibleContent);
                            setEditError(null);
                          }}
                          className="edit-message-button active:scale-95"
                          title={t("editMessage")}
                          aria-label={t("editMessage")}
                        >
                          <Pencil size={13} />
                          <span>{t("editMessage")}</span>
                        </button>
                      </div>
                    )}

                  {!isUser && (
                    <div className="message-actions">
                      <CopyMessageButton content={visibleContent} />
                      {isLastAssistant && !isLoading && (
                        <button
                          type="button"
                          onClick={onReload}
                          className="regenerate-button active:scale-95"
                          title={t("regenerateResponse")}
                          aria-label={t("regenerateResponse")}
                        >
                          <RotateCcw size={13} />
                          <span>{t("regenerateResponse")}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {(isLoading || isSearchingWeb || errorMessage) && (
            <div className="message-row is-assistant">
              <div className="message-profile">
                <div className="message-mark is-assistant">
                  <Sparkles size={15} />
                </div>
                <div className="message-author">
                  <span>Arun-D&apos;Chat</span>
                </div>
              </div>
              <div className="message-main">
                {isSearchingWeb && (
                  <div
                    className="web-search-status"
                    role="status"
                    aria-live="polite"
                  >
                    <Search size={15} aria-hidden="true" />
                    <span>{t("searchingWeb")}</span>
                    <span className="web-search-spinner" aria-hidden="true" />
                  </div>
                )}
                {isLoading && (
                  <div className="typing-indicator">
                    <div className="typing-bars" aria-hidden="true">
                      <span></span>
                      <span></span>
                      <span></span>
                    </div>
                    <span className="font-mono text-[11px]">
                      {hasTrailingUserDocuments(messages)
                        ? t("analyzingDocuments")
                        : hasTrailingUserImages(messages)
                          ? t("analyzingImages")
                          : t("processingResponse")}
                    </span>
                  </div>
                )}
                {errorNotice}
              </div>
            </div>
          )}

        </div>
      )}
      {messages.length === 0 && errorNotice}

      {lightboxImage && (
        <div
          className="image-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.name || t("uploadedImageAlt")}
          onClick={() => setLightboxImage(null)}
        >
          <button
            type="button"
            className="image-lightbox-close"
            onClick={() => setLightboxImage(null)}
            aria-label={t("closeImagePreview")}
          >
            <X size={18} />
          </button>
          <img
            src={lightboxImage.src}
            alt={lightboxImage.name || t("uploadedImageAlt")}
            className="image-lightbox-img"
            onClick={(event) => event.stopPropagation()}
          />
        </div>
      )}

      {documentPreview && (
        <div
          className="document-preview-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`${t("documentPreview")}: ${documentPreview.name}`}
          onClick={() => setDocumentPreview(null)}
        >
          <section
            className="document-preview-dialog"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="document-preview-header">
              <div className="document-preview-heading">
                <span
                  className={`composer-document-icon is-${documentPreview.format}`}
                  aria-hidden="true"
                >
                  {documentPreview.format === "xlsx" ||
                  documentPreview.format === "csv" ? (
                    <FileSpreadsheet size={17} />
                  ) : (
                    <FileText size={17} />
                  )}
                </span>
                <div className="document-preview-title">
                  <strong>{documentPreview.name}</strong>
                  <span>
                    {documentPreview.format.toUpperCase()} •{" "}
                    {formatFileSize(documentPreview.size)} •{" "}
                    {documentPreview.totalChunks} {t("documentChunksLabel")}
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="document-preview-close"
                onClick={() => setDocumentPreview(null)}
                aria-label={t("closeDocumentPreview")}
              >
                <X size={18} />
              </button>
            </header>
            <p className="document-preview-notice">
              {t("documentTextPreviewNotice")}
            </p>
            {documentPreview.warning && (
              <p className="document-preview-warning">
                {documentPreview.warning}
              </p>
            )}
            {documentPreview.truncated && (
              <p className="document-preview-warning">
                {t("documentPreviewTruncated")}
              </p>
            )}
            <div className="document-preview-content">
              {documentPreview.chunks.map((chunk) => (
                <section
                  key={`${documentPreview.id}-${chunk.index}`}
                  className="document-preview-chunk"
                >
                  <h3>
                    {chunk.section} • {chunk.index + 1}/
                    {documentPreview.totalChunks}
                  </h3>
                  <pre>{chunk.content}</pre>
                </section>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
});

function extractImageAttachmentsAndLive(
  message: Message,
  rawContent: string
): { content: string; attachments: ChatImageAttachment[] } {
  const { content, attachments: embedded } = extractImageAttachments(rawContent);
  const liveAttachments = Array.isArray(message.experimental_attachments)
    ? message.experimental_attachments
        .map((att, idx) =>
          parseValidatedImageAttachment({
            id: `live_${idx}`,
            name: att.name,
            contentType: att.contentType,
            url: att.url,
          })
        )
        .filter((att): att is ChatImageAttachment => att !== null)
    : [];

  const merged: ChatImageAttachment[] = [];
  const seen = new Set<string>();
  for (const item of [...liveAttachments, ...embedded]) {
    if (!seen.has(item.dataUrl)) {
      seen.add(item.dataUrl);
      merged.push(item);
    }
  }
  return { content, attachments: merged };
}

function hasTrailingUserImages(messages: Message[]): boolean {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === "user") {
      return (
        extractImageAttachmentsAndLive(messages[i], messages[i].content)
          .attachments.length > 0
      );
    }
  }
  return false;
}

function hasTrailingUserDocuments(messages: Message[]): boolean {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === "user") {
      return (
        extractDocumentAttachments(messages[i].content).documents.length > 0
      );
    }
  }
  return false;
}

function formatSourceHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "");
  } catch {
    return rawUrl;
  }
}

function WebSourcesSection({
  sources,
  label,
  publishedLabel,
}: {
  sources: Array<{
    title: string;
    url: string;
    snippet: string;
    publishedDate?: string;
  }>;
  label: string;
  publishedLabel: string;
}) {
  const [expanded, setExpanded] = useState(false);

  const validSources = sources
    .map((source) => {
      const safeUrl = sanitizeHref(source.url);
      if (!safeUrl) return null;
      return {
        ...source,
        safeUrl,
        host: formatSourceHost(safeUrl),
        cleanTitle: sanitizeUnicode(source.title),
        cleanSnippet: sanitizeUnicode(source.snippet),
        cleanDate: source.publishedDate
          ? sanitizeUnicode(source.publishedDate)
          : undefined,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  if (validSources.length === 0) return null;

  return (
    <section className="web-sources" aria-label={label}>
      <div className="web-sources-header">
        <span className="web-sources-badge">
          <Globe size={12} aria-hidden="true" />
          <span>{label}</span>
          <span className="web-sources-count">{validSources.length}</span>
        </span>
        <button
          type="button"
          className="web-sources-toggle"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
        >
          {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>
      </div>

      <div className="web-sources-chips">
        {validSources.map((source, idx) => (
          <a
            key={`${source.safeUrl}-${idx}`}
            className="web-source-chip"
            href={source.safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={`${source.cleanTitle}\n${source.safeUrl}`}
          >
            <span className="web-source-chip-domain">
              <span className="web-source-chip-avatar" aria-hidden="true">
                {source.host.charAt(0).toUpperCase()}
              </span>
              <span className="web-source-chip-host">{source.host}</span>
              <ExternalLink
                size={11}
                className="web-source-chip-arrow"
                aria-hidden="true"
              />
            </span>
            <span className="web-source-chip-title">{source.cleanTitle}</span>
          </a>
        ))}
      </div>

      {expanded && (
        <ol className="web-sources-list">
          {validSources.map((source, idx) => (
            <li
              className="web-source-card"
              key={`${source.safeUrl}-detail-${idx}`}
            >
              <a
                className="web-source-link"
                href={source.safeUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>{source.cleanTitle}</span>
                <ExternalLink size={12} aria-hidden="true" />
              </a>
              <span className="web-source-url">{source.safeUrl}</span>
              {source.cleanDate && (
                <span className="web-source-date">
                  {publishedLabel}: {source.cleanDate}
                </span>
              )}
              <p className="web-source-snippet">{source.cleanSnippet}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function CopyMessageButton({ content }: { content: string }) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Gagal menyalin pesan:", err);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="copy-message-button active:scale-95"
      title={copied ? t("copied") : t("copyMessage")}
      aria-label={copied ? t("copied") : t("copyMessage")}
    >
      {copied ? <Check size={13} /> : <Copy size={13} />}
    </button>
  );
}

function EmptyStateScreen({
  onSendPreset,
}: {
  onSendPreset: (text: string) => void;
}) {
  const { t } = useLanguage();
  const presets = [
    {
      title: t("presetCasualTitle"),
      desc: t("presetCasualDescription"),
      icon: <MessageCircle size={15} className="suggestion-icon" />,
      prompt: t("presetCasualPrompt"),
    },
    {
      title: t("presetIdeasTitle"),
      desc: t("presetIdeasDescription"),
      icon: <Lightbulb size={15} className="suggestion-icon" />,
      prompt: t("presetIdeasPrompt"),
    },
    {
      title: t("presetTasksTitle"),
      desc: t("presetTasksDescription"),
      icon: <ListChecks size={15} className="suggestion-icon" />,
      prompt: t("presetTasksPrompt"),
    },
  ];

  return (
    <div className="empty-state">
      <div className="empty-hero">
        <div className="empty-mark" aria-hidden="true">
          <MessageSquare size={16} />
        </div>

        <h1 className="empty-heading not-italic">
          {t("welcomeHeading")}
        </h1>
        <p className="empty-description not-italic">
          {t("welcomeDescription")}
        </p>
      </div>

      <div className="suggestion-grid">
        {presets.map((item, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => onSendPreset(item.prompt)}
            className="suggestion-card not-italic active:scale-[0.98]"
          >
            <div className="suggestion-topline">
              <span className="suggestion-title not-italic">{item.title}</span>
              {item.icon}
            </div>
            <p className="suggestion-description not-italic">{item.desc}</p>
          </button>
        ))}
      </div>
    </div>
  );
}
