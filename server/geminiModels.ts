export const PRIMARY_GEMINI_MODEL = "gemini-4-hydrogen";
export const FALLBACK_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const GEMINI_MODEL_CHAIN = [
  PRIMARY_GEMINI_MODEL,
  FALLBACK_GEMINI_MODEL,
] as const;

const DEFAULT_QUOTA_COOLDOWN_MS = 3 * 60 * 1000;
const MIN_QUOTA_COOLDOWN_MS = 3 * 60 * 1000;
const MAX_QUOTA_COOLDOWN_MS = 5 * 60 * 1000;

/**
 * Shared in-memory quota cooldown map across all AI features (Theme Designer,
 * Location/Trail Research, and Brand Research).
 *
 * Tracks base model quota (`"gemini-4-hydrogen"`) separately from Google Search
 * grounding quota (`"gemini-4-hydrogen:search"`) because Search Grounding has
 * an independent free-tier quota limit. When either hits 429, subsequent
 * requests jump straight to the next working tier/mode and automatically retry
 * the higher tier behind the scenes after 3–5 minutes.
 */
const quotaCooldownUntil = new Map<string, number>();

export interface UpstreamErrorInfo {
  status: number;
  statusText: string;
  detail: string;
  retryDelayMs: number | null;
}

function cooldownKey(model: string, useSearch = false): string {
  return useSearch ? `${model}:search` : model;
}

function parseRetryDelayMs(text: string): number | null {
  const jsonDelay = text.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (jsonDelay) {
    const secs = Number(jsonDelay[1]);
    if (Number.isFinite(secs) && secs > 0) return Math.ceil(secs * 1000);
  }
  const proseDelay = text.match(/retry\s+in\s+(\d+(?:\.\d+)?)\s*s/i);
  if (proseDelay) {
    const secs = Number(proseDelay[1]);
    if (Number.isFinite(secs) && secs > 0) return Math.ceil(secs * 1000);
  }
  return null;
}

export function extractUpstreamErrorInfo(error: unknown): UpstreamErrorInfo {
  const err = error as { status?: unknown; message?: unknown };
  let status = typeof err?.status === "number" ? err.status : 0;
  let statusText = "";
  const rawMessage = String(err?.message ?? "").trim();
  let detail = rawMessage;

  if (rawMessage.startsWith("{") || rawMessage.includes('"error"')) {
    const jsonStart = rawMessage.indexOf("{");
    const jsonEnd = rawMessage.lastIndexOf("}");
    if (jsonStart >= 0 && jsonEnd > jsonStart) {
      try {
        const parsed = JSON.parse(rawMessage.slice(jsonStart, jsonEnd + 1)) as {
          error?: {
            code?: unknown;
            message?: unknown;
            status?: unknown;
            details?: Array<{ reason?: unknown }>;
          };
        };
        if (parsed?.error) {
          if (typeof parsed.error.code === "number" && !status) {
            status = parsed.error.code;
          }
          if (typeof parsed.error.status === "string") {
            statusText = parsed.error.status;
          }
          if (Array.isArray(parsed.error.details)) {
            const reasons = parsed.error.details
              .map((d) => (typeof d?.reason === "string" ? d.reason : ""))
              .filter(Boolean);
            if (reasons.length > 0) {
              statusText = [statusText, ...reasons].filter(Boolean).join(" ");
            }
          }
          if (
            typeof parsed.error.message === "string" &&
            parsed.error.message.trim()
          ) {
            detail = parsed.error.message.trim();
          }
        }
      } catch {
        // Keep raw message when JSON parsing fails.
      }
    }
  }

  return {
    status,
    statusText,
    detail,
    retryDelayMs: parseRetryDelayMs(rawMessage),
  };
}

export function isAuthError(error: unknown): boolean {
  const info = extractUpstreamErrorInfo(error);
  return (
    info.status === 403 ||
    /API_KEY_INVALID|PERMISSION_DENIED|API key not valid|invalid api key/i.test(
      `${info.statusText} ${info.detail}`,
    )
  );
}

export function isQuotaError(error: unknown): boolean {
  const info = extractUpstreamErrorInfo(error);
  return (
    info.status === 429 ||
    /RESOURCE_EXHAUSTED|quota|rate[- ]?limit|too many requests/i.test(
      `${info.statusText} ${info.detail}`,
    )
  );
}

