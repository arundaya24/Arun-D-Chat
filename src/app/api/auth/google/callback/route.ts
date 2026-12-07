import { NextResponse } from "next/server";
import {
  decryptAuthBlob,
  encryptAuthBlob,
  generateSixDigitOtp,
  hashOtpCode,
  maskEmailAddress,
} from "@/lib/auth/crypto";
import {
  EmailDeliveryConfigError,
  sendVerificationOtpEmail,
} from "@/lib/auth/email";
import {
  exchangeGoogleCodeForProfile,
  getGoogleRedirectUri,
  resolveAppOrigin,
} from "@/lib/auth/google-oauth";
import {
  attachOtpStateCookie,
  attachUserSessionCookie,
  getRequestSession,
  GOOGLE_OAUTH_COOKIE,
  isSecureRequest,
  mergeUserRecord,
  parseCookieHeader,
} from "@/lib/auth/session";
import {
  createOtpChallenge,
  findUserByEmail,
  findUserByGoogleSub,
  updateUserRecord,
} from "@/lib/auth/store";

export const runtime = "nodejs";

const OTP_TTL_MS = 10 * 60 * 1000;

export async function GET(request: Request) {
  const origin = resolveAppOrigin(request);
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code") || "";
  const returnedState = searchParams.get("state") || "";
  const oauthError = searchParams.get("error");

  const clearCookie = (res: NextResponse) => {
    res.cookies.set(GOOGLE_OAUTH_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: isSecureRequest(request),
      path: "/",
      maxAge: 0,
    });
    return res;
  };

  const redirectWithError = (message: string) => {
    const url = new URL("/", origin);
    url.searchParams.set("authError", message);
    return clearCookie(NextResponse.redirect(url));
  };

  if (oauthError) {
    return redirectWithError("Autentikasi Google dibatalkan atau gagal.");
  }

  const cookies = parseCookieHeader(request.headers.get("cookie"));
  const rawStateCookie = cookies[GOOGLE_OAUTH_COOKIE];
  if (!code || !returnedState || !rawStateCookie) {
    return redirectWithError("Sesi otorisasi Google tidak valid atau kedaluwarsa.");
  }

  let savedState: {
    state: string;
    codeVerifier: string;
    intent: "login" | "link";
    linkingUserId: string | null;
    createdAt: number;
  };
  try {
    savedState = decryptAuthBlob(rawStateCookie, "google-oauth-state:v1");
  } catch {
    return redirectWithError("State keamanan Google OAuth tidak valid.");
  }

  if (
    savedState.state !== returnedState ||
    Date.now() - savedState.createdAt > 10 * 60 * 1000
  ) {
    return redirectWithError("State keamanan Google OAuth kedaluwarsa. Coba lagi.");
  }

  try {
    const profile = await exchangeGoogleCodeForProfile({
      code,
      codeVerifier: savedState.codeVerifier,
      redirectUri: getGoogleRedirectUri(request),
    });

    if (savedState.intent === "link") {
      const session = await getRequestSession(request);
      if (
        !session ||
        session.mode !== "user" ||
        session.userId !== savedState.linkingUserId
      ) {
        return redirectWithError("Sesi pengguna berubah saat menautkan akun Google.");
      }

      const existingSub = await findUserByGoogleSub(profile.sub);
      if (existingSub && existingSub.id !== session.userId) {
        return redirectWithError("Akun Google ini sudah terhubung dengan akun lain.");
      }

      const existingEmail = await findUserByEmail(profile.email);
      if (existingEmail && existingEmail.id !== session.userId) {
        return redirectWithError("Email Google ini sudah digunakan akun lain.");
      }

      const oauthLinkChanges = {
        email: profile.email,
        google_sub: profile.sub,
        google_email: profile.email,
        google_avatar_url: profile.picture,
        email_verified: true,
      };
      const linkedUser = mergeUserRecord(
        await updateUserRecord(session.userId, oauthLinkChanges),
        session.userRecord,
        oauthLinkChanges
      );

      const okUrl = new URL("/", origin);
      okUrl.searchParams.set("accountNotice", "google-linked");
      const okResponse = clearCookie(NextResponse.redirect(okUrl));
      await attachUserSessionCookie(okResponse, linkedUser, request);
      return okResponse;
    }

    // Login or Register via Google OAuth — ALWAYS require 6-digit email OTP verification!
    const existingBySub = await findUserByGoogleSub(profile.sub);
    const existingUser = existingBySub || (await findUserByEmail(profile.email));

    if (existingUser) {
      if (!existingUser.google_sub) {
        await updateUserRecord(existingUser.id, {
          google_sub: profile.sub,
          google_email: profile.email,
          google_avatar_url: profile.picture,
        });
      }

      const otpCode = generateSixDigitOtp();
      const delivery = await sendVerificationOtpEmail({
        to: profile.email,
        code: otpCode,
        purpose: "login",
        displayName: existingUser.display_name,
      });
      const otpHash =
        delivery.provider === "supabase"
          ? "supabase_otp"
          : hashOtpCode(profile.email, "login", otpCode);

      const challenge = await createOtpChallenge({
        email: profile.email,
        purpose: "login",
        codeHash: otpHash,
        pendingPayload: existingUser.id,
        expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(),
      });

      const nextUrl = new URL("/", origin);
      nextUrl.searchParams.set("authChallenge", challenge.id);
      nextUrl.searchParams.set("authPurpose", "login");
      nextUrl.searchParams.set("authEmail", maskEmailAddress(profile.email));
      const res = clearCookie(NextResponse.redirect(nextUrl));
      attachOtpStateCookie(res, request, challenge.id, 0, 600);
      return res;
    }

    // Brand-new user via Google OAuth: verify 6-digit OTP & set account password (for AI Settings)
    const otpCode = generateSixDigitOtp();
    const pendingPayload = encryptAuthBlob(
      {
        email: profile.email,
        googleSub: profile.sub,
        displayName: profile.name,
        picture: profile.picture,
      },
      `otp:google_oauth_signup:${profile.email}`
    );

    const delivery = await sendVerificationOtpEmail({
      to: profile.email,
      code: otpCode,
      purpose: "google_oauth_signup",
      displayName: profile.name,
    });
    const otpHash =
      delivery.provider === "supabase"
        ? "supabase_otp"
        : hashOtpCode(profile.email, "google_oauth_signup", otpCode);

    const challenge = await createOtpChallenge({
      email: profile.email,
      purpose: "google_oauth_signup",
      codeHash: otpHash,
      pendingPayload,
      expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(),
    });

    const nextUrl = new URL("/", origin);
    nextUrl.searchParams.set("authChallenge", challenge.id);
    nextUrl.searchParams.set("authPurpose", "google_oauth_signup");
    nextUrl.searchParams.set("authEmail", maskEmailAddress(profile.email));
    const res = clearCookie(NextResponse.redirect(nextUrl));
    attachOtpStateCookie(res, request, challenge.id, 0, 600);
    return res;
  } catch (error) {
    if (error instanceof EmailDeliveryConfigError) {
      return redirectWithError(error.message);
    }
    return redirectWithError(
      error instanceof Error
        ? error.message
        : "Gagal menyelesaikan autentikasi Google."
    );
  }
}
