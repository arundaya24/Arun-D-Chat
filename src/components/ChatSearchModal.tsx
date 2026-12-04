"use client";

import React, { useEffect, useRef, useState } from "react";
import { MessageCircle, Search, X } from "lucide-react";
import type { ChatSearchResult } from "@/types";
import { useLanguage } from "./LanguageProvider";

interface ChatSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectChat: (chatId: string) => void;
}

export function ChatSearchModal({
  isOpen,
  onClose,
  onSelectChat,
}: ChatSearchModalProps) {
  const { t } = useLanguage();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ChatSearchResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    inputRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setQuery("");
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;

    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setIsLoading(true);
      setErrorMessage(null);

      try {
        const params = new URLSearchParams({
          userId: "user_default_01",
          q: query,
        });
        const response = await fetch(`/api/chats/search?${params}`, {
          signal: controller.signal,
        });
        const data = (await response.json().catch(() => ({}))) as {
          results?: ChatSearchResult[];
          error?: string;
        };
        if (!response.ok) {
          throw new Error(data.error || t("chatSearchFailed"));
        }
        setResults(Array.isArray(data.results) ? data.results : []);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("Gagal mencari chat:", error);
        setErrorMessage(t("chatSearchFailed"));
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }, query.trim() ? 250 : 0);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [isOpen, query, t]);

  if (!isOpen) return null;

  const handleClose = () => {
    setQuery("");
    onClose();
  };

  return (
    <div
      className="chat-search-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      <section
        className="chat-search-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("searchConversations")}
      >
        <div className="chat-search-field">
          <Search size={17} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("chatSearchPlaceholder")}
            aria-label={t("chatSearchPlaceholder")}
            autoComplete="off"
            maxLength={200}
          />
          <button
            type="button"
            className="chat-search-clear"
            onClick={() => (query ? setQuery("") : handleClose())}
            aria-label={query ? t("clearSearch") : t("close")}
            title={query ? t("clearSearch") : t("close")}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="chat-search-results-heading">
          {query.trim() ? t("searchResults") : t("recentChats")}
        </div>

        <div className="chat-search-results" role="list">
          {isLoading ? (
            <div className="chat-search-status" role="status">
              {t("searchingChats")}
            </div>
          ) : errorMessage ? (
            <div className="chat-search-status is-error" role="alert">
              {errorMessage}
            </div>
          ) : results.length === 0 ? (
            <div className="chat-search-status">
              {query.trim() ? t("noSearchResults") : t("historyEmpty")}
            </div>
          ) : (
            results.map(({ chat, snippet }) => (
              <div key={chat.id} role="listitem">
                <button
                  type="button"
                  className="chat-search-result"
                  onClick={() => {
                    onSelectChat(chat.id);
                    handleClose();
                  }}
                >
                  <MessageCircle size={15} aria-hidden="true" />
                  <span className="chat-search-result-copy">
                    <span className="chat-search-result-title">{chat.title}</span>
                    {snippet && (
                      <span className="chat-search-result-snippet">
                        {snippet}
                      </span>
                    )}
                  </span>
                </button>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
