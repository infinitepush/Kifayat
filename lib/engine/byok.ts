/**
 * Kifayat BYOK (Bring Your Own Key) Presets, Validation & Error Sanitization
 *
 * Keeps provider configuration, URL validation, and non-sensitive error
 * formatting consistent across the UI, API routes, and cascade engine.
 */

import type { ByokContext, ByokProvider } from "./types";

export interface ByokPreset {
  id: ByokProvider;
  label: string;
  baseUrl: string;
  defaultModel: string;
  modelPlaceholder: string;
}

export const BYOK_PRESETS: Record<ByokProvider, ByokPreset> = {
  groq: {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "openai/gpt-oss-120b",
    modelPlaceholder: "openai/gpt-oss-120b",
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    modelPlaceholder: "gpt-4o-mini",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "",
    modelPlaceholder: "e.g. openai/gpt-4o-mini or anthropic/claude-3.5-sonnet",
  },
  custom: {
    id: "custom",
    label: "Custom OpenAI-Compatible",
    baseUrl: "",
    defaultModel: "",
    modelPlaceholder: "provider/model-id",
  },
};

export function normalizeProviderId(
  rawProvider?: string | null,
  baseUrl?: string | null
): ByokProvider {
  const p = (rawProvider ?? "").trim().toLowerCase();
  if (p === "groq" || p === "openai" || p === "openrouter" || p === "custom") {
    return p;
  }
  const u = (baseUrl ?? "").toLowerCase();
  if (u.includes("api.groq.com")) return "groq";
  if (u.includes("openrouter.ai")) return "openrouter";
  if (u.includes("api.openai.com")) return "openai";
  return baseUrl?.trim() ? "custom" : "openai";
}

export function validateBaseUrl(rawUrl: string): { url?: string; error?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { error: "BYOK Base URL is required." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { error: "Invalid BYOK Base URL. Enter a valid http(s) URL." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { error: "Invalid BYOK Base URL protocol. Only http and https are allowed." };
  }
  if (parsed.username || parsed.password) {
    return { error: "BYOK Base URL must not contain embedded credentials." };
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return { url: `${parsed.origin}${cleanPath}` };
}

export interface RawByokInput {
  apiKey?: string | null;
  baseUrl?: string | null;
  model?: string | null;
  provider?: string | null;
  /** True when caller explicitly signaled BYOK intent (e.g. forceTier2 or BYOK headers present). */
  explicitlyEnabled?: boolean;
}

export function validateAndNormalizeByok(input: RawByokInput): {
  byok?: ByokContext;
  error?: string;
} {
  const hasAnyHeader =
    input.explicitlyEnabled ||
    input.apiKey !== null && input.apiKey !== undefined ||
    Boolean(input.baseUrl?.trim()) ||
    Boolean(input.model?.trim()) ||
    Boolean(input.provider?.trim());

  if (!hasAnyHeader) {
    return { byok: undefined };
  }

  const apiKey = (input.apiKey ?? "").trim();
  if (!apiKey) {
    return { error: "BYOK API key cannot be empty." };
  }

  const provider = normalizeProviderId(input.provider, input.baseUrl);
  const preset = BYOK_PRESETS[provider];

  const rawBaseUrl = (input.baseUrl ?? "").trim() || preset.baseUrl;
  const urlCheck = validateBaseUrl(rawBaseUrl);
  if (urlCheck.error || !urlCheck.url) {
    return { error: urlCheck.error ?? "Invalid BYOK Base URL." };
  }

  const model = (input.model ?? "").trim();
  if (!model) {
    return { error: "BYOK Model ID is required." };
  }

  return {
    byok: {
      apiKey,
      baseUrl: urlCheck.url,
      model,
      provider,
    },
  };
}

/**
 * Strip potential secret patterns (sk-..., gsk_..., Bearer ...) and map
 * provider failures to clear, non-sensitive error messages.
 */
export function sanitizeProviderError(err: unknown): string {
  const anyErr = err as {
    status?: number;
    code?: string;
    name?: string;
    message?: string;
    error?: { message?: string; code?: string };
  };
  const status = anyErr?.status;
  const code = anyErr?.code || anyErr?.error?.code || "";
  const rawMsg = anyErr?.error?.message || anyErr?.message || String(err || "Unknown provider error");

  if (status === 401 || /unauthorized|invalid api key|incorrect api key/i.test(rawMsg)) {
    return "Provider rejected the BYOK API key (401 Unauthorized).";
  }
  if (status === 403) {
    return "Provider denied access for this BYOK key or model (403 Forbidden).";
  }
  if (status === 404 || code === "model_not_found" || /model.*not found|does not exist/i.test(rawMsg)) {
    return "Configured BYOK model ID was not found or is unsupported by this provider.";
  }
  if (status === 429 || /rate limit|quota|insufficient_quota/i.test(rawMsg)) {
    return "Provider rate limit or quota exceeded (429).";
  }
  if (
    anyErr?.name === "AbortError" ||
    code === "ETIMEDOUT" ||
    /timeout|timed out/i.test(rawMsg)
  ) {
    return "Provider request timed out.";
  }
  if (status === 400) {
    const cleaned = scrubSecrets(rawMsg).slice(0, 180);
    return `Provider rejected the request (400): ${cleaned}`;
  }

  return `Provider request failed: ${scrubSecrets(rawMsg).slice(0, 180)}`;
}

export function scrubSecrets(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [REDACTED]")
    .replace(/\b(sk|gsk|or)-[A-Za-z0-9_\-]{8,}\b/g, "[REDACTED_KEY]");
}
