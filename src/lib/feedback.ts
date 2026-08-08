"use client";

import type { MatchStatus } from "@/types/database";

export function playScanFeedback(status: MatchStatus, options: { sound: boolean; vibration: boolean }) {
  if (options.vibration && "vibrate" in navigator) {
    const pattern = status === "MATCHED" ? [60] : status === "DUPLICATE" ? [80, 50, 80] : [180, 80, 180];
    navigator.vibrate(pattern);
  }

  if (!options.sound) return;
  const audioContext = new AudioContext();
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.frequency.value = status === "MATCHED" ? 880 : status === "DUPLICATE" ? 520 : 220;
  gain.gain.setValueAtTime(0.08, audioContext.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + 0.16);
  oscillator.start();
  oscillator.stop(audioContext.currentTime + 0.16);
}
