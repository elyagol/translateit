import { useEffect, useState } from "react";

const SETTINGS_KEY = "translateit_settings";

export interface Settings {
  apiKey: string;
  targetLanguage: string;
  autoCopy: boolean;
  hotkey: string;
}

const defaultSettings: Settings = {
  apiKey: "",
  targetLanguage: "iw", // Hebrew (Google uses "iw" not "he")
  autoCopy: false,
  hotkey: "CommandOrControl+Shift+T",
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...defaultSettings, ...JSON.parse(raw) };
  } catch {}
  return defaultSettings;
}

export function saveSettings(settings: Settings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function useSettings() {
  const [settings, setSettings] = useState<Settings>(loadSettings);

  const update = (patch: Partial<Settings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  };

  return { settings, update };
}

export interface TranslationResult {
  originalText: string;
  translatedText: string;
  sourceLanguage: string;
  method: string;
}

// Shared translation result state via localStorage events
const RESULT_KEY = "translateit_result";

export function setSharedResult(result: TranslationResult) {
  localStorage.setItem(RESULT_KEY, JSON.stringify(result));
  window.dispatchEvent(new StorageEvent("storage", { key: RESULT_KEY }));
}

export function useSharedResult() {
  const [result, setResult] = useState<TranslationResult | null>(() => {
    try {
      const raw = localStorage.getItem(RESULT_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key === RESULT_KEY) {
        try {
          setResult(e.newValue ? JSON.parse(e.newValue) : null);
        } catch {}
      }
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }, []);

  return result;
}