export function isTransientUpstreamError(error: unknown): boolean {
  const info = extractUpstreamErrorInfo(error);
  return (
    info.status === 500 ||
    info.status === 502 ||
    info.status === 503 ||
    info.status === 504 ||
    /UNAVAILABLE|high demand|overloaded|temporarily unavailable|DEADLINE_EXCEEDED|INTERNAL/i.test(
      `${info.statusText} ${info.detail}`,
    )
  );
}

export function markModelQuotaCooldown(
  model: string,
  error?: unknown,
  useSearch = false,
): number {
  const parsedDelay = error ? extractUpstreamErrorInfo(error).retryDelayMs : null;
  const cooldownMs = parsedDelay
    ? Math.min(
        MAX_QUOTA_COOLDOWN_MS,
        Math.max(MIN_QUOTA_COOLDOWN_MS, parsedDelay),
      )
    : DEFAULT_QUOTA_COOLDOWN_MS;

  const retryAt = Date.now() + cooldownMs;
  const key = cooldownKey(model, useSearch);
  quotaCooldownUntil.set(key, retryAt);
  // If the base model itself hit quota, search grounding on that same model
  // should also cool down. (The reverse is intentionally NOT true, since
  // Google Search Grounding has its own stricter free-tier quota.)
  if (!useSearch) {
    quotaCooldownUntil.set(cooldownKey(model, true), retryAt);
  }
  console.warn(
    `[gemini-models] ${key} quota exceeded; cooling down for ${Math.round(cooldownMs / 1000)}s and stepping to next available tier.`,
  );
  return retryAt;
}

export function clearModelQuotaCooldown(
  model: string,
  useSearch = false,
): void {
  const key = cooldownKey(model, useSearch);
  if (quotaCooldownUntil.delete(key)) {
    console.info(
      `[gemini-models] ${key} recovered; restored to active priority.`,
    );
  }
  if (useSearch) {
    quotaCooldownUntil.delete(cooldownKey(model, false));
  }
}

export function isModelInQuotaCooldown(
  model: string,
  useSearch = false,
): boolean {
  const now = Date.now();
  const baseKey = cooldownKey(model, false);
  const baseRetryAt = quotaCooldownUntil.get(baseKey);
  if (baseRetryAt !== undefined) {
    if (now < baseRetryAt) return true;
    quotaCooldownUntil.delete(baseKey);
  }

  if (useSearch) {
    const searchKey = cooldownKey(model, true);
    const searchRetryAt = quotaCooldownUntil.get(searchKey);
    if (searchRetryAt !== undefined) {
      if (now < searchRetryAt) return true;
      quotaCooldownUntil.delete(searchKey);
    }
  }

  return false;
}

/**
 * Returns deduplicated models ordered with non-cooldown models first (preserving
 * tier priority), followed by any models currently in cooldown sorted by
 * earliest expiry as a last-resort fallback.
 */
export function getPrioritizedModels(
  models: readonly string[] = GEMINI_MODEL_CHAIN,
  useSearch = false,
): string[] {
  const unique = Array.from(new Set(models.filter(Boolean)));
  const now = Date.now();
  const ready: string[] = [];
  const cooling: Array<{ model: string; retryAt: number }> = [];

  for (const model of unique) {
    const baseRetry = quotaCooldownUntil.get(cooldownKey(model, false)) ?? 0;
    const searchRetry = useSearch
      ? quotaCooldownUntil.get(cooldownKey(model, true)) ?? 0
      : 0;
    const retryAt = Math.max(baseRetry, searchRetry);

    if (retryAt > now) {
      cooling.push({ model, retryAt });
    } else {
      if (baseRetry > 0 && baseRetry <= now) {
        quotaCooldownUntil.delete(cooldownKey(model, false));
      }
      if (useSearch && searchRetry > 0 && searchRetry <= now) {
        quotaCooldownUntil.delete(cooldownKey(model, true));
      }
      ready.push(model);
    }
  }

  cooling.sort((a, b) => a.retryAt - b.retryAt);
  return [...ready, ...cooling.map((entry) => entry.model)];
}

export function shouldUseThinkingLow(model: string): boolean {
  return model === PRIMARY_GEMINI_MODEL;
}

export async function callGeminiWithRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 2,
  baseDelayMs = 900,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (!isTransientUpstreamError(error) || attempt === maxAttempts) {
        throw error;
      }
      const jitter = Math.floor(Math.random() * 250);
      await new Promise((resolve) =>
        setTimeout(resolve, baseDelayMs * attempt + jitter),
      );
    }
  }
  throw lastError;
}
