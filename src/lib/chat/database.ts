import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";
import { localChatsStore } from "@/lib/chat/store";
import {
  appendImageAttachments,
  extractImageAttachments,
  stripAllMessageAttachments,
} from "@/lib/chat/attachments";
import {
  appendDocumentAttachments,
  extractDocumentAttachments,
} from "@/lib/chat/documents";
import { sanitizeUnicode } from "@/lib/utils";
import {
  ChatMessage,
  ChatModelPreference,
  ChatSearchResult,
  ChatSession,
} from "@/types";

export async function fetchUserConversations(
  userId: string = "user_default_01"
): Promise<ChatSession[]> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const [conversationsResult, chatsResult] = await Promise.all([
        supabase
          .from("conversations")
          .select("id, user_id, title, created_at, updated_at")
          .eq("user_id", userId)
          .order("updated_at", { ascending: false }),
        supabase
          .from("chats")
          .select("id, user_id, title, created_at, updated_at")
          .eq("user_id", userId)
          .order("updated_at", { ascending: false }),
      ]);

      if (conversationsResult.error && chatsResult.error) {
        throw new Error(
          "Gagal membaca riwayat chat dari penyimpanan persisten."
        );
      }

      const conversations = new Map<string, ChatSession>();
      for (const chat of [
        ...(conversationsResult.data || []),
        ...(chatsResult.data || []),
      ]) {
        const existing = conversations.get(chat.id);
        if (
          !existing ||
          new Date(chat.updated_at).getTime() >
            new Date(existing.updated_at).getTime()
        ) {
          conversations.set(chat.id, chat);
        }
      }
      return Array.from(conversations.values()).sort(
        (a, b) =>
          new Date(b.updated_at).getTime() -
          new Date(a.updated_at).getTime()
      );
    }
  }

  if (process.env.VERCEL) {
    throw new Error(
      "Supabase harus dikonfigurasi agar riwayat chat tersimpan permanen di Vercel."
    );
  }

  return localChatsStore.getConversations(userId);
}

export async function createNewConversation(payload: {
  id?: string;
  user_id: string;
  title: string;
}): Promise<ChatSession> {
  const local = localChatsStore.createConversation(payload);

  const supabase = isSupabaseConfigured() ? getSupabaseAdmin() : null;
  if (!supabase) {
    if (process.env.VERCEL) {
      throw new Error(
        "Supabase harus dikonfigurasi agar riwayat chat tersimpan permanen di Vercel."
      );
    }
    return local;
  }

  const { data, error } = await supabase
    .from("conversations")
    .insert({
      id: local.id,
      user_id: local.user_id,
      title: local.title,
      created_at: local.created_at,
      updated_at: local.updated_at,
    })
    .select()
    .maybeSingle();
  if (!error && data) return data;

  const { data: fallbackData, error: fallbackError } = await supabase
    .from("chats")
    .insert({
      id: local.id,
      user_id: local.user_id,
      title: local.title,
      created_at: local.created_at,
      updated_at: local.updated_at,
    })
    .select()
    .maybeSingle();

  if (!fallbackError && fallbackData) return fallbackData;
  if (process.env.VERCEL) {
    throw new Error(
      `Gagal menyimpan chat secara permanen: ${
        fallbackError?.message || error?.message || "database tidak tersedia"
      }`
    );
  }
  return local;
}

export async function fetchConversationById(
  id: string
): Promise<ChatSession | null> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data: convData, error: convError } = await supabase
        .from("conversations")
        .select("id, user_id, title, created_at, updated_at")
        .eq("id", id)
        .maybeSingle();
      if (!convError && convData) return convData;

      const { data: chatData, error: chatError } = await supabase
        .from("chats")
        .select("id, user_id, title, created_at, updated_at")
        .eq("id", id)
        .maybeSingle();
      if (!chatError && chatData) return chatData;

      if (convError && chatError && process.env.VERCEL) {
        throw new Error(
          "Gagal membaca percakapan dari penyimpanan persisten."
        );
      }
    } else if (process.env.VERCEL) {
      throw new Error(
        "Supabase tidak tersedia untuk membaca percakapan di Vercel."
      );
    }
  } else if (process.env.VERCEL) {
    throw new Error(
      "Supabase harus dikonfigurasi agar riwayat chat dapat dibaca di Vercel."
    );
  }

  return localChatsStore.getConversation(id);
}

export async function updateConversationTitle(
  id: string,
  title: string
): Promise<boolean> {
  localChatsStore.updateConversation(id, { title });

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const now = new Date().toISOString();
      try {
        const { error: convErr } = await supabase
          .from("conversations")
          .update({ title, updated_at: now })
          .eq("id", id);

        if (convErr) {
          await supabase
            .from("chats")
            .update({ title, updated_at: now })
            .eq("id", id);
        }
        return true;
      } catch (err) {}
    }
  }

  return true;
}

