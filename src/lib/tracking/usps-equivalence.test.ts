import { describe, expect, it } from "vitest";
import { areUspsTrackingEquivalent, getUspsTrackingEquivalence, trackingEquivalenceKey } from "./usps-equivalence";

const prefixed = "420007299261290367783449805649";
const base = "9261290367783449805649";

describe("USPS tracking equivalence", () => {
  it("generates aliases for a USPS routing-prefixed value", () => {
    const equivalence = getUspsTrackingEquivalence(prefixed);
    expect(equivalence?.normalized).toBe(prefixed);
    expect(equivalence?.canonical).toBe(base);
    expect(equivalence?.aliases.has(prefixed)).toBe(true);
    expect(equivalence?.aliases.has(base)).toBe(true);
  });

  it.each([
    [prefixed, prefixed],
    [prefixed, base],
    [base, prefixed],
    [base, base]
  ])("matches safe USPS equivalent values %s and %s", (left, right) => {
    expect(areUspsTrackingEquivalent(left, right)).toBe(true);
  });

  it("does not match an unrelated USPS base", () => {
    expect(areUspsTrackingEquivalent(prefixed, "9261290367783449805650")).toBe(false);
  });

  it("does not strip prefixes from non-USPS tracking", () => {
    expect(getUspsTrackingEquivalence("1Z999AA10123456784")).toBeNull();
    expect(trackingEquivalenceKey("1Z999AA10123456784")).toBe("1Z999AA10123456784");
  });

  it("supports observed longer known-form USPS values", () => {
    const full = "4200072900133434650106151107800195";
    const canonical = "00133434650106151107800195";
    expect(getUspsTrackingEquivalence(full)?.canonical).toBe(canonical);
    expect(areUspsTrackingEquivalent(full, canonical)).toBe(true);
  });
});
