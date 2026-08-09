import { normalizeTrackingNumber } from "./normalize";
import { areUspsTrackingEquivalent, getUspsTrackingEquivalence } from "./usps-equivalence";

export type UspsVerificationStatus = "VERIFIED" | "REVIEW_REQUIRED" | "MANUALLY_CONFIRMED" | "RECOVERED";
export type UspsVerificationConfidence = "HIGH" | "MEDIUM" | "REVIEW_REQUIRED";
export type UspsObservationSource = "primary" | "recovery" | "targeted" | "manual";

export type UspsOcrObservation = {
  source: UspsObservationSource;
  rawText: string;
  candidate: string | null;
  normalized: string | null;
  confidence: number | null;
  normalizationReason?: string;
};

export type UspsVerificationResult = {
  status: UspsVerificationStatus;
  confidence: UspsVerificationConfidence;
  confirmedValue: string | null;
  confirmedNormalized: string | null;
  reason: string;
  observations: UspsOcrObservation[];
};

export function verifyUspsArticleObservations(observations: UspsOcrObservation[]): UspsVerificationResult {
  const valid = observations.filter((observation) => observation.normalized);
  if (valid.length === 0) {
    return {
      status: "REVIEW_REQUIRED",
      confidence: "REVIEW_REQUIRED",
      confirmedValue: null,
      confirmedNormalized: null,
      reason: "no readable article number candidate",
      observations
    };
  }

  const counts = countByNormalized(valid);
  const ranked = [...counts.entries()].sort((a, b) => b[1].length - a[1].length || preferFullPrintedValue(b[0], a[0]));
  const [winner, winnerObservations] = ranked[0];
  const tied = ranked.length > 1 && ranked[1][1].length === winnerObservations.length && !areUspsTrackingEquivalent(ranked[1][0], winner);

  if (tied || hasConflictingBase(valid, winner)) {
    return {
      status: "REVIEW_REQUIRED",
      confidence: "REVIEW_REQUIRED",
      confirmedValue: null,
      confirmedNormalized: null,
      reason: "candidate disagreement",
      observations
    };
  }

  const equivalentGroup = valid.filter((observation) => observation.normalized && areUspsTrackingEquivalent(observation.normalized, winner));
  const preferred = preferBestDisplayObservation(equivalentGroup);
  const exactAgreementCount = winnerObservations.length;
  const hasIndependentAgreement = exactAgreementCount >= 2 || equivalentGroup.length >= 2;
  const strongSingle = equivalentGroup.length === 1 && isStrongSingleObservation(equivalentGroup[0]);

  if (hasIndependentAgreement || strongSingle) {
    return {
      status: equivalentGroup.some((observation) => observation.source === "primary") ? "VERIFIED" : equivalentGroup.some((observation) => observation.source === "targeted") ? "RECOVERED" : "VERIFIED",
      confidence: exactAgreementCount >= 2 || equivalentGroup.length >= 2 ? "HIGH" : "MEDIUM",
      confirmedValue: preferred.candidate,
      confirmedNormalized: preferred.normalized,
      reason: exactAgreementCount >= 2 ? `${exactAgreementCount}-pass exact consensus` : equivalentGroup.length >= 2 ? "USPS-equivalent consensus with full printed value preserved" : "single strong geometry-supported observation",
      observations
    };
  }

  return {
    status: "REVIEW_REQUIRED",
    confidence: "REVIEW_REQUIRED",
    confirmedValue: null,
    confirmedNormalized: null,
    reason: "insufficient independent OCR agreement",
    observations
  };
}

export function buildUspsObservation(source: UspsObservationSource, rawText: string, candidate: string | null, confidence: number | null): UspsOcrObservation {
  const normalizedObservation = normalizeUspsOcrObservation(candidate ?? rawText);
  const normalized = normalizedObservation.normalizedCandidate ? normalizeTrackingNumber(normalizedObservation.normalizedCandidate).normalized || null : null;
  return {
    source,
    rawText,
    candidate: normalizedObservation.normalizedCandidate,
    normalized,
    confidence,
    normalizationReason: normalizedObservation.reason
  };
}

