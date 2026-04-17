# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

TranslateIt is a native macOS desktop app built with **Tauri 2 + React + TypeScript** that captures a user-selected screen region, runs OCR on it, and displays the translated text in a floating window. Triggered globally via ⌘⇧T or the menu bar icon.

## Commands

```bash
# Full development (Rust backend + Vite frontend with hot reload)
npm run tauri dev

# TypeScript type-check + frontend build only
npm run build

# Full production build → macOS .app bundle
npm run tauri build

# Build and install to /Applications
./install.sh
```

There are no automated tests and no linter configured. TypeScript strict mode (`npm run build`) is the primary correctness check.

## Architecture

### Dual-Window System

The app runs two Tauri windows, both served from the same Vite/React bundle. `src/App.tsx` routes between them based on the window label:

- **`selection` window** – full-screen transparent overlay rendered by `SelectionOverlay.tsx`. Lets the user drag a rectangle over any part of the screen.
- **`translation` window** – a small floating panel rendered by `TranslationWindow.tsx`. Shows the OCR/translation result and hosts a Settings tab.

### IPC: Frontend ↔ Rust

All core functionality lives in `src-tauri/src/lib.rs`. Communication is strictly one-directional by convention:

- **Frontend → Rust:** Tauri `invoke()` commands (`capture_screen_region`, `process_screenshot`, `capture_and_translate`, `show_translation_window`, `show_settings`).
- **Rust → Frontend:** Tauri events emitted on the `translation` window (`start-selection`, `trigger-capture`, `translation-status`, `translation-result`, `translation-error`, `show-tab`).

Inter-window state (translation results) is passed through **localStorage** — Rust emits an event, `TranslationWindow.tsx` reads the result from `localStorage`.

### OCR + Translation Pipeline (Rust)

`lib.rs` runs this cascade:

1. **Apple Vision OCR** (free, offline) via `screencapture` + macOS Vision framework shell command.
2. If an API key is set → **Google Translate API**; otherwise → **MyMemory** (free REST fallback).
3. If Vision OCR fails and an API key is available → fall back to **Google Cloud Vision API** for OCR, then Google Translate.

### Settings & State

User settings (API key, target language, auto-copy) are stored in **localStorage** by `src/lib/store.ts` and read by both `TranslationWindow.tsx` and passed as arguments to Rust `invoke()` calls.

### macOS-Specific Constraints

- Uses the `screencapture` CLI and macOS Vision framework — **macOS only**.
- Requires Screen Recording permission (requested at first launch).
- Global shortcut registered at OS level via `tauri-plugin-global-shortcut`.
- Retina display handling: coordinates are multiplied by `window.devicePixelRatio` before being sent to Rust.

## Key Files

| File | Purpose |
|---|---|
| `src-tauri/src/lib.rs` | All Rust logic: screen capture, OCR, translation API calls, window management, system tray, global shortcut |
| `src/App.tsx` | Window router — decides which component to render |
| `src/components/SelectionOverlay.tsx` | Canvas-based drag-select UI |
| `src/components/TranslationWindow.tsx` | Results display + settings form |
| `src/lib/store.ts` | localStorage read/write helpers for settings |
| `src-tauri/tauri.conf.json` | Window definitions, bundle config, dev server URL |
| `src-tauri/capabilities/default.json` | Tauri permission declarations (required for any new plugin usage) |

## Adding New Tauri Capabilities

Any new Tauri plugin permission must be declared in `src-tauri/capabilities/default.json` or the call will be blocked at runtime by Tauri's security layer.
