"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Check, Eye, EyeOff, KeyRound, LockKeyhole, X } from "lucide-react";
import { AIModelOption, AIProvider } from "@/types";
import { useLanguage } from "./LanguageProvider";

interface ProviderStatus {
  provider: AIProvider;
  configured: boolean;
  keySource: "stored" | "environment" | "missing";
}

interface SettingsSnapshot {
  providers: ProviderStatus[];
  defaultModelId: string | null;
  fallbackEnabled: boolean;
}

interface SettingsResponse {
  settings: SettingsSnapshot;
  models: AIModelOption[];
}

const providerNames: Record<AIProvider, string> = {
  google: "Google Gemini",
  openai: "OpenAI",
  anthropic: "Anthropic Claude",
  groq: "Groq",
  openrouter: "OpenRouter",
  kimi: "Kimi (Moonshot AI)",
};

const HIDDEN_PROVIDERS = new Set<AIProvider>(["openai", "anthropic"]);

const editableProviders: AIProvider[] = [
  "groq",
  "openrouter",
  "kimi",
];

export function AISettingsModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [password, setPassword] = useState("");
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [busyProvider, setBusyProvider] = useState<AIProvider | null>(null);
  const [settings, setSettings] = useState<SettingsSnapshot | null>(null);
  const [models, setModels] = useState<AIModelOption[]>([]);
  const [apiKeys, setApiKeys] = useState<Partial<Record<AIProvider, string>>>(
    {}
  );
  const [visibleKeys, setVisibleKeys] = useState<Partial<Record<AIProvider, boolean>>>({});
  const [connectionResults, setConnectionResults] = useState<
    Partial<Record<AIProvider, "connected" | "failed">>
  >({});
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const groupedModels = useMemo(() => {
    const groups = new Map<AIProvider, AIModelOption[]>();
    for (const model of models) {
      if (HIDDEN_PROVIDERS.has(model.provider)) continue;
      groups.set(model.provider, [...(groups.get(model.provider) || []), model]);
    }
    return groups;
  }, [models]);

  useEffect(() => {
    if (isOpen) return;
    setPassword("");
    setIsUnlocked(false);
    setSettings(null);
    setModels([]);
    setApiKeys({});
    setVisibleKeys({});
    setConnectionResults({});
    setMessage("");
    setErrorMessage("");
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const request = async (
    method: string,
    body?: Record<string, unknown>,
    query = ""
  ) => {
    const response = await fetch(`/api/ai/settings${query}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        "x-ai-settings-password": password,
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(
        typeof result.error === "string" ? result.error : "Permintaan gagal."
      );
    }
    return result;
  };

  const unlock = async () => {
    setIsLoading(true);
    setErrorMessage("");
    setMessage("");
    try {
      const result = (await request("GET")) as SettingsResponse;
      setSettings(result.settings);
      setModels(result.models);
      setIsUnlocked(true);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Gagal membuka pengaturan."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const saveKey = async (provider: AIProvider) => {
    setBusyProvider(provider);
    setErrorMessage("");
    setMessage("");
    try {
      await request("PUT", { provider, apiKey: apiKeys[provider] || "" });
      setApiKeys((current) => ({ ...current, [provider]: "" }));
      setConnectionResults((current) => ({ ...current, [provider]: undefined }));
      setMessage(t("keySaved"));
      await unlockSettings();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Gagal menyimpan API key."
      );
    } finally {
      setBusyProvider(null);
    }
  };

  const unlockSettings = async () => {
    const result = (await request("GET")) as SettingsResponse;
    setSettings(result.settings);
    setModels(result.models);
  };

  const deleteKey = async (provider: AIProvider) => {
    setBusyProvider(provider);
    setErrorMessage("");
    setMessage("");
    try {
      await request("DELETE", undefined, `?provider=${provider}`);
      setConnectionResults((current) => ({ ...current, [provider]: undefined }));
      setMessage(t("keyDeleted"));
      await unlockSettings();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Gagal menghapus API key."
      );
    } finally {
      setBusyProvider(null);
    }
  };

  const testConnection = async (provider: AIProvider) => {
    setBusyProvider(provider);
    setErrorMessage("");
    setMessage("");
    try {
      const result = await request("POST", { provider });
      setConnectionResults((current) => ({
        ...current,
        [provider]: "connected",
      }));
      setMessage(
        `${providerNames[provider]} ${t("connected")} · ${result.modelCount} model`
      );
    } catch (error) {
      setConnectionResults((current) => ({
        ...current,
        [provider]: "failed",
      }));
      setErrorMessage(
        error instanceof Error ? error.message : "Test koneksi gagal."
      );
    } finally {
      setBusyProvider(null);
    }
  };

  const updateSetting = async (changes: Record<string, unknown>) => {
    setErrorMessage("");
    setMessage("");
    try {
      const result = await request("PATCH", changes);
      setSettings(result.settings);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Gagal menyimpan pengaturan."
      );
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="ai-settings-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="ai-settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-settings-title"
      >
        <header className="ai-settings-header">
          <div className="ai-settings-heading">
            <span className="ai-settings-icon" aria-hidden="true">
              <KeyRound size={17} />
            </span>
            <div>
              <h2 id="ai-settings-title">{t("aiSettingsTitle")}</h2>
              <p>{t("aiSettingsDescription")}</p>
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

        {!isUnlocked ? (
          <form
            className="ai-settings-unlock"
            onSubmit={(event) => {
              event.preventDefault();
              void unlock();
            }}
          >
            <LockKeyhole size={21} />
            <label htmlFor="ai-settings-password">
              {t("aiSettingsPassword")}
            </label>
            <input
              id="ai-settings-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
            <p>{t("aiSettingsPasswordHint")}</p>
            <p>{t("aiSettingsEncryptionHint")}</p>
            <button type="submit" disabled={isLoading || !password}>
              {isLoading ? t("testingConnection") : t("unlockAISettings")}
            </button>
          </form>
        ) : (
          <div className="ai-settings-content">
            <div className="ai-settings-provider-list">
              {settings?.providers
                .filter((providerStatus) => !HIDDEN_PROVIDERS.has(providerStatus.provider))
                .map((providerStatus) => {
                const provider = providerStatus.provider;
                const isEditable = editableProviders.includes(provider);
                const isBusy = busyProvider === provider;
                return (
                  <article className="ai-provider-card" key={provider}>
                    <div className="ai-provider-card-heading">
                      <span className={`provider-mark provider-${provider}`}>
                        {providerNames[provider].slice(0, 1)}
                      </span>
                      <div className="ai-provider-card-title">
                        <strong>{providerNames[provider]}</strong>
                        <span
                          className={
                            connectionResults[provider] === "connected"
                              ? "ai-provider-status is-ready"
                              : connectionResults[provider] === "failed"
                                ? "ai-provider-status is-failed"
                                : "ai-provider-status"
                          }
                        >
                          <span />
                          {connectionResults[provider] === "connected"
                            ? t("connected")
                            : connectionResults[provider] === "failed"
                              ? t("connectionFailed")
                              : providerStatus.configured
                                ? t("keyConfigured")
                                : t("notConfigured")}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="ai-provider-test"
                        onClick={() => void testConnection(provider)}
                        disabled={!providerStatus.configured || isBusy}
                      >
                        {isBusy ? t("testingConnection") : t("testConnection")}
                      </button>
                    </div>

                    {provider === "google" ? (
                      <p className="ai-provider-help">
                        {t("keyManagedByEnvironment")}
                      </p>
                    ) : (
                      <>
                        <label
                          className="ai-provider-key-label"
                          htmlFor={`api-key-${provider}`}
                        >
                          {t("providerApiKey")}
                          {providerStatus.keySource === "environment" && (
                            <span>{t("keyEnvironmentManaged")}</span>
                          )}
                        </label>
                        {providerStatus.keySource !== "environment" && (
                          <div className="ai-provider-key-input">
                            <input
                              id={`api-key-${provider}`}
                              type={visibleKeys[provider] ? "text" : "password"}
                              autoComplete="new-password"
                              value={apiKeys[provider] || ""}
                              onChange={(event) =>
                                setApiKeys((current) => ({
                                  ...current,
                                  [provider]: event.target.value,
                                }))
                              }
                              placeholder={`${providerNames[provider]} API key`}
                            />
                            <button
                              type="button"
                              aria-label={
                                visibleKeys[provider] ? t("hideKey") : t("showKey")
                              }
                              onClick={() =>
                                setVisibleKeys((current) => ({
                                  ...current,
                                  [provider]: !current[provider],
                                }))
                              }
                            >
                              {visibleKeys[provider] ? (
                                <EyeOff size={15} />
                              ) : (
                                <Eye size={15} />
                              )}
                            </button>
                          </div>
                        )}
                        <div className="ai-provider-actions">
                          {providerStatus.keySource !== "environment" && (
                            <button
                              type="button"
                              onClick={() => void saveKey(provider)}
                              disabled={isBusy || !(apiKeys[provider] || "").trim()}
                            >
                              {t("saveApiKey")}
                            </button>
                          )}
                          {providerStatus.keySource === "stored" && (
                            <button
                              type="button"
                              className="is-muted"
                              onClick={() => void deleteKey(provider)}
                              disabled={isBusy}
                            >
                              {t("deleteApiKey")}
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </article>
                );
              })}
            </div>

            <div className="ai-settings-select-row">
              <label htmlFor="ai-default-model">{t("aiDefaultModel")}</label>
              <select
                id="ai-default-model"
                value={settings?.defaultModelId || ""}
                onChange={(event) =>
                  void updateSetting({
                    defaultModelId: event.target.value || null,
                  })
                }
              >
                <option value="">Auto</option>
                {Array.from(groupedModels.entries()).map(([provider, options]) => (
                  <optgroup key={provider} label={providerNames[provider]}>
                    {options.map((model) => (
                      <option key={model.id} value={model.id}>
                        {model.lifecycleStatus === "deprecated"
                          ? `${model.displayName} · ${t("modelDeprecated")}${
                              model.replacementModelId
                                ? ` → ${model.replacementModelId}`
                                : ""
                            }`
                          : model.displayName}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <label className="ai-settings-toggle">
              <span>
                <strong>{t("aiFallback")}</strong>
                <small>
                  {settings?.fallbackEnabled ? t("enabled") : t("disabled")}
                </small>
              </span>
              <input
                type="checkbox"
                checked={settings?.fallbackEnabled || false}
                onChange={(event) =>
                  void updateSetting({ fallbackEnabled: event.target.checked })
                }
              />
            </label>
            <button
              type="button"
              className="ai-settings-lock-button"
              onClick={() => {
                setPassword("");
                setIsUnlocked(false);
                setSettings(null);
                setModels([]);
                setApiKeys({});
                setVisibleKeys({});
                setConnectionResults({});
              }}
            >
              <LockKeyhole size={14} />
              {t("lockAISettings")}
            </button>
          </div>
        )}

        {(message || errorMessage) && (
          <p
            className={`ai-settings-message${errorMessage ? " is-error" : ""}`}
            role={errorMessage ? "alert" : "status"}
          >
            {!errorMessage && <Check size={14} />}
            {errorMessage || message}
          </p>
        )}
      </section>
    </div>
  );
}
