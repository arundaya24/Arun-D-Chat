import { NextResponse } from "next/server";
import { clearGuestAISettings } from "@/lib/ai/settings";
import {
  clearAllAuthCookies,
  getRequestSession,
  verifySameOrigin,
} from "@/lib/auth/session";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }

  const session = await getRequestSession(request);
  if (session?.mode === "guest") {
    clearGuestAISettings(session.guestId);
    const response = NextResponse.json(
      { cleaned: true },
      { headers: { "Cache-Control": "no-store" } }
    );
    await clearAllAuthCookies(response, request);
    return response;
  }

  return NextResponse.json(
    { cleaned: false },
    { headers: { "Cache-Control": "no-store" } }
  );
}