export async function deleteConversationRecord(id: string): Promise<boolean> {
  localChatsStore.deleteConversation(id);

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      try {
        await supabase
          .from("conversation_model_preferences")
          .delete()
          .eq("conversation_id", id);
        await supabase.from("conversations").delete().eq("id", id);
        await supabase.from("chats").delete().eq("id", id);
        await supabase.from("messages").delete().eq("conversation_id", id);
        await supabase.from("messages").delete().eq("chat_id", id);
      } catch (err) {}
    }
  }

  return true;
}

export async function deleteAllConversationRecords(
  userId: string = "user_default_01"
): Promise<number> {
  const supabase = isSupabaseConfigured() ? getSupabaseAdmin() : null;
  if (supabase) {
    const { data: conversations, error: conversationsError } = await supabase
      .from("conversations")
      .select("id")
      .eq("user_id", userId);
    if (conversationsError) throw conversationsError;

    const { data: chats, error: chatsError } = await supabase
      .from("chats")
      .select("id")
      .eq("user_id", userId);
    if (chatsError) throw chatsError;

    const conversationIds = (conversations || []).map(({ id }) => id);
    const chatIds = (chats || []).map(({ id }) => id);
    const allIds = Array.from(new Set([...conversationIds, ...chatIds]));

    if (conversationIds.length > 0) {
      const { error } = await supabase
        .from("messages")
        .delete()
        .in("conversation_id", conversationIds);
      if (error) throw error;
    }

    if (chatIds.length > 0) {
      const { error } = await supabase
        .from("messages")
        .delete()
        .in("chat_id", chatIds);
      if (error) throw error;
    }

    if (allIds.length > 0) {
      const { error: preferencesError } = await supabase
        .from("conversation_model_preferences")
        .delete()
        .in("conversation_id", allIds);
      if (preferencesError) throw preferencesError;
    }

    if (conversationIds.length > 0) {
      const { error } = await supabase
        .from("conversations")
        .delete()
        .in("id", conversationIds);
      if (error) throw error;
    }

    if (chatIds.length > 0) {
      const { error } = await supabase.from("chats").delete().in("id", chatIds);
      if (error) throw error;
    }
  }

  return localChatsStore.deleteAllConversations(userId);
}

export async function fetchConversationMessages(
  conversationId: string
): Promise<ChatMessage[]> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data: messageData, error: messageError } = await supabase
        .from("messages")
        .select("id, role, content, created_at")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true });

      if (!messageError && messageData?.length) {
        return messageData.map((message) => ({
          id: message.id,
          conversation_id: conversationId,
          role: message.role,
          content: message.content,
          created_at: message.created_at,
        }));
      }

      const { data: legacyData, error: legacyError } = await supabase
        .from("messages")
        .select("id, role, content, created_at")
        .eq("chat_id", conversationId)
        .order("created_at", { ascending: true });

      if (!legacyError && legacyData?.length) {
        return legacyData.map((message) => ({
          id: message.id,
          conversation_id: conversationId,
          role: message.role,
          content: message.content,
          created_at: message.created_at,
        }));
      }

      if (messageError && legacyError && process.env.VERCEL) {
        throw new Error(
          "Gagal membaca pesan dari penyimpanan persisten."
        );
      }

      if (process.env.VERCEL) return [];
    } else if (process.env.VERCEL) {
      throw new Error(
        "Supabase tidak tersedia untuk membaca pesan chat di Vercel."
      );
    }
  } else if (process.env.VERCEL) {
    throw new Error(
      "Supabase harus dikonfigurasi agar riwayat chat dapat dibaca di Vercel."
    );
  }

  return localChatsStore.getMessages(conversationId);
}

