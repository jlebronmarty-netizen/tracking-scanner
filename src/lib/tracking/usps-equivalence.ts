import { normalizeTrackingNumber } from "./normalize";

export type UspsTrackingEquivalence = {
  normalized: string;
  canonical: string;
  aliases: Set<string>;
  hasRoutingPrefix: boolean;
};

const uspsRoutingPrefix = /^420\d{5}/;
const plausibleUspsBase = /^\d{20,26}$/;

export function getUspsTrackingEquivalence(raw: string): UspsTrackingEquivalence | null {
  const normalized = normalizeTrackingNumber(raw).normalized;
  if (!/^\d+$/.test(normalized)) return null;

  const aliases = new Set([normalized]);
  const routingPrefix = normalized.match(uspsRoutingPrefix)?.[0] ?? null;
  if (routingPrefix) {
    const base = normalized.slice(routingPrefix.length);
    if (isPlausibleUspsBase(base)) {
      aliases.add(base);
      return { normalized, canonical: base, aliases, hasRoutingPrefix: true };
    }
  }

  if (isPlausibleUspsBase(normalized)) {
    return { normalized, canonical: normalized, aliases, hasRoutingPrefix: false };
  }

  return null;
}

export function areUspsTrackingEquivalent(a: string, b: string) {
  const left = getUspsTrackingEquivalence(a);
  const right = getUspsTrackingEquivalence(b);
  if (!left || !right) return false;
  if (left.normalized === right.normalized) return true;
  if (left.hasRoutingPrefix && left.canonical === right.normalized) return true;
  if (right.hasRoutingPrefix && right.canonical === left.normalized) return true;
  return setsIntersect(left.aliases, right.aliases);
}

export function trackingEquivalenceKey(raw: string) {
  const equivalence = getUspsTrackingEquivalence(raw);
  return equivalence?.canonical ?? normalizeTrackingNumber(raw).normalized;
}

function isPlausibleUspsBase(value: string) {
  return plausibleUspsBase.test(value);
}

function setsIntersect(a: Set<string>, b: Set<string>) {
  for (const value of a) {
    if (b.has(value)) return true;
  }
  return false;
}
