import { NextResponse } from "next/server";
import { searchUserConversations } from "@/lib/chat/database";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get("userId") || "user_default_01";
  const query = searchParams.get("q") || "";

  if (query.length > 200) {
    return NextResponse.json(
      { error: "Kata pencarian maksimal 200 karakter." },
      { status: 400 }
    );
  }

  try {
    const results = await searchUserConversations(userId, query);
    return NextResponse.json({ results });
  } catch (error) {
    console.error("Gagal mencari riwayat percakapan:", error);
    return NextResponse.json(
      { error: "Gagal mencari riwayat percakapan." },
      { status: 500 }
    );
  }
}
