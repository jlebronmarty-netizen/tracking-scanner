import { describe, expect, it } from "vitest";
import { applyHidKey, initialHidCaptureState } from "./hid";

describe("HID scanner capture", () => {
  it("submits a complete barcode when Enter is received and clears input", () => {
    let state = initialHidCaptureState;
    for (const key of "1Z999AA10123456784") {
      const result = applyHidKey(state, key, 1000);
      state = result.state;
    }
    const submit = applyHidKey(state, "Enter", 1200);
    expect(submit.type).toBe("submit");
    expect(submit.state.value).toBe("");
    if (submit.type === "submit") {
      expect(submit.value).toBe("1Z999AA10123456784");
    }
  });

  it("ignores empty Enter presses", () => {
    const result = applyHidKey(initialHidCaptureState, "Enter", 1000);
    expect(result.type).toBe("ignore");
    expect(result.state.value).toBe("");
  });

  it("debounces accidental immediate duplicate submissions", () => {
    const state = { value: "9400111899223856928499", lastSubmittedAt: 1000, lastSubmittedValue: "9400111899223856928499" };
    const result = applyHidKey(state, "Enter", 1200);
    expect(result.type).toBe("ignore");
  });

  it("allows sequential different scans without manual submit", () => {
    let state = initialHidCaptureState;
    for (const key of "123456789012") state = applyHidKey(state, key, 1000).state;
    const first = applyHidKey(state, "Enter", 1100);
    expect(first.type).toBe("submit");

    state = first.state;
    for (const key of "JD014600003828491234") state = applyHidKey(state, key, 1800).state;
    const second = applyHidKey(state, "Enter", 1900);
    expect(second.type).toBe("submit");
  });
});
