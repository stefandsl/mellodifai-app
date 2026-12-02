// Per-process sliding windows guard against runaway callers; the database holds daily tool limits.
const maxKeys = 10_000;
const limits = {
  read: { max: 60, windowMs: 60_000, hits: new Map<string, number[]>() },
  write: { max: 10, windowMs: 60_000, hits: new Map<string, number[]>() },
  reservation: {
    max: 20,
    windowMs: 3_600_000,
    hits: new Map<string, number[]>(),
  },
  signIn: { max: 5, windowMs: 15 * 60_000, hits: new Map<string, number[]>() },
  signInIpHourly: {
    max: 15,
    windowMs: 3_600_000,
    hits: new Map<string, number[]>(),
  },
  signInHourly: {
    max: 300,
    windowMs: 3_600_000,
    hits: new Map<string, number[]>(),
  },
  signInCode: {
    max: 5,
    windowMs: 15 * 60_000,
    hits: new Map<string, number[]>(),
  },
};

// Growing wait between sign-in codes per email: after the initial free burst,
// consecutive codes require 30s, 60s, 120s, 240s, capped at 5 minutes (300s).
// The streak decays after one hour without sends so an owner is never locked out for an hour.
const EMAIL_COOLDOWN_BASE_MS = 30_000;
const EMAIL_COOLDOWN_MAX_MS = 5 * 60_000;
const EMAIL_COOLDOWN_DECAY_MS = 3_600_000;
const emailCooldownHits = new Map<string, number[]>();

export function resetRateLimitsForTests(): void {
  for (const bucket of Object.values(limits)) bucket.hits.clear();
  emailCooldownHits.clear();
}

function reclaimExpired(
  hits: Map<string, number[]>,
  windowMs: number,
  now: number,
): number {
  let earliestExpiry = Number.POSITIVE_INFINITY;
  for (const [identity, timestamps] of hits) {
    const expiresAt = timestamps[timestamps.length - 1] + windowMs;
    if (expiresAt <= now) hits.delete(identity);
    else earliestExpiry = Math.min(earliestExpiry, expiresAt);
  }
  return earliestExpiry;
}

export function checkRateLimit(
  key: string,
  kind: keyof typeof limits,
  maxOverride?: number,
): { ok: true } | { ok: false; retryAfter: number } {
  const { max: defaultMax, windowMs, hits } = limits[kind];
  const max = maxOverride ?? defaultMax;
  const now = Date.now();
  // Reclaim expired identities before admitting new ones at capacity. Never
  // evict an active identity, since that would reset its rate limit.
  if (!hits.has(key) && hits.size >= maxKeys) {
    const earliestExpiry = reclaimExpired(hits, windowMs, now);
    if (hits.size >= maxKeys) {
      return {
        ok: false,
        retryAfter: Math.ceil((earliestExpiry - now) / 1000),
      };
    }
  }
  const recent = (hits.get(key) ?? []).filter((at) => now - at < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return {
      ok: false,
      retryAfter: Math.ceil((recent[0] + windowMs - now) / 1000),
    };
  }
  return { ok: true };
}

export function recordRateLimit(key: string, kind: keyof typeof limits): void {
  const { windowMs, hits } = limits[kind];
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((at) => now - at < windowMs);
  hits.set(key, [...recent, now]);
}

export function rateLimit(
  key: string,
  kind: keyof typeof limits,
  maxOverride?: number,
): { ok: true } | { ok: false; retryAfter: number } {
  const result = checkRateLimit(key, kind, maxOverride);
  if (!result.ok) return result;
  recordRateLimit(key, kind);
  return { ok: true };
}

export function checkEmailSendCooldown(
  key: string,
  freeBurst: number,
): { ok: true } | { ok: false; retryAfter: number } {
  const now = Date.now();
  if (!emailCooldownHits.has(key) && emailCooldownHits.size >= maxKeys) {
    const earliestExpiry = reclaimExpired(
      emailCooldownHits,
      EMAIL_COOLDOWN_DECAY_MS,
      now,
    );
    if (emailCooldownHits.size >= maxKeys) {
      return {
        ok: false,
        retryAfter: Math.ceil((earliestExpiry - now) / 1000),
      };
    }
  }
  const recent = (emailCooldownHits.get(key) ?? []).filter(
    (at) => now - at < EMAIL_COOLDOWN_DECAY_MS,
  );
  if (recent.length === 0) {
    emailCooldownHits.delete(key);
    return { ok: true };
  }
  emailCooldownHits.set(key, recent);
  if (recent.length < freeBurst) return { ok: true };
  const step = recent.length - freeBurst;
  const waitMs = Math.min(
    EMAIL_COOLDOWN_BASE_MS * 2 ** step,
    EMAIL_COOLDOWN_MAX_MS,
  );
  const lastAt = recent[recent.length - 1];
  const remainingMs = lastAt + waitMs - now;
  if (remainingMs > 0) {
    return {
      ok: false,
      retryAfter: Math.ceil(remainingMs / 1000),
    };
  }
  return { ok: true };
}

export function recordEmailSendCooldown(key: string): void {
  const now = Date.now();
  const recent = (emailCooldownHits.get(key) ?? []).filter(
    (at) => now - at < EMAIL_COOLDOWN_DECAY_MS,
  );
  emailCooldownHits.set(key, [...recent, now]);
}
