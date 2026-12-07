import { NextResponse } from "next/server";
import { clearGuestAISettings } from "@/lib/ai/settings";
import {
  clearAllAuthCookies,
  getRequestSession,
  verifySameOrigin,
} from "@/lib/auth/session";
import { deleteAllUserSessions } from "@/lib/auth/store";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const session = await getRequestSession(request);

  if (session?.mode === "guest") {
    clearGuestAISettings(session.guestId);
  } else if (session?.mode === "user" && body?.allDevices === true) {
    await deleteAllUserSessions(session.userId).catch(() => {});
  }

  const response = NextResponse.json(
    { success: true },
    { headers: { "Cache-Control": "no-store" } }
  );
  await clearAllAuthCookies(response, request);
  return response;
}
