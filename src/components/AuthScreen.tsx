"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogIn,
  Mail,
  ShieldCheck,
  Sparkles,
  UserRound,
  UserRoundCheck,
} from "lucide-react";
import { PublicAuthUser } from "@/types";
import { ThemeToggle } from "./ThemeToggle";
import { useLanguage } from "./LanguageProvider";

export interface InitialOtpChallenge {
  challengeId: string;
  purpose: "login" | "register" | "google_oauth_signup";
  maskedEmail: string;
}

interface AuthScreenProps {
  theme: "dark" | "light";
  onToggleTheme: () => void;
  googleOAuthEnabled: boolean;
  emailDeliveryConfigured: boolean;
  initialError?: string | null;
  initialChallenge?: InitialOtpChallenge | null;
  onAuthenticated: (payload: {
    mode: "user" | "guest";
    user?: PublicAuthUser;
    guest?: { guestId: string; displayName: string };
  }) => void;
}

export function AuthScreen({
  theme,
  onToggleTheme,
  googleOAuthEnabled,
  emailDeliveryConfigured,
  initialError = null,
  initialChallenge = null,
  onAuthenticated,
}: AuthScreenProps) {
  const { language, setLanguage, t } = useLanguage();
  const [tab, setTab] = useState<"login" | "register">("login");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [challenge, setChallenge] = useState<InitialOtpChallenge | null>(
    initialChallenge
  );
  const [otpDigits, setOtpDigits] = useState<string[]>([
    "",
    "",
    "",
    "",
    "",
    "",
  ]);
  const [oauthNewPassword, setOauthNewPassword] = useState("");
  const [resendCooldown, setResendCooldown] = useState(0);

  const [isBusy, setIsBusy] = useState(false);
  const [isGuestBusy, setIsGuestBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialError);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const otpInputsRef = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (initialError) setErrorMessage(initialError);
  }, [initialError]);

  useEffect(() => {
    if (initialChallenge) {
      setChallenge(initialChallenge);
      setResendCooldown(45);
    }
  }, [initialChallenge]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (challenge) {
      otpInputsRef.current[0]?.focus();
    }
  }, [challenge]);

  const handleOtpChange = (index: number, rawValue: string) => {
    const digitsOnly = rawValue.replace(/\D/g, "");
    if (!digitsOnly) {
      setOtpDigits((prev) => {
        const next = [...prev];
        next[index] = "";
        return next;
      });
      return;
    }

    if (digitsOnly.length > 1) {
      const chars = digitsOnly.slice(0, 6).split("");
      setOtpDigits((prev) => {
        const next = [...prev];
        for (let i = 0; i < 6; i += 1) {
          next[i] = chars[i] || "";
        }
        return next;
      });
      const focusIdx = Math.min(5, chars.length);
      otpInputsRef.current[focusIdx]?.focus();
      return;
    }

    setOtpDigits((prev) => {
      const next = [...prev];
      next[index] = digitsOnly[0];
      return next;
    });
    if (index < 5) {
      otpInputsRef.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (
    index: number,
    event: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (event.key === "Backspace" && !otpDigits[index] && index > 0) {
      otpInputsRef.current[index - 1]?.focus();
    }
  };

  const handleCredentialsSubmit = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    if (tab === "register") {
      if (displayName.trim().length < 2) {
        setErrorMessage(t("authNameTooShort"));
        return;
      }
      if (password !== confirmPassword) {
        setErrorMessage(t("authPasswordMismatch"));
        return;
      }
    }

    setIsBusy(true);
    try {
      const endpoint =
        tab === "login" ? "/api/auth/login" : "/api/auth/register";
      const payload =
        tab === "login"
          ? { email: email.trim(), password }
          : {
              displayName: displayName.trim(),
              email: email.trim(),
              password,
            };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.error === "string" ? data.error : t("authGenericError")
        );
      }

      if (data.authenticated && data.user) {
        onAuthenticated({ mode: "user", user: data.user as PublicAuthUser });
        return;
      }

      if (data.requiresOtp && data.challengeId) {
        setChallenge({
          challengeId: data.challengeId,
          purpose: data.purpose || tab,
          maskedEmail: data.maskedEmail || email.trim(),
        });
        setOtpDigits(["", "", "", "", "", ""]);
        setResendCooldown(45);
        setInfoMessage(t("authOtpSentInfo"));
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : t("authGenericError")
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleVerifyOtp = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!challenge) return;
    const code = otpDigits.join("");
    if (code.length !== 6) {
      setErrorMessage(t("authEnterSixDigits"));
      return;
    }

    setErrorMessage(null);
    setInfoMessage(null);
    setIsBusy(true);
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeId: challenge.challengeId,
          code,
          ...(challenge.purpose === "google_oauth_signup"
            ? { password: oauthNewPassword }
            : {}),
        }),
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.user) {
        throw new Error(
          typeof data.error === "string" ? data.error : t("authOtpInvalid")
        );
      }

      onAuthenticated({ mode: "user", user: data.user as PublicAuthUser });
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : t("authOtpInvalid")
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleResendOtp = async () => {
    if (!challenge || resendCooldown > 0 || isBusy) return;
    setErrorMessage(null);
    setInfoMessage(null);
    setIsBusy(true);
    try {
      const res = await fetch("/api/auth/resend-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: challenge.challengeId }),
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.error === "string" ? data.error : t("authResendFailed")
        );
      }
      if (typeof data.challengeId === "string" && data.challengeId) {
        setChallenge((prev) =>
          prev ? { ...prev, challengeId: data.challengeId } : prev
        );
      }
      setOtpDigits(["", "", "", "", "", ""]);
      setResendCooldown(45);
      setInfoMessage(t("authOtpResent"));
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : t("authResendFailed")
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleContinueAsGuest = async () => {
    setErrorMessage(null);
    setIsGuestBusy(true);
    try {
      const res = await fetch("/api/auth/guest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: displayName.trim() || undefined }),
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.guest) {
        throw new Error(
          typeof data.error === "string" ? data.error : t("authGenericError")
        );
      }
      onAuthenticated({ mode: "guest", guest: data.guest });
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : t("authGenericError")
      );
    } finally {
      setIsGuestBusy(false);
    }
  };

  return (
    <div className="auth-screen">
      <div className="auth-topbar">
        <div className="auth-brand">
          <span className="auth-brand-mark" aria-hidden="true">
            <Sparkles size={15} />
          </span>
          <span>Arun-D&apos;Chat</span>
        </div>
        <div className="auth-topbar-controls">
          <div
            className="settings-language-toggle"
            role="group"
            aria-label={t("chooseLanguage")}
          >
            <button
              type="button"
              onClick={() => setLanguage("id")}
              className="settings-language-option active:scale-95"
              aria-pressed={language === "id"}
            >
              ID
            </button>
            <button
              type="button"
              onClick={() => setLanguage("en")}
              className="settings-language-option active:scale-95"
              aria-pressed={language === "en"}
            >
              EN
            </button>
          </div>
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
        </div>
      </div>

      <main className="auth-container">
        <section className="auth-card" aria-labelledby="auth-heading">
          {challenge ? (
            <form className="auth-form" onSubmit={handleVerifyOtp}>
              <button
                type="button"
                className="auth-back-link"
                onClick={() => {
                  setChallenge(null);
                  setOtpDigits(["", "", "", "", "", ""]);
                  setErrorMessage(null);
                  setInfoMessage(null);
                }}
              >
                <ArrowLeft size={14} />
                {t("back")}
              </button>

              <div className="auth-card-head">
                <div className="auth-shield-badge" aria-hidden="true">
                  <ShieldCheck size={20} />
                </div>
                <h1 id="auth-heading">{t("authVerifyTitle")}</h1>
                <p>
                  {t("authVerifySubtitle")}{" "}
                  <strong>{challenge.maskedEmail}</strong>
                </p>
              </div>

              <div className="auth-otp-grid" role="group" aria-label="Kode OTP 6 digit">
                {otpDigits.map((digit, index) => (
                  <input
                    key={index}
                    ref={(el) => {
                      otpInputsRef.current[index] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    autoComplete={index === 0 ? "one-time-code" : "off"}
                    maxLength={6}
                    value={digit}
                    onChange={(event) =>
                      handleOtpChange(index, event.target.value)
                    }
                    onKeyDown={(event) => handleOtpKeyDown(index, event)}
                    className="auth-otp-input"
                    aria-label={`Digit ${index + 1}`}
                  />
                ))}
              </div>

              {challenge.purpose === "google_oauth_signup" && (
                <div className="auth-field">
                  <label htmlFor="oauth-new-password">
                    {t("authSetAccountPassword")}
                  </label>
                  <div className="auth-input-wrap">
                    <KeyRound size={15} className="auth-input-icon" />
                    <input
                      id="oauth-new-password"
                      type={showPassword ? "text" : "password"}
                      value={oauthNewPassword}
                      onChange={(event) =>
                        setOauthNewPassword(event.target.value)
                      }
                      placeholder={t("authPasswordPlaceholder")}
                      autoComplete="new-password"
                      required
                    />
                    <button
                      type="button"
                      className="auth-eye-btn"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? t("hideKey") : t("showKey")}
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                  <small className="auth-field-hint">
                    {t("authPasswordAiHint")}
                  </small>
                </div>
              )}

              {errorMessage && (
                <div className="auth-alert is-error" role="alert">
                  <AlertCircle size={15} />
                  <span>{errorMessage}</span>
                </div>
              )}
              {infoMessage && (
                <div className="auth-alert is-info" role="status">
                  <CheckCircle2 size={15} />
                  <span>{infoMessage}</span>
                </div>
              )}

              <button
                type="submit"
                className="auth-primary-btn"
                disabled={isBusy || otpDigits.join("").length !== 6}
              >
                {isBusy ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <ShieldCheck size={16} />
                )}
                <span>{t("authVerifyButton")}</span>
              </button>

              <div className="auth-resend-row">
                <span>{t("authDidNotReceiveCode")}</span>
                <button
                  type="button"
                  onClick={() => void handleResendOtp()}
                  disabled={resendCooldown > 0 || isBusy}
                  className="auth-resend-btn"
                >
                  {resendCooldown > 0
                    ? `${t("authResendIn")} ${resendCooldown}s`
                    : t("authResendCode")}
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="auth-card-head">
                <div className="auth-shield-badge" aria-hidden="true">
                  <ShieldCheck size={20} />
                </div>
                <h1 id="auth-heading">
                  {tab === "login"
                    ? t("authWelcomeBack")
                    : t("authCreateAccount")}
                </h1>
                <p>{t("authSubtitle")}</p>
              </div>

              <div className="auth-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "login"}
                  className={`auth-tab${tab === "login" ? " is-active" : ""}`}
                  onClick={() => {
                    setTab("login");
                    setErrorMessage(null);
                    setInfoMessage(null);
                  }}
                >
                  {t("authLoginTab")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "register"}
                  className={`auth-tab${tab === "register" ? " is-active" : ""}`}
                  onClick={() => {
                    setTab("register");
                    setErrorMessage(null);
                    setInfoMessage(null);
                  }}
                >
                  {t("authRegisterTab")}
                </button>
              </div>

              {googleOAuthEnabled && (
                <>
                  <a
                    href="/api/auth/google/start?intent=login"
                    className="auth-google-btn"
                  >
                    <GoogleMark />
                    <span>{t("authContinueWithGoogle")}</span>
                  </a>

                  <div className="auth-divider">
                    <span>{t("authOrGoogleEmail")}</span>
                  </div>
                </>
              )}

              <form className="auth-form" onSubmit={handleCredentialsSubmit}>
                {tab === "register" && (
                  <div className="auth-field">
                    <label htmlFor="auth-display-name">{t("yourName")}</label>
                    <div className="auth-input-wrap">
                      <UserRound size={15} className="auth-input-icon" />
                      <input
                        id="auth-display-name"
                        type="text"
                        value={displayName}
                        onChange={(event) => setDisplayName(event.target.value)}
                        placeholder={t("authNamePlaceholder")}
                        maxLength={40}
                        autoComplete="name"
                        required
                      />
                    </div>
                    <small className="auth-field-hint">
                      {t("authNameAiHint")}
                    </small>
                  </div>
                )}

                <div className="auth-field">
                  <label htmlFor="auth-email">{t("authGoogleEmailLabel")}</label>
                  <div className="auth-input-wrap">
                    <Mail size={15} className="auth-input-icon" />
                    <input
                      id="auth-email"
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="nama@gmail.com"
                      autoComplete="email"
                      required
                    />
                  </div>
                </div>

                <div className="auth-field">
                  <label htmlFor="auth-password">{t("authPasswordLabel")}</label>
                  <div className="auth-input-wrap">
                    <KeyRound size={15} className="auth-input-icon" />
                    <input
                      id="auth-password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder={t("authPasswordPlaceholder")}
                      autoComplete={
                        tab === "login" ? "current-password" : "new-password"
                      }
                      required
                    />
                    <button
                      type="button"
                      className="auth-eye-btn"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? t("hideKey") : t("showKey")}
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                  {tab === "register" && (
                    <small className="auth-field-hint">
                      {t("authPasswordAiHint")}
                    </small>
                  )}
                </div>

                {tab === "register" && (
                  <div className="auth-field">
                    <label htmlFor="auth-confirm-password">
                      {t("authConfirmPasswordLabel")}
                    </label>
                    <div className="auth-input-wrap">
                      <KeyRound size={15} className="auth-input-icon" />
                      <input
                        id="auth-confirm-password"
                        type={showPassword ? "text" : "password"}
                        value={confirmPassword}
                        onChange={(event) =>
                          setConfirmPassword(event.target.value)
                        }
                        placeholder={t("authConfirmPasswordPlaceholder")}
                        autoComplete="new-password"
                        required
                      />
                    </div>
                  </div>
                )}

                {errorMessage && (
                  <div className="auth-alert is-error" role="alert">
                    <AlertCircle size={15} />
                    <span>{errorMessage}</span>
                  </div>
                )}

                <button
                  type="submit"
                  className="auth-primary-btn"
                  disabled={isBusy || isGuestBusy}
                >
                  {isBusy ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : tab === "login" ? (
                    <LogIn size={16} />
                  ) : (
                    <Mail size={16} />
                  )}
                  <span>
                    {tab === "login"
                      ? t("authSendLoginOtp")
                      : t("authSendRegisterOtp")}
                  </span>
                </button>
              </form>

              <div className="auth-guest-section">
                <button
                  type="button"
                  className="auth-guest-btn"
                  onClick={() => void handleContinueAsGuest()}
                  disabled={isBusy || isGuestBusy}
                >
                  {isGuestBusy ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <UserRoundCheck size={15} />
                  )}
                  <span>{t("authContinueAsGuest")}</span>
                </button>
                <p className="auth-guest-note">{t("authGuestNotice")}</p>
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3.02h3.88c2.27-2.09 3.54-5.17 3.54-8.89z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.88-3.02c-1.07.72-2.45 1.15-4.05 1.15-3.12 0-5.76-2.11-6.7-4.95H1.29v3.12A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.3 14.27A7.2 7.2 0 0 1 4.92 12c0-.79.14-1.56.38-2.27V6.61H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.39l4.01-3.12z"
      />
      <path
        fill="#EA4335"
        d="M12 4.78c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.61l4.01 3.12c.94-2.84 3.58-4.95 6.7-4.95z"
      />
    </svg>
  );
}
