"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff } from "lucide-react";

export function CameraScanner({ active, onDetected }: { active: boolean; onDetected: (value: string, format: string | null) => void }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState("");
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    if (!active || !videoRef.current) return;
    const video = videoRef.current;
    let controls: { stop: () => void } | null = null;
    let cancelled = false;

    async function start() {
      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const reader = new BrowserMultiFormatReader();
        controls = await reader.decodeFromVideoDevice(undefined, video, (result) => {
          if (!result || locked) return;
          setLocked(true);
          onDetected(result.getText(), result.getBarcodeFormat()?.toString() ?? null);
          window.setTimeout(() => setLocked(false), 1200);
        });
      } catch (caught) {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "Camera unavailable.");
      }
    }

    start();
    return () => {
      cancelled = true;
      controls?.stop();
    };
  }, [active, locked, onDetected]);

  if (!active) return null;

  return (
    <section className="rounded border border-line bg-white p-3">
      <div className="mb-2 flex items-center gap-2 font-bold">
        {error ? <CameraOff className="text-danger" /> : <Camera className="text-brand" />}
        Camera Scanner
      </div>
      {error ? <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-danger">{error}</p> : null}
      <video ref={videoRef} className="aspect-video w-full rounded bg-black object-cover" muted playsInline />
    </section>
  );
}
