import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useEffect, useRef, useState } from "react";
import { loadSettings } from "../lib/store";

interface Point { x: number; y: number }
interface Rect { x: number; y: number; width: number; height: number }

type Phase = "idle" | "dragging" | "processing";

export default function SelectionOverlay() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [start, setStart] = useState<Point | null>(null);
  const [current, setCurrent] = useState<Point | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Fill the canvas to cover the entire screen
  useEffect(() => {
    const resize = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      drawOverlay(canvas, null);
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  // Listen for the start-selection event from Rust
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen("start-selection", async () => {
      setPhase("idle");
      setStart(null);
      setCurrent(null);
      setError(null);
      // Maximize the selection window to fullscreen
      const win = getCurrentWebviewWindow();
      await win.setFullscreen(true);
    }).then((fn) => { unlisten = fn; });
    return () => { unlisten?.(); };
  }, []);

  // Redraw canvas when drag selection changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = start && current ? buildRect(start, current) : null;
    drawOverlay(canvas, rect);
  }, [start, current]);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (phase !== "idle") return;
    setPhase("dragging");
    setStart({ x: e.clientX, y: e.clientY });
    setCurrent({ x: e.clientX, y: e.clientY });
    setError(null);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (phase !== "dragging" || !start) return;
    setCurrent({ x: e.clientX, y: e.clientY });
  };

  const handleMouseUp = async (e: React.MouseEvent) => {
    if (phase !== "dragging" || !start) return;
    const end = { x: e.clientX, y: e.clientY };
    const rect = buildRect(start, end);

    if (rect.width < 10 || rect.height < 10) {
      // Too small – cancel
      cancel();
      return;
    }

    setPhase("processing");

    try {
      const settings = loadSettings();
      // Get the device pixel ratio for Retina screens
      const dpr = window.devicePixelRatio || 1;
      const screenRect = {
        x: Math.round(rect.x * dpr),
        y: Math.round(rect.y * dpr),
        width: Math.round(rect.width * dpr),
        height: Math.round(rect.height * dpr),
      };

      // Hide selection window before screenshot
      const win = getCurrentWebviewWindow();
      await win.hide();

      // Give the OS a moment to fully hide our overlay
      await delay(150);

      // Capture the region
      const imageBase64: string = await invoke("capture_screen_region", {
        rect: screenRect,
      });

      // Run the full OCR + translate pipeline
      const result = await invoke("process_screenshot", {
        imageBase64,
        targetLang: settings.targetLanguage,
        apiKey: settings.apiKey,
      });

      // Store result and show translation window
      localStorage.setItem("translateit_result", JSON.stringify(result));
      await invoke("show_translation_window");

    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      const win = getCurrentWebviewWindow();
      await win.show();
      setPhase("idle");
      setStart(null);
      setCurrent(null);
    }
  };

  const cancel = async () => {
    const win = getCurrentWebviewWindow();
    await win.hide();
    await win.setFullscreen(false);
    setPhase("idle");
    setStart(null);
    setCurrent(null);
  };

  // Cancel with Escape
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancel();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const selectionRect = start && current ? buildRect(start, current) : null;

  return (
    <div className="fixed inset-0 w-screen h-screen" style={{ cursor: phase === "processing" ? "wait" : "crosshair" }}>
      {/* Dark overlay canvas */}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
      />

      {/* Selection highlight box */}
      {selectionRect && phase === "dragging" && (
        <div
          className="absolute pointer-events-none"
          style={{
            left: selectionRect.x,
            top: selectionRect.y,
            width: selectionRect.width,
            height: selectionRect.height,
            border: "2px solid rgba(99, 179, 237, 0.9)",
            background: "rgba(99, 179, 237, 0.08)",
            borderRadius: 4,
            boxShadow: "0 0 0 1px rgba(0,0,0,0.3), inset 0 0 0 1px rgba(255,255,255,0.1)",
          }}
        />
      )}

      {/* Size label */}
      {selectionRect && phase === "dragging" && (
        <div
          className="absolute pointer-events-none text-xs font-mono text-white"
          style={{
            left: selectionRect.x + selectionRect.width / 2,
            top: selectionRect.y - 24,
            transform: "translateX(-50%)",
            background: "rgba(0,0,0,0.6)",
            padding: "2px 8px",
            borderRadius: 4,
            backdropFilter: "blur(8px)",
          }}
        >
          {Math.round(selectionRect.width)} × {Math.round(selectionRect.height)}
        </div>
      )}

      {/* Instructions */}
      {phase === "idle" && !error && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="text-center" style={{
            background: "rgba(0,0,0,0.55)",
            backdropFilter: "blur(20px)",
            borderRadius: 16,
            padding: "20px 32px",
            border: "1px solid rgba(255,255,255,0.1)",
          }}>
            <p className="text-white text-lg font-medium mb-1">Drag to select an area to translate</p>
            <p className="text-white/50 text-sm">Press Esc to cancel</p>
          </div>
        </div>
      )}

      {/* Processing spinner */}
      {phase === "processing" && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="text-center" style={{
            background: "rgba(0,0,0,0.55)",
            backdropFilter: "blur(20px)",
            borderRadius: 16,
            padding: "20px 32px",
            border: "1px solid rgba(255,255,255,0.1)",
          }}>
            <div className="flex items-center gap-3 text-white">
              <Spinner />
              <span className="text-base font-medium">Translating...</span>
            </div>
          </div>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="text-center" style={{
            background: "rgba(220,38,38,0.15)",
            backdropFilter: "blur(20px)",
            borderRadius: 16,
            padding: "20px 32px",
            border: "1px solid rgba(220,38,38,0.3)",
          }}>
            <p className="text-red-300 text-base font-medium mb-3">{error}</p>
            <button
              onClick={cancel}
              className="text-white/70 text-sm underline hover:text-white"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function buildRect(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

function drawOverlay(canvas: HTMLCanvasElement, selection: Rect | null) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Dark semi-transparent overlay
  ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
  if (selection && selection.width > 0 && selection.height > 0) {
    // Draw overlay with a "hole" for the selection
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    ctx.rect(selection.x, selection.y, selection.width, selection.height);
    ctx.fill("evenodd");
  } else {
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
}

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function Spinner() {
  return (
    <svg className="animate-spin" width="20" height="20" viewBox="0 0 24 24" fill="none">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="white" strokeWidth="4" />
      <path className="opacity-75" fill="white" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  );
}
