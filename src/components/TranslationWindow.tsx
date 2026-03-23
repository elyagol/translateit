import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { useEffect, useState } from "react";
import { loadSettings, saveSettings, TranslationResult } from "../lib/store";

type Tab = "translation" | "settings";
type Status = "idle" | "translating" | "error";

export default function TranslationWindow() {
  const [result, setResult]       = useState<TranslationResult | null>(null);
  const [tab, setTab]             = useState<Tab>("translation");
  const [status, setStatus]       = useState<Status>("idle");
  const [errorMsg, setErrorMsg]   = useState<string>("");
  const [copied, setCopied]       = useState(false);
  const [settings, setSettings]   = useState(loadSettings);
  const [settingsSaved, setSaved] = useState(false);

  useEffect(() => {
    if (!loadSettings().apiKey) setTab("settings");
  }, []);

  useEffect(() => {
    const unlisteners: (() => void)[] = [];

    listen("trigger-capture", async () => {
      const s = loadSettings();
      setStatus("translating");
      setTab("translation");
      setResult(null);
      try {
        await invoke("capture_and_translate", { apiKey: s.apiKey, targetLang: s.targetLanguage });
      } catch (e) {
        setStatus("error");
        setErrorMsg(String(e));
      }
    }).then(fn => unlisteners.push(fn));

    listen("translation-status", (e: { payload: unknown }) => {
      if (e.payload === "translating") { setStatus("translating"); setResult(null); }
    }).then(fn => unlisteners.push(fn));

    listen<TranslationResult>("translation-result", (e) => {
      setResult(e.payload);
      setStatus("idle");
      setTab("translation");
      if (loadSettings().autoCopy) writeText(e.payload.translatedText).catch(() => {});
    }).then(fn => unlisteners.push(fn));

    listen<string>("translation-error", (e) => {
      setErrorMsg(e.payload);
      setStatus("error");
      setTab("translation");
    }).then(fn => unlisteners.push(fn));

    listen<string>("show-tab", (e) => setTab(e.payload as Tab)).then(fn => unlisteners.push(fn));

    return () => unlisteners.forEach(fn => fn());
  }, []);

  const handleCopy = async () => {
    if (!result) return;
    await writeText(result.translatedText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleClose = async () => {
    setResult(null);
    setStatus("idle");
    await invoke("hide_translation_window");
  };

  const handleNewTranslation = async () => {
    const s = loadSettings();
    setStatus("translating");
    setResult(null);
    setTab("translation");
    try {
      await invoke("capture_and_translate", { apiKey: s.apiKey, targetLang: s.targetLanguage });
    } catch (e) {
      setStatus("error");
      setErrorMsg(String(e));
    }
  };

  return (
    <div className="flex flex-col h-screen w-screen select-none" style={windowStyle}>

      {/* Title bar */}
      <div className="flex items-center justify-between shrink-0"
        style={{ padding: "1rem", paddingBottom: "0.5rem" }}
        data-tauri-drag-region>
        <div className="flex items-center gap-1.5">
          <button onClick={handleClose} className="w-3 h-3 rounded-full group"
            style={{ background: "#ff5f57", border: "none", cursor: "pointer" }} title="Close">
            <span className="hidden group-hover:block text-[7px] font-bold text-black/60 leading-none text-center w-full">✕</span>
          </button>
          <div className="w-3 h-3 rounded-full" style={{ background: "#febc2e" }} />
          <div className="w-3 h-3 rounded-full" style={{ background: "#28c840" }} />
        </div>
        <span style={{ color: "rgba(255,255,255,0.28)", fontSize: 10, fontWeight: 700, letterSpacing: "0.12em" }}>
          TRANSLATEIT
        </span>
        <div className="flex gap-1 p-0.5" style={{ background: "rgba(255,255,255,0.06)" }}>
          <TabPill active={tab === "translation"} onClick={() => setTab("translation")}><GlobeIcon /></TabPill>
          <TabPill active={tab === "settings"}    onClick={() => setTab("settings")}><GearIcon /></TabPill>
        </div>
      </div>

      <div className="flex-1 overflow-hidden flex flex-col">
        {tab === "translation" ? (
          <TranslationTab
            result={result} status={status} errorMsg={errorMsg} copied={copied}
            onCopy={handleCopy} onNew={handleNewTranslation}
            onOpenSettings={() => setTab("settings")}
          />
        ) : (
          <SettingsTab
            settings={settings} onChange={setSettings}
            onSave={() => { saveSettings(settings); setSaved(true); setTimeout(() => setSaved(false), 2000); }}
            saved={settingsSaved}
          />
        )}
      </div>
    </div>
  );
}

// ── Translation Tab ────────────────────────────────────────────────────────────

function TranslationTab({ result, status, errorMsg, copied, onCopy, onNew, onOpenSettings }: {
  result: TranslationResult | null; status: Status; errorMsg: string;
  copied: boolean; onCopy: () => void; onNew: () => void; onOpenSettings: () => void;
}) {
  if (status === "translating") {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3">
        <Spinner size={28} />
        <p style={{ color: "rgba(255,255,255,0.45)", fontSize: 13 }}>Translating...</p>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center" style={{ padding: "1rem" }}>
        <div style={{ fontSize: 28 }}>⚠️</div>
        <p style={{ color: "rgba(255,110,110,0.9)", fontSize: 13, lineHeight: 1.6 }}>{errorMsg}</p>
        <div className="flex gap-2">
          <Btn onClick={onNew}>Try again</Btn>
          <Btn onClick={onOpenSettings} accent>Open Settings</Btn>
        </div>
      </div>
    );
  }

  if (!result) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-5" style={{ padding: "1rem" }}>
        <div style={{
          width: 56, height: 56,
          background: "rgba(99,102,241,0.1)",
          display: "flex", alignItems: "center", justifyContent: "center", fontSize: 26,
        }}>🌐</div>
        <div className="text-center">
          <p style={{ color: "rgba(255,255,255,0.6)", fontSize: 14, fontWeight: 500, marginBottom: 4 }}>
            Ready to translate
          </p>
          <p style={{ color: "rgba(255,255,255,0.28)", fontSize: 12 }}>
            Click the menu bar icon or press ⌘⇧T
          </p>
        </div>
        <div className="flex flex-col items-center gap-2">
          <Btn onClick={onNew} accent>Select Area to Translate</Btn>
          <a
            onClick={() => openUrl("https://elyagol.com")}
            style={{ color: "rgba(255,255,255,0.18)", fontSize: 10, cursor: "pointer",
              textDecoration: "none", letterSpacing: "0.04em" }}
            onMouseEnter={e => (e.currentTarget.style.color = "rgba(255,255,255,0.45)")}
            onMouseLeave={e => (e.currentTarget.style.color = "rgba(255,255,255,0.18)")}
          >
            elyagol.com
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div style={{ padding: "1rem", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
        <SectionLabel>Original · {result.sourceLanguage.toUpperCase()}</SectionLabel>
        <p className="mt-1.5 text-sm leading-relaxed overflow-y-auto max-h-14"
          style={{ color: "rgba(255,255,255,0.42)" }}>
          {result.originalText}
        </p>
      </div>
      <div style={{ padding: "1rem", flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <div className="flex items-center justify-between mb-2">
          <SectionLabel accent>Hebrew · עברית</SectionLabel>
          <span style={{ color: "rgba(255,255,255,0.18)", fontSize: 10 }}>via {result.method}</span>
        </div>
        <p className="overflow-y-auto flex-1" dir="rtl"
          style={{ color: "rgba(255,255,255,0.95)", textAlign: "right",
            fontSize: 22, fontWeight: 600, lineHeight: 1.5,
            fontFamily: "'Helvetica Neue', 'Arial', sans-serif" }}>
          {result.translatedText}
        </p>
      </div>
      <div className="flex items-center justify-end gap-2"
        style={{ padding: "0.75rem 1rem", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
        <IconBtn onClick={onNew} title="New translation"><RefreshIcon /></IconBtn>
        <IconBtn onClick={onCopy} title={copied ? "Copied!" : "Copy"} active={copied}>
          {copied ? <CheckIcon /> : <CopyIcon />}
        </IconBtn>
      </div>
    </div>
  );
}

// ── Settings Tab ───────────────────────────────────────────────────────────────

function SettingsTab({ settings, onChange, onSave, saved }: {
  settings: ReturnType<typeof loadSettings>;
  onChange: (s: ReturnType<typeof loadSettings>) => void;
  onSave: () => void;
  saved: boolean;
}) {
  const [showKey, setShowKey] = useState(false);

  return (
    <div className="flex-1 flex flex-col gap-4 overflow-y-auto" style={{ padding: "1rem" }}>

      <Field
        label="Google API Key"
        hint={
          <span>
            Enable <strong>Translation API</strong> + <strong>Cloud Vision API</strong> in Google Cloud.{" "}
            <a
              onClick={() => openUrl("https://console.cloud.google.com/apis/library")}
              style={{ color: "rgba(165,160,255,0.75)", cursor: "pointer", textDecoration: "underline" }}
            >
              How to get a key →
            </a>
          </span>
        }
      >
        <div className="relative">
          <input
            type={showKey ? "text" : "password"}
            value={settings.apiKey}
            onChange={e => onChange({ ...settings, apiKey: e.target.value })}
            placeholder="AIza..."
            style={{ ...inputStyle, paddingRight: 52 }}
            className="w-full outline-none"
          />
          <button onClick={() => setShowKey(v => !v)} style={{
            position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)",
            color: "rgba(255,255,255,0.3)", fontSize: 10, fontWeight: 700,
            background: "none", border: "none", cursor: "pointer", letterSpacing: "0.06em",
          }}>
            {showKey ? "HIDE" : "SHOW"}
          </button>
        </div>
      </Field>

      <Field label="Translate To">
        <select value={settings.targetLanguage}
          onChange={e => onChange({ ...settings, targetLanguage: e.target.value })}
          style={inputStyle} className="w-full outline-none">
          <option value="iw">Hebrew (עברית)</option>
          <option value="en">English</option>
          <option value="ar">Arabic (العربية)</option>
          <option value="fr">French</option>
          <option value="de">German</option>
          <option value="es">Spanish</option>
          <option value="ru">Russian</option>
          <option value="zh">Chinese</option>
          <option value="ja">Japanese</option>
        </select>
      </Field>

      <div className="flex items-center justify-between py-1">
        <div>
          <p style={{ color: "rgba(255,255,255,0.7)", fontSize: 13, fontWeight: 500 }}>Auto-copy translation</p>
          <p style={{ color: "rgba(255,255,255,0.28)", fontSize: 11, marginTop: 2 }}>Copy to clipboard on every translation</p>
        </div>
        <Toggle value={settings.autoCopy} onChange={v => onChange({ ...settings, autoCopy: v })} />
      </div>

      <div className="flex items-center justify-between py-1">
        <div>
          <p style={{ color: "rgba(255,255,255,0.7)", fontSize: 13, fontWeight: 500 }}>Keyboard shortcut</p>
          <p style={{ color: "rgba(255,255,255,0.28)", fontSize: 11, marginTop: 2 }}>Always active system-wide</p>
        </div>
        <kbd style={{
          background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.12)",
          padding: "3px 8px", fontSize: 12,
          color: "rgba(255,255,255,0.65)", fontFamily: "monospace",
        }}>⌘⇧T</kbd>
      </div>

      <button onClick={onSave} style={{
        marginTop: "auto", padding: "10px 0",
        fontSize: 13, fontWeight: 600, cursor: "pointer",
        background: saved ? "rgba(34,197,94,0.15)" : "rgba(99,102,241,0.2)",
        color: saved ? "rgba(134,239,172,1)" : "rgba(165,160,255,1)",
        border: `1px solid ${saved ? "rgba(34,197,94,0.3)" : "rgba(99,102,241,0.3)"}`,
        transition: "all 0.2s",
      }}>
        {saved ? "✓  Saved!" : "Save Settings"}
      </button>
    </div>
  );
}

// ── Small components ───────────────────────────────────────────────────────────

function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <label style={{ display: "block", color: "rgba(255,255,255,0.45)", fontSize: 11,
        fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 6 }}>
        {label}
      </label>
      {children}
      {hint && <p style={{ color: "rgba(255,255,255,0.22)", fontSize: 10, marginTop: 5, lineHeight: 1.6 }}>{hint}</p>}
    </div>
  );
}

function SectionLabel({ children, accent }: { children: React.ReactNode; accent?: boolean }) {
  return (
    <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase",
      color: accent ? "rgba(165,160,255,0.55)" : "rgba(255,255,255,0.28)" }}>
      {children}
    </span>
  );
}

