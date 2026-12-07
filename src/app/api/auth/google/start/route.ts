import { NextResponse } from "next/server";
import { encryptAuthBlob } from "@/lib/auth/crypto";
import {
  buildGoogleAuthorizationUrl,
  createPkcePair,
  getGoogleRedirectUri,
  isGoogleOAuthConfigured,
  resolveAppOrigin,
} from "@/lib/auth/google-oauth";
import {
  getRequestSession,
  GOOGLE_OAUTH_COOKIE,
  isSecureRequest,
} from "@/lib/auth/session";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const origin = resolveAppOrigin(request);
  const { searchParams } = new URL(request.url);
  const intent = searchParams.get("intent") === "link" ? "link" : "login";

  if (!isGoogleOAuthConfigured()) {
    const redirectUrl = new URL("/", origin);
    redirectUrl.searchParams.set(
      "authError",
      "Login Google OAuth belum dikonfigurasi (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET). Anda tetap dapat menggunakan email Google + password + verifikasi 6 digit."
    );
    return NextResponse.redirect(redirectUrl);
  }

  let linkingUserId: string | null = null;
  if (intent === "link") {
    const session = await getRequestSession(request);
    if (!session || session.mode !== "user") {
      const redirectUrl = new URL("/", origin);
      redirectUrl.searchParams.set(
        "authError",
        "Silakan login terlebih dahulu untuk menghubungkan akun Google."
      );
      return NextResponse.redirect(redirectUrl);
    }
    linkingUserId = session.userId;
  }

  const { codeVerifier, codeChallenge, state } = createPkcePair();
  const redirectUri = getGoogleRedirectUri(request);
  const authUrl = buildGoogleAuthorizationUrl({
    redirectUri,
    state,
    codeChallenge,
  });

  const encryptedState = encryptAuthBlob(
    {
      state,
      codeVerifier,
      intent,
      linkingUserId,
      createdAt: Date.now(),
    },
    "google-oauth-state:v1"
  );

  const response = NextResponse.redirect(authUrl);
  response.cookies.set(GOOGLE_OAUTH_COOKIE, encryptedState, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(request),
    path: "/",
    maxAge: 600,
  });
  return response;
}
