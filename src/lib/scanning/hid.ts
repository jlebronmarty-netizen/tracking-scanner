export type HidCaptureState = {
  value: string;
  lastSubmittedAt: number;
  lastSubmittedValue: string;
};

export type HidCaptureResult =
  | { type: "update"; state: HidCaptureState }
  | { type: "submit"; state: HidCaptureState; value: string }
  | { type: "ignore"; state: HidCaptureState };

export const initialHidCaptureState: HidCaptureState = {
  value: "",
  lastSubmittedAt: 0,
  lastSubmittedValue: ""
};

export function applyHidKey(
  state: HidCaptureState,
  key: string,
  now: number,
  debounceMs = 700
): HidCaptureResult {
  if (key === "Enter") {
    const value = state.value.trim();
    if (!value) {
      return { type: "ignore", state: { ...state, value: "" } };
    }
    if (value === state.lastSubmittedValue && now - state.lastSubmittedAt < debounceMs) {
      return { type: "ignore", state: { ...state, value: "" } };
    }
    return {
      type: "submit",
      value,
      state: { value: "", lastSubmittedAt: now, lastSubmittedValue: value }
    };
  }

  if (key === "Backspace") {
    return { type: "update", state: { ...state, value: state.value.slice(0, -1) } };
  }

  if (key.length !== 1) {
    return { type: "ignore", state };
  }

  return { type: "update", state: { ...state, value: state.value + key } };
}