function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button onClick={() => onChange(!value)} style={{
      width: 40, height: 22, borderRadius: 11, border: "none", cursor: "pointer", flexShrink: 0,
      background: value ? "rgba(99,102,241,0.75)" : "rgba(255,255,255,0.1)",
      position: "relative", transition: "background 0.2s",
    }}>
      <div style={{
        position: "absolute", top: 3, width: 16, height: 16, borderRadius: 8,
        background: "white", transition: "left 0.2s", left: value ? 21 : 3,
      }} />
    </button>
  );
}

function TabPill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} style={{
      width: 28, height: 24, border: "none", cursor: "pointer",
      display: "flex", alignItems: "center", justifyContent: "center",
      background: active ? "rgba(255,255,255,0.1)" : "transparent",
      color: active ? "rgba(255,255,255,0.8)" : "rgba(255,255,255,0.3)",
      transition: "all 0.15s",
    }}>{children}</button>
  );
}

function Btn({ onClick, children, accent }: { onClick: () => void; children: React.ReactNode; accent?: boolean }) {
  return (
    <button onClick={onClick} style={{
      padding: "7px 16px", fontSize: 12, fontWeight: 500, cursor: "pointer",
      background: accent ? "rgba(99,102,241,0.18)" : "rgba(255,255,255,0.07)",
      color: accent ? "rgba(165,160,255,1)" : "rgba(255,255,255,0.55)",
      border: `1px solid ${accent ? "rgba(99,102,241,0.28)" : "rgba(255,255,255,0.1)"}`,
    }}>{children}</button>
  );
}

