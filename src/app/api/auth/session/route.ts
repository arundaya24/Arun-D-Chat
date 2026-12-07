import { NextResponse } from "next/server";
import { isEmailDeliveryConfigured } from "@/lib/auth/email";
import { isGoogleOAuthConfigured } from "@/lib/auth/google-oauth";
import {
  getRequestSession,
  refreshPersistentUserCookies,
} from "@/lib/auth/session";
import { AuthSessionResponse } from "@/types";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const session = await getRequestSession(request);
  const googleOAuthEnabled = isGoogleOAuthConfigured();
  const emailDeliveryConfigured = isEmailDeliveryConfigured();

  if (!session) {
    const payload: AuthSessionResponse = {
      authenticated: false,
      mode: null,
      user: null,
      guest: null,
      googleOAuthEnabled,
      emailDeliveryConfigured,
    };
    return NextResponse.json(payload, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  if (session.mode === "guest") {
    const payload: AuthSessionResponse = {
      authenticated: true,
      mode: "guest",
      user: null,
      guest: {
        guestId: session.guestId,
        displayName: session.displayName,
      },
      googleOAuthEnabled,
      emailDeliveryConfigured,
    };
    return NextResponse.json(payload, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  const payload: AuthSessionResponse = {
    authenticated: true,
    mode: "user",
    user: session.user,
    guest: null,
    googleOAuthEnabled,
    emailDeliveryConfigured,
  };
  const response = NextResponse.json(payload, {
    headers: { "Cache-Control": "no-store" },
  });
  // Sliding refresh so logged-in users stay signed in across refreshes & restarts
  refreshPersistentUserCookies(response, request);
  return response;
}
