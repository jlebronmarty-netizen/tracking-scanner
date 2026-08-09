import { describe, expect, it } from "vitest";
import { buildUspsObservation, normalizeUspsOcrObservation, verifyUspsArticleObservations } from "./usps-verification";

const full = "420007299261290367783449805649";
const base = "9261290367783449805649";

describe("USPS OCR verification", () => {
  it("isolates numeric candidates from trailing checkmark and scribble artifacts", () => {
    expect(normalizeUspsOcrObservation(`${full} ✓`).normalizedCandidate).toBe(full);
    expect(normalizeUspsOcrObservation(`${full} +`).normalizedCandidate).toBe(full);
    expect(normalizeUspsOcrObservation(`${full} ~ '"`).normalizedCandidate).toBe(full);
  });

  it("joins internal numeric whitespace and split tokens for known USPS rows", () => {
    expect(normalizeUspsOcrObservation("42000729926 1290367783449805649").normalizedCandidate).toBe(full);
    expect(normalizeUspsOcrObservation("420007299261290 367783449805649").normalizedCandidate).toBe(full);
  });

  it("does not append an isolated trailing digit artifact", () => {
    expect(normalizeUspsOcrObservation(`${full} 2`).normalizedCandidate).toBe(full);
  });

  it("preserves raw OCR text while comparing normalized candidates", () => {
    const raw = `${full} «~~`;
    const observation = buildUspsObservation("primary", raw, raw, 52);
    expect(observation.rawText).toBe(raw);
    expect(observation.candidate).toBe(full);
    expect(observation.normalized).toBe(full);
  });

  it("medium-verifies a clean full-routing candidate even when nearby marks lower line confidence", () => {
    const result = verifyUspsArticleObservations([
      buildUspsObservation("primary", `${full} +~`, `${full} +~`, 18)
    ]);

    expect(result.status).toBe("VERIFIED");
    expect(result.confidence).toBe("MEDIUM");
    expect(result.confirmedNormalized).toBe(full);
  });

  it("still requires review for low-confidence base-only single observations", () => {
    expect(verifyUspsArticleObservations([
      buildUspsObservation("primary", `${base} +~`, `${base} +~`, 18)
    ]).status).toBe("REVIEW_REQUIRED");
  });

  it("verifies exact full-prefixed agreement and preserves full value", () => {
    const result = verifyUspsArticleObservations([
      buildUspsObservation("primary", full, full, 91),
      buildUspsObservation("targeted", full, full, 88)
    ]);

    expect(result.status).toBe("VERIFIED");
    expect(result.confidence).toBe("HIGH");
    expect(result.confirmedNormalized).toBe(full);
  });

  it("prefers full printed value when another pass sees only the equivalent USPS base", () => {
    const result = verifyUspsArticleObservations([
      buildUspsObservation("primary", full, full, 92),
      buildUspsObservation("targeted", base, base, 86)
    ]);

    expect(result.status).toBe("VERIFIED");
    expect(result.confirmedNormalized).toBe(full);
    expect(result.reason).toContain("USPS-equivalent consensus");
  });

  it("does not invent a prefix when no OCR pass saw it", () => {
    const result = verifyUspsArticleObservations([
      buildUspsObservation("primary", base, base, 92),
      buildUspsObservation("targeted", base, base, 85)
    ]);

    expect(result.status).toBe("VERIFIED");
    expect(result.confirmedNormalized).toBe(base);
  });

  it("requires review when full values differ by one digit", () => {
    const result = verifyUspsArticleObservations([
      buildUspsObservation("primary", full, full, 92),
      buildUspsObservation("targeted", "420007299261290367783449805648", "420007299261290367783449805648", 88)
    ]);

    expect(result.status).toBe("REVIEW_REQUIRED");
    expect(result.confirmedNormalized).toBeNull();
    expect(result.reason).toBe("candidate disagreement");
  });

  it("requires review when the USPS base differs by one digit", () => {
    const result = verifyUspsArticleObservations([
      buildUspsObservation("primary", full, full, 92),
      buildUspsObservation("targeted", "9261290367783449805648", "9261290367783449805648", 88)
    ]);

    expect(result.status).toBe("REVIEW_REQUIRED");
  });

  it("requires review for missing or extra digit disagreement", () => {
    expect(verifyUspsArticleObservations([
      buildUspsObservation("primary", full, full, 92),
      buildUspsObservation("targeted", full.slice(0, -1), full.slice(0, -1), 82)
    ]).status).toBe("REVIEW_REQUIRED");

    expect(verifyUspsArticleObservations([
      buildUspsObservation("primary", full, full, 92),
      buildUspsObservation("targeted", `${full}9`, `${full}9`, 82)
    ]).status).toBe("REVIEW_REQUIRED");
  });
});
