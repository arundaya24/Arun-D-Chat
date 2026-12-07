import { NextResponse } from "next/server";
import { getClientIp, requireRequestSession } from "@/lib/auth/session";
import { searchUserConversations } from "@/lib/chat/database";
import { checkRateLimit } from "@/lib/rate-limit";

export async function GET(req: Request) {
  const auth = await requireRequestSession(req);
  if (!auth.ok) return auth.response;

  const ip = getClientIp(req);
  if (!checkRateLimit(`chats-search:${auth.session.userId}:${ip}`, 45, 60 * 1000).allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak permintaan pencarian." },
      { status: 429 }
    );
  }

  if (auth.session.mode === "guest") {
    return NextResponse.json({ results: [] });
  }

  const { searchParams } = new URL(req.url);
  const query = searchParams.get("q") || "";

  if (query.length > 200) {
    return NextResponse.json(
      { error: "Kata pencarian maksimal 200 karakter." },
      { status: 400 }
    );
  }

  try {
    const results = await searchUserConversations(auth.session.userId, query);
    return NextResponse.json({ results });
  } catch (error) {
    console.error("Gagal mencari riwayat percakapan:", error);
    return NextResponse.json(
      { error: "Gagal mencari riwayat percakapan." },
      { status: 500 }
    );
  }
}