function IconBtn({ onClick, title, active, children }: {
  onClick: () => void; title: string; active?: boolean; children: React.ReactNode;
}) {
  return (
    <button onClick={onClick} title={title} style={{
      width: 32, height: 32, border: "none", cursor: "pointer",
      display: "flex", alignItems: "center", justifyContent: "center",
      background: active ? "rgba(34,197,94,0.15)" : "rgba(255,255,255,0.06)",
      color: active ? "rgba(134,239,172,1)" : "rgba(255,255,255,0.5)",
    }}>{children}</button>
  );
}

function Spinner({ size = 20 }: { size?: number }) {
  return (
    <svg className="animate-spin" width={size} height={size} viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="10" stroke="rgba(255,255,255,0.12)" strokeWidth="3" />
      <path fill="rgba(165,160,255,0.85)" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  );
}

const p = { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
  strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };

function CopyIcon()    { return <svg {...p}><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>; }
function CheckIcon()   { return <svg {...p} strokeWidth={2.5}><polyline points="20 6 9 17 4 12"/></svg>; }
function RefreshIcon() { return <svg {...p}><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 11-2.12-9.36L23 10"/></svg>; }
function GlobeIcon()   { return <svg {...p}><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z"/></svg>; }
function GearIcon()    { return <svg {...p}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/></svg>; }

const windowStyle: React.CSSProperties = {
  background: "linear-gradient(160deg, rgba(16,16,22,0.97) 0%, rgba(20,20,32,0.97) 100%)",
  border: "1px solid rgba(255,255,255,0.07)",
  boxShadow: "0 32px 80px rgba(0,0,0,0.7), inset 0 0 0 0.5px rgba(255,255,255,0.04)",
  overflow: "hidden",
};

const inputStyle: React.CSSProperties = {
  background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.1)",
  padding: "8px 12px",
  color: "rgba(255,255,255,0.85)", fontSize: 13, width: "100%",
};
