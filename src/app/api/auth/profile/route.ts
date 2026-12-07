import { NextResponse } from "next/server";
import {
  attachGuestSessionCookie,
  requireRequestSession,
  verifySameOrigin,
} from "@/lib/auth/session";
import { toPublicAuthUser, updateUserRecord } from "@/lib/auth/store";
import { sanitizeUnicode } from "@/lib/utils";

export const runtime = "nodejs";

export async function PATCH(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan lintas asal ditolak." },
      { status: 403 }
    );
  }

  const auth = await requireRequestSession(request);
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => ({}));
  const displayName =
    typeof body.displayName === "string"
      ? sanitizeUnicode(body.displayName).trim()
      : "";

  if (!displayName || displayName.length > 40) {
    return NextResponse.json(
      { error: "Nama tampilan harus antara 1 sampai 40 karakter." },
      { status: 400 }
    );
  }

  if (auth.session.mode === "guest") {
    const response = NextResponse.json(
      {
        mode: "guest",
        guest: {
          guestId: auth.session.guestId,
          displayName,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
    attachGuestSessionCookie(response, request, {
      guestId: auth.session.guestId,
      displayName,
    });
    return response;
  }

  const updated = await updateUserRecord(auth.session.userId, {
    display_name: displayName,
  });
  if (!updated) {
    return NextResponse.json(
      { error: "Akun tidak ditemukan." },
      { status: 404 }
    );
  }

  return NextResponse.json(
    {
      mode: "user",
      user: toPublicAuthUser(updated),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