export function normalizeUspsOcrObservation(rawText: string): { rawText: string; normalizedCandidate: string | null; reason: string } {
  const withoutLeadingRow = rawText.replace(/^\s*\d{1,3}\s+/, "");
  const cleaned = withoutLeadingRow
    .replace(/[\u0000-\u001f\u007f\ufffd]/g, " ")
    .replace(/[^\dA-Z\s-]/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();

  const candidates = [
    ...extractContiguousNumericCandidates(cleaned),
    ...extractJoinedNumericTokenCandidates(cleaned)
  ];
  const ranked = [...new Set(candidates)]
    .filter((candidate) => candidate.length >= 20 && candidate.length <= 34)
    .sort((a, b) => scoreCandidate(b) - scoreCandidate(a) || b.length - a.length);
  const winner = ranked[0] ?? null;
  return {
    rawText,
    normalizedCandidate: winner,
    reason: winner ? "normalized USPS numeric candidate isolated from row OCR" : "no plausible USPS numeric candidate"
  };
}

function countByNormalized(observations: UspsOcrObservation[]) {
  const counts = new Map<string, UspsOcrObservation[]>();
  for (const observation of observations) {
    if (!observation.normalized) continue;
    counts.set(observation.normalized, [...(counts.get(observation.normalized) ?? []), observation]);
  }
  return counts;
}

function hasConflictingBase(observations: UspsOcrObservation[], winner: string) {
  const winnerBase = getUspsTrackingEquivalence(winner)?.canonical;
  if (!winnerBase) return observations.some((observation) => observation.normalized !== winner);
  return observations.some((observation) => {
    if (!observation.normalized) return false;
    const candidateBase = getUspsTrackingEquivalence(observation.normalized)?.canonical;
    return candidateBase !== winnerBase;
  });
}

function preferBestDisplayObservation(observations: UspsOcrObservation[]) {
  return [...observations].sort((a, b) => preferFullPrintedValue(a.normalized ?? "", b.normalized ?? ""))[0];
}

function preferFullPrintedValue(a: string, b: string) {
  const aHasPrefix = Boolean(getUspsTrackingEquivalence(a)?.hasRoutingPrefix);
  const bHasPrefix = Boolean(getUspsTrackingEquivalence(b)?.hasRoutingPrefix);
  if (aHasPrefix !== bHasPrefix) return aHasPrefix ? -1 : 1;
  return b.length - a.length;
}

function isStrongSingleObservation(observation: UspsOcrObservation) {
  if (!observation.normalized) return false;
  const equivalence = getUspsTrackingEquivalence(observation.normalized);
  const hasKnownStructure = Boolean(equivalence) || /^[0-9]{20,34}$/.test(observation.normalized);
  const confidenceOk = observation.confidence === null || observation.confidence >= 45 || Boolean(equivalence?.hasRoutingPrefix);
  return hasKnownStructure && confidenceOk;
}

function extractContiguousNumericCandidates(value: string) {
  return value.match(/[0-9]{20,34}/g) ?? [];
}

function extractJoinedNumericTokenCandidates(value: string) {
  const tokens = [...value.matchAll(/[0-9]+/g)].map((match) => ({
    value: match[0],
    index: match.index ?? 0
  }));
  const candidates: string[] = [];
  for (let start = 0; start < tokens.length; start += 1) {
    let combined = "";
    let previousEnd = tokens[start].index;
    for (let index = start; index < tokens.length; index += 1) {
      const token = tokens[index];
      const gapText = value.slice(previousEnd, token.index);
      if (index > start && !isJoinableNumericGap(gapText, combined, token.value)) break;
      combined += token.value;
      previousEnd = token.index + token.value.length;
      if (combined.length >= 20 && combined.length <= 34) candidates.push(combined);
      if (combined.length >= 34) break;
    }
  }
  return candidates;
}

function isJoinableNumericGap(gapText: string, current: string, nextToken: string) {
  if (!/^[\s-]+$/.test(gapText)) return false;
  return nextToken.length >= 3 || current.length < 22;
}

function scoreCandidate(candidate: string) {
  let score = candidate.length;
  const equivalence = getUspsTrackingEquivalence(candidate);
  if (equivalence?.hasRoutingPrefix) score += 100;
  if (equivalence) score += 50;
  return score;
}