export async function searchUserConversations(
  userId: string,
  rawQuery: string
): Promise<ChatSearchResult[]> {
  const localChats = localChatsStore.getConversations(userId);
  const remoteChats = await fetchUserConversations(userId);
  const chatsById = new Map(localChats.map((chat) => [chat.id, chat]));
  for (const chat of remoteChats) {
    chatsById.set(chat.id, chat);
  }

  const chats = Array.from(chatsById.values()).sort(
    (a, b) =>
      new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
  );
  const query = rawQuery.trim();
  if (!query) {
    return chats.slice(0, 8).map((chat) => ({ chat, snippet: null }));
  }

  const normalizedQuery = query.toLocaleLowerCase();
  const matchingMessages = new Map<string, string>();
  const recordMatchingMessage = (
    conversationId: string | null,
    chatId: string | null,
    content: string
  ) => {
    const id = conversationId || chatId;
    if (!id || matchingMessages.has(id)) return;
    const text = stripAllMessageAttachments(content).replace(/\s+/g, " ").trim();
    if (text.toLocaleLowerCase().includes(normalizedQuery)) {
      matchingMessages.set(id, text);
    }
  };

  const supabase = isSupabaseConfigured() ? getSupabaseAdmin() : null;
  const chatIds = chats.map((chat) => chat.id);
  if (supabase && chatIds.length > 0) {
    const escapedQuery = query.replace(/[\\%_]/g, "\\$&");
    const pattern = `%${escapedQuery}%`;
    const idChunks: string[][] = [];
    for (let i = 0; i < chatIds.length; i += 100) {
      idChunks.push(chatIds.slice(i, i + 100));
    }

    const messageQueries = idChunks.flatMap((ids) => [
      supabase
        .from("messages")
        .select("conversation_id, chat_id, content")
        .in("conversation_id", ids)
        .ilike("content", pattern)
        .order("created_at", { ascending: false })
        .limit(500),
      supabase
        .from("messages")
        .select("conversation_id, chat_id, content")
        .in("chat_id", ids)
        .ilike("content", pattern)
        .order("created_at", { ascending: false })
        .limit(500),
    ]);

    const messageResponses = await Promise.all(messageQueries);
    for (const response of messageResponses) {
      if (response.error) {
        console.warn("Pencarian pesan Supabase dilewati:", response.error.message);
        continue;
      }
      for (const message of response.data || []) {
        recordMatchingMessage(
          message.conversation_id,
          message.chat_id,
          message.content
        );
      }
    }
  }

  for (const chat of chats) {
    for (const message of localChatsStore.getMessages(chat.id)) {
      recordMatchingMessage(
        message.conversation_id,
        message.chat_id || null,
        message.content
      );
    }
  }

  return chats
    .map((chat) => {
      if (chat.title.toLocaleLowerCase().includes(normalizedQuery)) {
        return { chat, snippet: null };
      }
      const content = matchingMessages.get(chat.id);
      if (!content) return null;

      const matchIndex = content.toLocaleLowerCase().indexOf(normalizedQuery);
      const start = Math.max(0, matchIndex - 48);
      const end = Math.min(content.length, matchIndex + query.length + 72);
      const snippet = `${start > 0 ? "…" : ""}${content.slice(start, end)}${
        end < content.length ? "…" : ""
      }`;
      return { chat, snippet };
    })
    .filter((result): result is ChatSearchResult => result !== null)
    .slice(0, 50);
}

export async function persistChatMessagesPair(
  conversationId: string,
  userContent: string,
  assistantContent: string
): Promise<void> {
  const safeUserContent = sanitizeUnicode(userContent);
  const safeAssistantContent = sanitizeUnicode(assistantContent);

  const supabase = isSupabaseConfigured() ? getSupabaseAdmin() : null;
  if (!supabase && process.env.VERCEL) {
    throw new Error(
      "Supabase harus dikonfigurasi agar pesan chat tersimpan permanen di Vercel."
    );
  }

  if (supabase) {
    const { error: messageError } = await supabase.from("messages").insert([
      {
        conversation_id: conversationId,
        role: "user",
        content: safeUserContent,
      },
      {
        conversation_id: conversationId,
        role: "assistant",
        content: safeAssistantContent,
      },
    ]);

    if (messageError) {
      const { error: legacyError } = await supabase.from("messages").insert([
        {
          chat_id: conversationId,
          role: "user",
          content: safeUserContent,
        },
        {
          chat_id: conversationId,
          role: "assistant",
          content: safeAssistantContent,
        },
      ]);
      if (legacyError) {
        throw new Error(
          `Gagal menyimpan pesan chat: ${legacyError.message}`
        );
      }
    }

    const now = new Date().toISOString();
    const { error: conversationError } = await supabase
      .from("conversations")
      .update({ updated_at: now })
      .eq("id", conversationId);
    if (conversationError) {
      const { error: legacyConversationError } = await supabase
        .from("chats")
        .update({ updated_at: now })
        .eq("id", conversationId);
      if (legacyConversationError) {
        console.warn(
          "Gagal memperbarui waktu percakapan:",
          legacyConversationError.message
        );
      }
    }
  }

  localChatsStore.addMessage({
    conversation_id: conversationId,
    role: "user",
    content: safeUserContent,
  });
  localChatsStore.addMessage({
    conversation_id: conversationId,
    role: "assistant",
    content: safeAssistantContent,
  });
}

