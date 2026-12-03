// Per-process sliding windows guard against runaway callers; the database holds daily tool limits.
export const RATE_LIMIT_MAX_KEYS = 10_000;
const maxKeys = RATE_LIMIT_MAX_KEYS;

export type RateLimitCapacityOptions = {
  allowWhenFull?: boolean;
};

const limits = {
  read: { max: 60, windowMs: 60_000, hits: new Map<string, number[]>() },
  write: { max: 10, windowMs: 60_000, hits: new Map<string, number[]>() },
  reservation: {
    max: 20,
    windowMs: 3_600_000,
    hits: new Map<string, number[]>(),
  },
  signIn: { max: 5, windowMs: 15 * 60_000, hits: new Map<string, number[]>() },
  signInNetworkHourly: {
    max: 256,
    windowMs: 3_600_000,
    hits: new Map<string, number[]>(),
  },
  signInCodeNetwork: {
    max: 256,
    windowMs: 3_600_000,
    hits: new Map<string, number[]>(),
  },
  signInIpHourly: {
    max: 15,
    windowMs: 3_600_000,
    hits: new Map<string, number[]>(),
  },
  signInHourly: {
    max: 20,
    windowMs: 3_600_000,
    hits: new Map<string, number[]>(),
  },
  signInCodeIp: {
    max: 20,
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
// The streak decays after one hour without sends so cooldown waits never reach an hour.
const EMAIL_COOLDOWN_BASE_MS = 30_000;
const EMAIL_COOLDOWN_MAX_MS = 5 * 60_000;
const EMAIL_COOLDOWN_DECAY_MS = 3_600_000;
const emailCooldownHits = new Map<string, number[]>();

// Per-email code verification attempts across all client IPs. Once an email reaches
// MAX_EMAIL_CODE_FAILURES failed attempts against the active code, that code is
// invalidated until a fresh code is issued (new sends are never blocked by this counter).
// Retention matches GoTrue's 1-hour OTP expiry so an invalidated code never revives.
export const MAX_EMAIL_CODE_FAILURES = 10;
const EMAIL_CODE_FAILURE_WINDOW_MS = 3_600_000;
const emailCodeFailures = new Map<
  string,
  { count: number; updatedAt: number }
>();

export function resetRateLimitsForTests(): void {
  for (const bucket of Object.values(limits)) bucket.hits.clear();
  emailCooldownHits.clear();
  emailCodeFailures.clear();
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
  options?: RateLimitCapacityOptions,
): { ok: true } | { ok: false; retryAfter: number } {
  const { max: defaultMax, windowMs, hits } = limits[kind];
  const max = maxOverride ?? defaultMax;
  const now = Date.now();
  // Reclaim expired identities before admitting new ones at capacity. Never
  // evict an active identity, since that would reset its rate limit.
  if (!hits.has(key) && hits.size >= maxKeys) {
    const earliestExpiry = reclaimExpired(hits, windowMs, now);
    if (hits.size >= maxKeys && !options?.allowWhenFull) {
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

export function reserveRateLimit(
  key: string,
  kind: keyof typeof limits,
  maxOverride?: number,
  options?: RateLimitCapacityOptions,
): { ok: true; release: () => void } | { ok: false; retryAfter: number } {
  const result = checkRateLimit(key, kind, maxOverride, options);
  if (!result.ok) return result;
  const { windowMs, hits } = limits[kind];
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((at) => now - at < windowMs);
  recent.push(now);
  hits.set(key, recent);
  let released = false;
  return {
    ok: true,
    release: () => {
      if (released) return;
      released = true;
      const current = hits.get(key);
      if (!current) return;
      const index = current.lastIndexOf(now);
      if (index === -1) return;
      current.splice(index, 1);
      if (current.length === 0) hits.delete(key);
    },
  };
}

export function rateLimit(
  key: string,
  kind: keyof typeof limits,
  maxOverride?: number,
  options?: RateLimitCapacityOptions,
): { ok: true } | { ok: false; retryAfter: number } {
  const result = checkRateLimit(key, kind, maxOverride, options);
  if (!result.ok) return result;
  recordRateLimit(key, kind);
  return { ok: true };
}

export function reserveEmailCodeAttempt(
  email: string,
  maxFailures = MAX_EMAIL_CODE_FAILURES,
  options?: RateLimitCapacityOptions,
): { ok: true; release: () => void } | { ok: false } {
  const now = Date.now();
  const existing = emailCodeFailures.get(email);
  if (existing && now - existing.updatedAt >= EMAIL_CODE_FAILURE_WINDOW_MS) {
    emailCodeFailures.delete(email);
  }
  const current = emailCodeFailures.get(email);
  if (!current && emailCodeFailures.size >= maxKeys) {
    for (const [identity, entry] of emailCodeFailures) {
      if (now - entry.updatedAt >= EMAIL_CODE_FAILURE_WINDOW_MS) {
        emailCodeFailures.delete(identity);
      }
    }
    if (emailCodeFailures.size >= maxKeys && !options?.allowWhenFull) {
      return { ok: false };
    }
  }
  const count = current?.count ?? 0;
  if (count >= maxFailures) {
    return { ok: false };
  }
  const entry = current ?? { count: 0, updatedAt: now };
  entry.count = count + 1;
  entry.updatedAt = now;
  emailCodeFailures.set(email, entry);
  let released = false;
  return {
    ok: true,
    release: () => {
      if (released) return;
      released = true;
      if (emailCodeFailures.get(email) !== entry) return;
      entry.count -= 1;
      if (entry.count <= 0) emailCodeFailures.delete(email);
    },
  };
}

export function resetEmailCodeFailures(email: string): void {
  emailCodeFailures.delete(email);
}

export function checkEmailSendCooldown(
  key: string,
  freeBurst: number,
  options?: RateLimitCapacityOptions,
): { ok: true } | { ok: false; retryAfter: number } {
  const now = Date.now();
  if (!emailCooldownHits.has(key) && emailCooldownHits.size >= maxKeys) {
    const earliestExpiry = reclaimExpired(
      emailCooldownHits,
      EMAIL_COOLDOWN_DECAY_MS,
      now,
    );
    if (emailCooldownHits.size >= maxKeys && !options?.allowWhenFull) {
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
