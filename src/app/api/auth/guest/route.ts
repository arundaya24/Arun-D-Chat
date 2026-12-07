import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import {
  attachGuestSessionCookie,
  clearAllAuthCookies,
  getClientIp,
  verifySameOrigin,
} from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/rate-limit";
import { sanitizeUnicode } from "@/lib/utils";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  const ip = getClientIp(request);
  if (!checkRateLimit(`auth-guest:${ip}`, 25, 10 * 60 * 1000).allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak permintaan sesi tamu. Coba lagi sebentar." },
      { status: 429, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const body = await request.json().catch(() => ({}));
    const rawName =
      typeof body.displayName === "string"
        ? sanitizeUnicode(body.displayName).trim().slice(0, 40)
        : "";
    const guestId = `guest_${randomUUID()}`;
    const displayName = rawName || "Tamu";

    const response = NextResponse.json(
      {
        authenticated: true,
        mode: "guest",
        guest: { guestId, displayName },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
    await clearAllAuthCookies(response, request);
    attachGuestSessionCookie(response, request, { guestId, displayName });
    return response;
  } catch (error) {
    console.error(
      "Gagal membuat sesi tamu:",
      error instanceof Error ? error.message : "unknown"
    );
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal memulai sesi Mode Tamu.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
