"use client";

import React, { useState, useMemo, useEffect } from "react";
import {
  Brain,
  Clock3,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { ChatSession } from "@/types";
import { useLanguage } from "./LanguageProvider";

interface SidebarProps {
  chats: ChatSession[];
  activeChatId: string | null;
  onSelectChat: (chatId: string) => void;
  onNewChat: () => void;
  onDeleteChat: (chatId: string) => void;
  onOpenChatSearch: () => void;
  onOpenMemoryModal: () => void;
  isOpen: boolean;
  onToggleSidebar: () => void;
  memoryCount: number;
  sidebarWidth: number;
  onResizeStart: (e: React.PointerEvent) => void;
}

interface ChatGroup {
  title: string;
  chats: ChatSession[];
}

export function Sidebar({
  chats,
  activeChatId,
  onSelectChat,
  onNewChat,
  onDeleteChat,
  onOpenChatSearch,
  onOpenMemoryModal,
  isOpen,
  onToggleSidebar,
  memoryCount,
  sidebarWidth,
  onResizeStart,
}: SidebarProps) {
  const { t } = useLanguage();
  const [filterQuery, setFilterQuery] = useState("");
  const [showRecentAfterOpen, setShowRecentAfterOpen] = useState(false);
  const [isRecentPopupOpen, setIsRecentPopupOpen] = useState(false);
  const historyListRef = React.useRef<HTMLDivElement>(null);
  const touchStartRef = React.useRef<{ x: number; y: number } | null>(null);
  const closedControlsRef = React.useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onToggleSidebar();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onToggleSidebar]);

  useEffect(() => {
    if (!isOpen) return;
    if (showRecentAfterOpen) {
      historyListRef.current?.scrollTo({ top: 0 });
      historyListRef.current?.focus();
      setShowRecentAfterOpen(false);
    }
  }, [isOpen, showRecentAfterOpen]);

  useEffect(() => {
    if (!isRecentPopupOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !closedControlsRef.current?.contains(event.target)
      ) {
        setIsRecentPopupOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsRecentPopupOpen(false);
    };

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isRecentPopupOpen]);

  const filteredChats = useMemo(() => {
    if (!filterQuery.trim()) return chats;
    const q = filterQuery.toLowerCase();
    return chats.filter((chat) => chat.title.toLowerCase().includes(q));
  }, [chats, filterQuery]);

  const groupedChats = useMemo<ChatGroup[]>(() => {
    const now = new Date();
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    ).getTime();
    const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
    const startOf7Days = startOfToday - 7 * 24 * 60 * 60 * 1000;

    const today: ChatSession[] = [];
    const yesterday: ChatSession[] = [];
    const previous7Days: ChatSession[] = [];
    const older: ChatSession[] = [];

    for (const chat of filteredChats) {
      const time = new Date(chat.updated_at || chat.created_at).getTime();
      if (time >= startOfToday) {
        today.push(chat);
      } else if (time >= startOfYesterday) {
        yesterday.push(chat);
      } else if (time >= startOf7Days) {
        previous7Days.push(chat);
      } else {
        older.push(chat);
      }
    }

    const groups: ChatGroup[] = [];
    if (today.length > 0) groups.push({ title: t("today"), chats: today });
    if (yesterday.length > 0) groups.push({ title: t("yesterday"), chats: yesterday });
    if (previous7Days.length > 0)
      groups.push({ title: t("last7Days"), chats: previous7Days });
    if (older.length > 0) groups.push({ title: t("older"), chats: older });

    return groups;
  }, [filteredChats, t]);

  const recentChats = useMemo(() => {
    const fiveDaysAgo = Date.now() - 5 * 24 * 60 * 60 * 1000;
    return chats
      .filter((chat) => {
        const updatedAt = new Date(
          chat.updated_at || chat.created_at
        ).getTime();
        return Number.isFinite(updatedAt) && updatedAt >= fiveDaysAgo;
      })
      .sort(
        (a, b) =>
          new Date(b.updated_at || b.created_at).getTime() -
          new Date(a.updated_at || a.created_at).getTime()
      );
  }, [chats]);

  return (
    <>
      {isOpen && (
        <button
          type="button"
          onClick={onToggleSidebar}
          className="sidebar-backdrop"
          aria-label={t("closeNavigation")}
        />
      )}

      <aside
        className={`sidebar${isOpen ? " is-open" : " is-closed"}`}
        style={{ "--sidebar-width": `${sidebarWidth}px` } as React.CSSProperties}
        onTouchStart={(event) => {
          const touch = event.changedTouches[0];
          touchStartRef.current = { x: touch.clientX, y: touch.clientY };
        }}
        onTouchEnd={(event) => {
          const start = touchStartRef.current;
          const touch = event.changedTouches[0];
          touchStartRef.current = null;
          if (
            start &&
            start.x - touch.clientX > 80 &&
            Math.abs(start.y - touch.clientY) < 60
          ) {
            onToggleSidebar();
          }
        }}
      >
        <div
          className="sidebar-resizer"
          onPointerDown={onResizeStart}
          title={t("resizeSidebar") || "Geser untuk mengubah lebar sidebar"}
        />
        <div className="sidebar-top">
          <div className="brand-row">
            <div className="brand-mark" aria-hidden="true">
              <svg
                viewBox="0 0 30 30"
                width="22"
                height="22"
                fill="none"
                aria-hidden="true"
              >
                <g
                  stroke="currentColor"
                  strokeWidth="1.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity=".76"
                >
                  <path d="M6.5 24 15 5l8.5 19M10.8 15 15 18.5 19.2 15M6.5 24l8.5-5.5 8.5 5.5" />
                </g>
                <g fill="currentColor">
                  <circle cx="15" cy="5" r="2" />
                  <circle cx="10.8" cy="15" r="1.7" />
                  <circle cx="19.2" cy="15" r="1.7" />
                  <circle cx="15" cy="18.5" r="1.7" />
                  <circle cx="6.5" cy="24" r="2" />
                  <circle cx="23.5" cy="24" r="2" />
                </g>
              </svg>
            </div>
            <span className="brand-name">Arun-D&apos;Chat</span>
            <button
              type="button"
              onClick={onToggleSidebar}
              className="sidebar-close active:scale-95"
              aria-label={t("closeSidebar")}
              title={t("closeSidebar")}
            >
              <PanelLeftClose size={18} />
            </button>
          </div>

          <button
            type="button"
            onClick={onNewChat}
            className="sidebar-new-chat active:scale-95"
          >
            <span className="sidebar-new-chat-label">
              <Plus size={16} />
              {t("newChat")}
            </span>
            <span className="new-chat-shortcut">N</span>
          </button>
        </div>

        <div className="sidebar-history">
          <div className="sidebar-heading">
            <span>{t("conversations")}</span>
            <span className="mono-label">
              {String(chats.length).padStart(2, "0")}
            </span>
          </div>

          <div className="history-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              value={filterQuery}
              onChange={(event) => setFilterQuery(event.target.value)}
              placeholder={t("searchConversations")}
              aria-label={t("searchConversations")}
            />
            {filterQuery && (
              <button
                type="button"
                className="history-search-clear"
                onClick={() => setFilterQuery("")}
                aria-label={t("clearSearch")}
                title={t("clearSearch")}
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>

          {groupedChats.length === 0 ? (
            <div className="history-empty">
              {filterQuery
                ? t("noMatchingConversations")
                : t("historyEmpty")}
            </div>
          ) : (
            <div
              ref={historyListRef}
              className="history-list"
              tabIndex={-1}
              aria-label={t("recentChats")}
            >
              {groupedChats.map((group) => (
                <div key={group.title} className="history-group">
                  <div className="history-group-title">{group.title}</div>
                  {group.chats.map((chat) => {
                    const isActive = chat.id === activeChatId;
                    return (
                      <div
                        key={chat.id}
                        className={`history-entry${isActive ? " is-active" : ""}`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectChat(chat.id)}
                          className="history-select active:scale-[0.99]"
                          aria-current={isActive ? "page" : undefined}
                        >
                          <MessageSquare size={14} aria-hidden="true" />
                          <span className="history-title">{chat.title}</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteChat(chat.id);
                          }}
                          className="history-delete active:scale-95"
                          title={t("deleteConversation")}
                          aria-label={`${t("deleteConversation")}: ${chat.title}`}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="sidebar-bottom">
          <button
            type="button"
            onClick={onOpenMemoryModal}
            className="memory-action active:scale-95"
          >
            <span className="memory-action-label">
              <Brain size={15} />
              {t("manageMemory")}
            </span>
            <span className="memory-count">{memoryCount}</span>
          </button>
        </div>
      </aside>

      {!isOpen && (
        <div className="sidebar-closed-controls" ref={closedControlsRef}>
          <button
            type="button"
            className="sidebar-closed-button"
            onClick={() => {
              setIsRecentPopupOpen(false);
              onToggleSidebar();
            }}
            aria-label={t("openSidebar")}
            title={t("openSidebar")}
          >
            <PanelLeftOpen size={18} aria-hidden="true" />
          </button>
          <div className="sidebar-closed-shortcuts">
            <button
              type="button"
              className="sidebar-closed-button"
              onClick={() => {
                setIsRecentPopupOpen(false);
                onNewChat();
              }}
              aria-label={t("newChat")}
              title={t("newChat")}
            >
              <Plus size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="sidebar-closed-button"
              onClick={() => {
                setIsRecentPopupOpen(false);
                onOpenChatSearch();
              }}
              aria-label={t("searchConversations")}
              title={t("searchConversations")}
            >
              <Search size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="sidebar-closed-button"
              onClick={() => {
                setIsRecentPopupOpen((open) => !open);
              }}
              aria-label={t("recentChats")}
              title={t("recentChats")}
              aria-expanded={isRecentPopupOpen}
              aria-haspopup="dialog"
            >
              <Clock3 size={17} aria-hidden="true" />
            </button>
          </div>
          {isRecentPopupOpen && (
            <section
              className="sidebar-recent-popover"
              role="dialog"
              aria-label={t("recentsTitle")}
            >
              <h2 className="sidebar-recent-heading">{t("recentsTitle")}</h2>
              <div className="sidebar-recent-list">
                {recentChats.length === 0 ? (
                  <p className="sidebar-recent-empty">{t("noRecentChats")}</p>
                ) : (
                  recentChats.map((chat) => (
                    <button
                      type="button"
                      key={chat.id}
                      className="sidebar-recent-item"
                      title={chat.title}
                      onClick={() => {
                        setIsRecentPopupOpen(false);
                        onSelectChat(chat.id);
                      }}
                    >
                      {chat.title}
                    </button>
                  ))
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </>
  );
}
