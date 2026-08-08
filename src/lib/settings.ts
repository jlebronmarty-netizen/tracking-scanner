"use client";

export type ScannerSettings = {
  sound: boolean;
  vibration: boolean;
  preferredScanMethod: "BLUETOOTH_SCANNER" | "CAMERA" | "MANUAL";
  displayName: string;
};

const settingsKey = "tracking-scanner.settings";

export const defaultSettings: ScannerSettings = {
  sound: true,
  vibration: true,
  preferredScanMethod: "BLUETOOTH_SCANNER",
  displayName: ""
};

export function readSettings(): ScannerSettings {
  if (typeof window === "undefined") return defaultSettings;
  const stored = window.localStorage.getItem(settingsKey);
  if (!stored) return defaultSettings;
  try {
    return { ...defaultSettings, ...(JSON.parse(stored) as Partial<ScannerSettings>) };
  } catch {
    return defaultSettings;
  }
}

export function writeSettings(settings: ScannerSettings) {
  window.localStorage.setItem(settingsKey, JSON.stringify(settings));
}
