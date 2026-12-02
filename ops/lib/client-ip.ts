// Shared by ops/edge-proxy.ts and apps/web/lib/auth-email.ts without importing filesystem tooling.
import { isIP } from "node:net";

function expandIpv6Tokens(tokens: string[]): number[] {
  const groups: number[] = [];
  for (const token of tokens) {
    if (token.includes(".")) {
      const octets = token.split(".").map((part) => Number.parseInt(part, 10));
      const [a, b, c, d] = octets;
      if (
        a === undefined ||
        b === undefined ||
        c === undefined ||
        d === undefined
      ) {
        return [];
      }
      groups.push((a << 8) | b, (c << 8) | d);
    } else {
      groups.push(Number.parseInt(token, 16));
    }
  }
  return groups;
}

function normalizeIpv6Key(address: string): string | null {
  let leftTokens: string[];
  let rightTokens: string[];
  if (address.includes("::")) {
    const [leftRaw, rightRaw] = address.split("::");
    leftTokens = leftRaw ? leftRaw.split(":") : [];
    rightTokens = rightRaw ? rightRaw.split(":") : [];
  } else {
    leftTokens = address.split(":");
    rightTokens = [];
  }
  const left = expandIpv6Tokens(leftTokens);
  const right = expandIpv6Tokens(rightTokens);
  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;
  const groups = [...left, ...Array<number>(missing).fill(0), ...right];
  if (groups.length !== 8) return null;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
  if (
    g0 === undefined ||
    g1 === undefined ||
    g2 === undefined ||
    g3 === undefined ||
    g4 === undefined ||
    g5 === undefined ||
    g6 === undefined ||
    g7 === undefined
  ) {
    return null;
  }
  // Unmap IPv4-mapped IPv6 addresses (::ffff:0:0/96) to their IPv4 address.
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0xffff
  ) {
    return `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
  }
  // Key IPv6 clients by their /64 prefix so rotating host identifiers stays in one bucket.
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":")}::/64`;
}

export function normalizeRateLimitIp(
  value: string | null | undefined,
): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const family = isIP(trimmed);
  if (family === 4) return trimmed;
  if (family === 6) return normalizeIpv6Key(trimmed.toLowerCase());
  return null;
}
