"use client";

import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Mail,
  ShieldCheck,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import { AuthMode, PublicAuthUser } from "@/types";
import { useLanguage } from "./LanguageProvider";

interface AccountSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  authMode: AuthMode;
  user: PublicAuthUser | null;
  googleOAuthEnabled: boolean;
  onUserUpdated: (user: PublicAuthUser) => void;
  onLogout: (allDevices?: boolean) => Promise<void>;
}

export function AccountSettingsModal({
  isOpen,
  onClose,
  authMode,
  user,
  googleOAuthEnabled,
  onUserUpdated,
  onLogout,
}: AccountSettingsModalProps) {
  const { t } = useLanguage();
  const [newGoogleEmail, setNewGoogleEmail] = useState("");
  const [emailChangePassword, setEmailChangePassword] = useState("");
  const [otpChallengeId, setOtpChallengeId] = useState<string | null>(null);
  const [otpMaskedEmail, setOtpMaskedEmail] = useState("");
  const [otpCode, setOtpCode] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [deleteAccountPassword, setDeleteAccountPassword] = useState("");
  const [deleteAccountConfirmation, setDeleteAccountConfirmation] =
    useState("");

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setNewGoogleEmail("");
      setEmailChangePassword("");
      setOtpChallengeId(null);
      setOtpMaskedEmail("");
      setOtpCode("");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setDeleteAccountPassword("");
      setDeleteAccountConfirmation("");
      setStatusMessage(null);
      setErrorMessage(null);
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleRequestEmailChange = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    setBusyAction("email-change");
    try {
      const res = await fetch("/api/auth/account/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "request-email-change",
          newEmail: newGoogleEmail.trim(),
          currentPassword: emailChangePassword,
        }),
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : t("accountActionFailed")
        );
      }
      setOtpChallengeId(data.challengeId);
      setOtpMaskedEmail(data.maskedEmail || newGoogleEmail.trim());
      setStatusMessage(t("accountOtpSent"));
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : t("accountActionFailed")
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmEmailOtp = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (!otpChallengeId) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setBusyAction("email-otp");
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeId: otpChallengeId,
          code: otpCode.trim(),
        }),
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.user) {
        throw new Error(
          typeof data.error === "string" ? data.error : t("authOtpInvalid")
        );
      }
      onUserUpdated(data.user as PublicAuthUser);
      setOtpChallengeId(null);
      setOtpCode("");
      setNewGoogleEmail("");
      setEmailChangePassword("");
      setStatusMessage(t("accountGoogleUpdated"));
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : t("authOtpInvalid")
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleUnlinkOAuth = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setBusyAction("unlink");
    try {
      const res = await fetch("/api/auth/account/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "unlink-oauth" }),
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.user) {
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : t("accountActionFailed")
        );
      }
      onUserUpdated(data.user as PublicAuthUser);
      setStatusMessage(t("accountOAuthUnlinked"));
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : t("accountActionFailed")
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleChangePassword = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    if (newPassword !== confirmNewPassword) {
      setErrorMessage(t("authPasswordMismatch"));
      return;
    }

    setBusyAction("password");
    try {
      const res = await fetch("/api/auth/account/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : t("accountActionFailed")
        );
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setStatusMessage(data.message || t("accountPasswordUpdated"));
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : t("accountActionFailed")
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteAccount = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    setBusyAction("delete-account");

    try {
      const res = await fetch("/api/auth/account/delete", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: deleteAccountPassword,
          confirmation: deleteAccountConfirmation,
        }),
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : t("accountDeleteFailed")
        );
      }

      try {
        localStorage.removeItem("arun_personality_instructions");
      } catch (error) {
        console.warn("Gagal membersihkan preferensi lokal akun:", error);
      }
      onClose();
      await onLogout(false);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : t("accountDeleteFailed")
      );
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="ai-settings-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="ai-settings-modal account-settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-settings-title"
      >
        <header className="ai-settings-header">
          <div className="ai-settings-heading">
            <span className="ai-settings-icon" aria-hidden="true">
              <ShieldCheck size={17} />
            </span>
            <div>
              <h2 id="account-settings-title">{t("accountSettingsTitle")}</h2>
              <p>{t("accountSettingsSubtitle")}</p>
            </div>
          </div>
          <button
            type="button"
            className="ai-settings-close"
            onClick={onClose}
            aria-label={t("close")}
          >
            <X size={17} />
          </button>
        </header>

        <div className="ai-settings-content">
          {authMode === "guest" || !user ? (
            <div className="account-guest-panel">
              <p>{t("accountGuestExplain")}</p>
              <button
                type="button"
                className="auth-primary-btn"
                onClick={() => {
                  onClose();
                  void onLogout(false);
                }}
              >
                <LogOut size={15} />
                <span>{t("accountSwitchToLogin")}</span>
              </button>
            </div>
          ) : (
            <>
              <div className="account-summary-card">
                <div className="account-summary-avatar" aria-hidden="true">
                  {(user.displayName || user.email).slice(0, 1).toUpperCase()}
                </div>
                <div className="account-summary-copy">
                  <strong>{user.displayName}</strong>
                  <span>{user.googleEmail || user.email}</span>
                  <div className="account-badges">
                    <span className="account-badge is-verified">
                      <Check size={11} />
                      {t("accountVerifiedBadge")}
                    </span>
                    {user.googleLinked && (
                      <span className="account-badge is-google">
                        Google OAuth
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="account-section">
                <h3>{t("accountGoogleSectionTitle")}</h3>
                <p className="account-section-desc">
                  {t("accountGoogleSectionDesc")}
                </p>

                {(googleOAuthEnabled || user.googleLinked) && (
                  <div className="account-oauth-actions">
                    {googleOAuthEnabled && (
                      <a
                        href="/api/auth/google/start?intent=link"
                        className="account-action-btn"
                      >
                        <Link2 size={14} />
                        <span>
                          {user.googleLinked
                            ? t("accountSwitchGoogleOAuth")
                            : t("accountLinkGoogleOAuth")}
                        </span>
                      </a>
                    )}
                    {user.googleLinked && (
                      <button
                        type="button"
                        className="account-action-btn is-muted"
                        onClick={() => void handleUnlinkOAuth()}
                        disabled={busyAction !== null}
                      >
                        <Unlink size={14} />
                        <span>{t("accountUnlinkGoogle")}</span>
                      </button>
                    )}
                  </div>
                )}

                {!otpChallengeId ? (
                  <form
                    className="account-inline-form"
                    onSubmit={handleRequestEmailChange}
                  >
                    <label htmlFor="account-new-google-email">
                      {t("accountChangeGoogleEmail")}
                    </label>
                    <div className="auth-input-wrap">
                      <Mail size={14} className="auth-input-icon" />
                      <input
                        id="account-new-google-email"
                        type="email"
                        value={newGoogleEmail}
                        onChange={(event) =>
                          setNewGoogleEmail(event.target.value)
                        }
                        placeholder="emailbaru@gmail.com"
                        required
                      />
                    </div>
                    <div className="auth-input-wrap">
                      <KeyRound size={14} className="auth-input-icon" />
                      <input
                        type="password"
                        value={emailChangePassword}
                        onChange={(event) =>
                          setEmailChangePassword(event.target.value)
                        }
                        placeholder={t("accountConfirmWithPassword")}
                        autoComplete="current-password"
                        required
                      />
                    </div>
                    <button
                      type="submit"
                      className="account-submit-btn"
                      disabled={busyAction !== null}
                    >
                      {busyAction === "email-change" && (
                        <Loader2 size={14} className="animate-spin" />
                      )}
                      <span>{t("accountSendVerificationCode")}</span>
                    </button>
                  </form>
                ) : (
                  <form
                    className="account-inline-form"
                    onSubmit={handleConfirmEmailOtp}
                  >
                    <label htmlFor="account-google-otp">
                      {t("authVerifySubtitle")} {otpMaskedEmail}
                    </label>
                    <input
                      id="account-google-otp"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={otpCode}
                      onChange={(event) =>
                        setOtpCode(event.target.value.replace(/\D/g, ""))
                      }
                      placeholder="123456"
                      className="account-otp-field"
                      required
                    />
                    <div className="account-oauth-actions">
                      <button
                        type="submit"
                        className="account-submit-btn"
                        disabled={busyAction !== null || otpCode.length !== 6}
                      >
                        {busyAction === "email-otp" && (
                          <Loader2 size={14} className="animate-spin" />
                        )}
                        <span>{t("authVerifyButton")}</span>
                      </button>
                      <button
                        type="button"
                        className="account-action-btn is-muted"
                        onClick={() => {
                          setOtpChallengeId(null);
                          setOtpCode("");
                        }}
                      >
                        {t("cancel")}
                      </button>
                    </div>
                  </form>
                )}
              </div>

              <div className="account-section">
                <h3>{t("accountSecurityTitle")}</h3>
                <p className="account-section-desc">
                  {t("accountSecurityDesc")}
                </p>
                <form
                  className="account-inline-form"
                  onSubmit={handleChangePassword}
                >
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(event) => setCurrentPassword(event.target.value)}
                    placeholder={t("accountCurrentPassword")}
                    autoComplete="current-password"
                    required
                  />
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    placeholder={t("accountNewPassword")}
                    autoComplete="new-password"
                    required
                  />
                  <input
                    type="password"
                    value={confirmNewPassword}
                    onChange={(event) =>
                      setConfirmNewPassword(event.target.value)
                    }
                    placeholder={t("authConfirmPasswordPlaceholder")}
                    autoComplete="new-password"
                    required
                  />
                  <button
                    type="submit"
                    className="account-submit-btn"
                    disabled={busyAction !== null}
                  >
                    {busyAction === "password" && (
                      <Loader2 size={14} className="animate-spin" />
                    )}
                    <span>{t("accountUpdatePassword")}</span>
                  </button>
                </form>
              </div>

              <div className="account-section account-delete-section">
                <h3>{t("accountDeleteTitle")}</h3>
                <p className="account-section-desc">
                  {t("accountDeleteDescription")}
                </p>
                <form
                  className="account-inline-form"
                  onSubmit={handleDeleteAccount}
                >
                  <input
                    type="password"
                    value={deleteAccountPassword}
                    onChange={(event) =>
                      setDeleteAccountPassword(event.target.value)
                    }
                    placeholder={t("accountCurrentPassword")}
                    autoComplete="current-password"
                    required
                  />
                  <label htmlFor="account-delete-confirmation">
                    {t("accountDeleteConfirmationLabel")}
                  </label>
                  <input
                    id="account-delete-confirmation"
                    type="text"
                    value={deleteAccountConfirmation}
                    onChange={(event) =>
                      setDeleteAccountConfirmation(event.target.value)
                    }
                    placeholder="HAPUS AKUN"
                    autoComplete="off"
                    required
                  />
                  <button
                    type="submit"
                    className="account-submit-btn is-danger"
                    disabled={busyAction !== null}
                  >
                    {busyAction === "delete-account" ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Trash2 size={14} />
                    )}
                    <span>{t("accountDeleteButton")}</span>
                  </button>
                </form>
              </div>

              <div className="account-logout-row">
                <button
                  type="button"
                  className="account-action-btn is-danger"
                  onClick={() => void onLogout(false)}
                >
                  <LogOut size={14} />
                  <span>{t("logout")}</span>
                </button>
                <button
                  type="button"
                  className="account-action-btn is-muted"
                  onClick={() => void onLogout(true)}
                >
                  <span>{t("logoutAllDevices")}</span>
                </button>
              </div>
            </>
          )}

          {(statusMessage || errorMessage) && (
            <p
              className={`ai-settings-message${errorMessage ? " is-error" : ""}`}
              role={errorMessage ? "alert" : "status"}
            >
              {errorMessage ? <AlertCircle size={14} /> : <Check size={14} />}
              {errorMessage || statusMessage}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
