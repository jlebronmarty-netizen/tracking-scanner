"use client";

import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { defaultSettings, readSettings, type ScannerSettings, writeSettings } from "@/lib/settings";

export default function SettingsPage() {
  const [settings, setSettings] = useState<ScannerSettings>(() =>
    typeof window === "undefined" ? defaultSettings : readSettings()
  );

  function update(next: ScannerSettings) {
    setSettings(next);
    writeSettings(next);
  }

  return (
    <AppShell title="Settings">
      <div className="space-y-4 rounded border border-line bg-white p-4">
        <label className="block text-sm font-bold">
          Display name
          <input
            className="mt-2 h-12 w-full rounded border border-line px-3"
            value={settings.displayName}
            onChange={(event) => update({ ...settings, displayName: event.target.value })}
          />
        </label>
        <Toggle label="Sound feedback" checked={settings.sound} onChange={(checked) => update({ ...settings, sound: checked })} />
        <Toggle label="Vibration feedback" checked={settings.vibration} onChange={(checked) => update({ ...settings, vibration: checked })} />
        <label className="block text-sm font-bold">
          Preferred scanning method
          <select
            className="mt-2 h-12 w-full rounded border border-line px-3"
            value={settings.preferredScanMethod}
            onChange={(event) => update({ ...settings, preferredScanMethod: event.target.value as ScannerSettings["preferredScanMethod"] })}
          >
            <option value="BLUETOOTH_SCANNER">Bluetooth HID scanner</option>
            <option value="CAMERA">Phone camera</option>
            <option value="MANUAL">Manual entry</option>
          </select>
        </label>
      </div>
    </AppShell>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex min-h-12 items-center justify-between gap-3 rounded border border-line px-3 text-sm font-bold">
      {label}
      <input className="h-6 w-6" type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}