export async function replaceConversationUserMessage(
  conversationId: string,
  messageIndex: number,
  expectedContent: string,
  content: string
): Promise<ChatMessage | null> {
  const messages = await fetchConversationMessages(conversationId);
  const target = messages[messageIndex];
  if (
    !target ||
    target.role !== "user" ||
    (target.content.trim() !== expectedContent.trim() &&
      stripAllMessageAttachments(target.content).trim() !==
        stripAllMessageAttachments(expectedContent).trim())
  ) {
    return null;
  }

  const existingImages = extractImageAttachments(target.content).attachments;
  const existingDocuments = extractDocumentAttachments(target.content).documents;
  const cleanUpdatedText = stripAllMessageAttachments(content).trim();
  let nextStoredContent =
    existingImages.length > 0
      ? appendImageAttachments(cleanUpdatedText, existingImages)
      : cleanUpdatedText;
  if (existingDocuments.length > 0) {
    nextStoredContent = appendDocumentAttachments(
      nextStoredContent,
      existingDocuments
    );
  }

  const laterIds = messages
    .slice(messageIndex + 1)
    .map((message) => message.id);
  const supabase = isSupabaseConfigured() ? getSupabaseAdmin() : null;

  if (supabase) {
    const { error: updateError } = await supabase
      .from("messages")
      .update({ content: nextStoredContent })
      .eq("id", target.id);

    if (updateError) {
      throw updateError;
    }

    if (laterIds.length > 0) {
      const { error: deleteError } = await supabase
        .from("messages")
        .delete()
        .in("id", laterIds);

      if (deleteError) {
        const { error: rollbackError } = await supabase
          .from("messages")
          .update({ content: target.content })
          .eq("id", target.id);
        if (rollbackError) {
          console.error("Gagal memulihkan pesan setelah pemangkasan gagal:", rollbackError);
        }
        throw deleteError;
      }
    }
  }

  const localMessage = localChatsStore.replaceMessageAndTruncate(
    conversationId,
    messageIndex,
    nextStoredContent
  );
  if (!localMessage && !supabase) {
    return null;
  }

  return { ...target, content: nextStoredContent };
}

export async function persistChatAssistantMessage(
  conversationId: string,
  content: string
): Promise<void> {
  const safeContent = sanitizeUnicode(content);

  localChatsStore.addMessage({
    conversation_id: conversationId,
    role: "assistant",
    content: safeContent,
  });

  const supabase = isSupabaseConfigured() ? getSupabaseAdmin() : null;
  if (!supabase) return;

  const { error: messageError } = await supabase.from("messages").insert({
    conversation_id: conversationId,
    role: "assistant",
    content: safeContent,
  });

  if (messageError) {
    const { error: legacyError } = await supabase.from("messages").insert({
      chat_id: conversationId,
      role: "assistant",
      content: safeContent,
    });
    if (legacyError) {
      throw legacyError;
    }
  }

  const now = new Date().toISOString();
  const { error: conversationError } = await supabase
    .from("conversations")
    .update({ updated_at: now })
    .eq("id", conversationId);
  if (conversationError) {
    const { error: legacyConversationError } = await supabase
      .from("chats")
      .update({ updated_at: now })
      .eq("id", conversationId);
    if (legacyConversationError) {
      console.error("Gagal memperbarui waktu percakapan:", legacyConversationError);
    }
  }
}

const EMPTY_MODEL_PREFERENCE: ChatModelPreference = {
  modelId: null,
  usedTokens: null,
  contextLimit: null,
  usageModelId: null,
};

export async function fetchConversationModelPreference(
  conversationId: string
): Promise<ChatModelPreference> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from("conversation_model_preferences")
          .select("model_id, context_tokens, context_limit, usage_model_id")
          .eq("conversation_id", conversationId)
          .maybeSingle();
        if (error) {
          console.warn(
            "Gagal memuat model percakapan Supabase; memakai fallback lokal:",
            error.message
          );
        } else if (data) {
          return {
            modelId: data.model_id,
            usedTokens: data.context_tokens,
            contextLimit: data.context_limit,
            usageModelId: data.usage_model_id,
          };
        }
      } catch (err) {
        console.warn(
          "Kesalahan memuat preferensi model Supabase:",
          err instanceof Error ? err.message : "unknown"
        );
      }
    }
  }
  return localChatsStore.getModelPreference(conversationId) || {
    ...EMPTY_MODEL_PREFERENCE,
  };
}

export async function saveConversationModelPreference(
  conversationId: string,
  preference: ChatModelPreference
): Promise<void> {
  localChatsStore.setModelPreference(conversationId, preference);

  if (!isSupabaseConfigured()) return;
  const supabase = getSupabaseAdmin();
  if (!supabase) return;

  try {
    const { error } = await supabase
      .from("conversation_model_preferences")
      .upsert(
        {
          conversation_id: conversationId,
          model_id: preference.modelId,
          context_tokens: preference.usedTokens,
          context_limit: preference.contextLimit,
          usage_model_id: preference.usageModelId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "conversation_id" }
      );
    if (error) {
      console.warn(
        "Gagal menyimpan model percakapan Supabase:",
        error.message
      );
    }
  } catch (err) {
    console.warn(
      "Kesalahan menyimpan preferensi model Supabase:",
      err instanceof Error ? err.message : "unknown"
    );
  }
}
