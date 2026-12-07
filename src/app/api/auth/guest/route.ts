import { NextResponse } from "next/server";
import {
  attachGuestSessionCookie,
  clearAllAuthCookies,
  verifySameOrigin,
} from "@/lib/auth/session";
import { sanitizeUnicode } from "@/lib/utils";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const rawName =
    typeof body.displayName === "string"
      ? sanitizeUnicode(body.displayName).trim().slice(0, 40)
      : "";

  const response = NextResponse.json(
    { success: true },
    { headers: { "Cache-Control": "no-store" } }
  );
  await clearAllAuthCookies(response, request);
  const guest = attachGuestSessionCookie(response, request, {
    displayName: rawName || "Tamu",
  });

  const finalResponse = NextResponse.json(
    {
      authenticated: true,
      mode: "guest",
      guest,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
  // Copy set-cookie headers from response
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() === "set-cookie") {
      finalResponse.headers.append("Set-Cookie", value);
    }
  });
  return finalResponse;
}
