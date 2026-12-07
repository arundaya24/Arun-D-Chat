import { NextResponse } from "next/server";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";
import { generateEmbedding, isEmbeddingConfigured } from "@/lib/ai/provider";
import { loadAISettings } from "@/lib/ai/settings";
import {
  getAISettingsScopeFromSession,
  requireRequestSession,
  verifySameOrigin,
} from "@/lib/auth/session";
import { localMemoriesStore } from "@/lib/memory/store";

export async function GET(req: Request) {
  const auth = await requireRequestSession(req);
  if (!auth.ok) return auth.response;

  if (auth.session.mode === "guest") {
    return NextResponse.json({ memories: [], storage: "guest" });
  }

  const userId = auth.session.userId;

  try {
    if (!isSupabaseConfigured()) {
      return NextResponse.json({
        memories: localMemoriesStore.getMemories(userId),
        storage: "local",
      });
    }

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return NextResponse.json({
        memories: localMemoriesStore.getMemories(userId),
        storage: "local",
      });
    }

    const { data, error } = await supabase
      .from("memories")
      .select("id, user_id, content, category, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });

    if (error) {
      console.warn(
        "Gagal membaca memori dari Supabase, beralih ke lokal:",
        error.message
      );
      return NextResponse.json({
        memories: localMemoriesStore.getMemories(userId),
        storage: "local",
      });
    }

    return NextResponse.json({ memories: data || [], storage: "supabase" });
  } catch (err: any) {
    console.warn("Peringatan pada GET /api/memories:", err.message);
    return NextResponse.json({
      memories: localMemoriesStore.getMemories(userId),
      storage: "local",
    });
  }
}

export async function POST(req: Request) {
  if (!verifySameOrigin(req)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const auth = await requireRequestSession(req);
  if (!auth.ok) return auth.response;

  if (auth.session.mode === "guest") {
    return NextResponse.json(
      {
        error:
          "Memori permanen hanya tersedia untuk akun yang sudah login.",
      },
      { status: 403 }
    );
  }

  const userId = auth.session.userId;

  try {
    const body = await req.json();
    const { content, category = "general" } = body;

    if (!content || typeof content !== "string" || content.trim().length === 0) {
      return NextResponse.json(
        { error: "Konten memori tidak boleh kosong." },
        { status: 400 }
      );
    }

    const validCategories = [
      "preference",
      "fact",
      "profile",
      "goal",
      "work",
      "general",
    ] as const;
    const resolvedCategory = validCategories.includes(category as any)
      ? category
      : "general";

    const settings = await loadAISettings(
      getAISettingsScopeFromSession(auth.session)
    );

    if (isSupabaseConfigured() && (await isEmbeddingConfigured(settings))) {
      const supabase = getSupabaseAdmin();
      if (supabase) {
        try {
          const embedding = await generateEmbedding(content.trim(), settings);

          const { data, error } = await supabase
            .from("memories")
            .insert({
              user_id: userId,
              content: content.trim(),
              category: resolvedCategory,
              embedding,
            })
            .select()
            .single();

          if (!error && data) {
            return NextResponse.json(
              { memory: data, storage: "supabase" },
              { status: 201 }
            );
          }
          console.warn(
            "Gagal menyimpan ke Supabase, menyimpan ke fallback lokal:",
            error?.message
          );
        } catch (dbErr: any) {
          console.warn("Error saat embedding/insert Supabase:", dbErr.message);
        }
      }
    }

    const localMemory = localMemoriesStore.addMemory({
      user_id: userId,
      content: content.trim(),
      category: resolvedCategory,
    });

    return NextResponse.json(
      {
        memory: localMemory,
        storage: "local",
        message: "Memori disimpan pada penyimpanan lokal sementara.",
      },
      { status: 201 }
    );
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  if (!verifySameOrigin(req)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const auth = await requireRequestSession(req);
  if (!auth.ok) return auth.response;

  if (auth.session.mode === "guest") {
    return NextResponse.json({ success: true });
  }

  const userId = auth.session.userId;

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    const all = searchParams.get("all");

    if (all === "true" || all === "1") {
      localMemoriesStore.clearMemories(userId);

      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin();
        if (supabase) {
          const { error } = await supabase
            .from("memories")
            .delete()
            .eq("user_id", userId);
          if (error) {
            console.warn("Gagal mereset memori Supabase:", error.message);
          }
        }
      }

      return NextResponse.json({
        success: true,
        message: "Seluruh memori pengguna berhasil direset.",
      });
    }

    if (!id) {
      return NextResponse.json(
        { error: "Parameter ID memori wajib disertakan." },
        { status: 400 }
      );
    }

    const deletedLocal = localMemoriesStore.deleteMemory(id, userId);

    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin();
      if (supabase) {
        const { error } = await supabase
          .from("memories")
          .delete()
          .eq("id", id)
          .eq("user_id", userId);
        if (error) {
          console.warn("Gagal menghapus memori dari database:", error.message);
        }
      }
    } else if (!deletedLocal) {
      return NextResponse.json(
        { error: "Memori tidak ditemukan atau tidak dimiliki oleh akun ini." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Memori berhasil dihapus.",
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
