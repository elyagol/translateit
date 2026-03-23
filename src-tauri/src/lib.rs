use base64::{engine::general_purpose, Engine as _};
use serde::{Deserialize, Serialize};
use std::process::Command;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

// ── Structs ────────────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TranslationResult {
    pub original_text: String,
    pub translated_text: String,
    pub source_language: String,
    pub method: String,
}

// ── Screen recording permission (macOS) ──────────────────────────────────────

#[cfg(target_os = "macos")]
fn ensure_screen_recording_permission() {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGPreflightScreenCaptureAccess() -> bool;
        fn CGRequestScreenCaptureAccess() -> bool;
    }
    unsafe {
        if !CGPreflightScreenCaptureAccess() {
            CGRequestScreenCaptureAccess();
        }
    }
}

// ── Capture command ───────────────────────────────────────────────────────────

#[tauri::command]
async fn capture_and_translate(
    app: AppHandle,
    api_key: String,
    target_lang: String,
) -> Result<(), String> {
    // Ensure screen recording permission on every capture attempt
    #[cfg(target_os = "macos")]
    ensure_screen_recording_permission();

    if let Some(win) = app.get_webview_window("translation") {
        let _ = win.hide();
    }

    let tmp_path = std::env::temp_dir().join("translateit_capture.png");
    let tmp_str = tmp_path.to_str().unwrap().to_string();

    let status = Command::new("screencapture")
        .args(["-i", "-x", &tmp_str])
        .status()
        .map_err(|e| format!("screencapture failed: {}", e))?;

    if !status.success() || !tmp_path.exists() {
        if let Some(win) = app.get_webview_window("translation") {
            let _ = win.show();
        }
        return Ok(());
    }

    let bytes = std::fs::read(&tmp_path)
        .map_err(|e| format!("Failed to read screenshot: {}", e))?;
    let _ = std::fs::remove_file(&tmp_path);
    let image_base64 = general_purpose::STANDARD.encode(&bytes);

    let _ = app.emit_to("translation", "translation-status", "translating");
    if let Some(win) = app.get_webview_window("translation") {
        let _ = win.show();
        let _ = win.set_focus();
    }

    match process_pipeline(image_base64, target_lang, api_key).await {
        Ok(t)  => { let _ = app.emit_to("translation", "translation-result", &t); }
        Err(e) => { let _ = app.emit_to("translation", "translation-error", &e); }
    }

    Ok(())
}

async fn trigger_capture(app: AppHandle) {
    let _ = app.emit_to("translation", "trigger-capture", ());
    if let Some(win) = app.get_webview_window("translation") {
        let _ = win.show();
        let _ = win.set_focus();
    }
}

// ── OCR + Translate pipeline ──────────────────────────────────────────────────

async fn process_pipeline(
    image_base64: String,
    target_lang: String,
    api_key: String,
) -> Result<TranslationResult, String> {
    // Try Apple Vision OCR first (free, offline, fast)
    let vision_text = ocr_vision_swift(image_base64.clone()).await.unwrap_or_default();

    if !vision_text.trim().is_empty() {
        if api_key.is_empty() {
            // Free path: Apple Vision OCR + MyMemory
            return mymemory_translate(&vision_text, &target_lang).await;
        } else {
            // Premium path: Apple Vision OCR + Google Translate
            if let Ok(mut r) = google_translate_text(&vision_text, &target_lang, &api_key).await {
                r.method = "Apple Vision + Google Translate".to_string();
                return Ok(r);
            }
        }
    }

    // Fallback: Google Vision API (needs key)
    if api_key.is_empty() {
        return Err("No text detected. For better results, add a Google API key in Settings.".to_string());
    }

    let mut r = google_vision_and_translate(image_base64, target_lang, api_key).await?;
    r.method = "Google Vision + Translate".to_string();
    Ok(r)
}

// ── Apple Vision OCR (free, no API key) ──────────────────────────────────────

async fn ocr_vision_swift(image_base64: String) -> Result<String, String> {
    let bytes = general_purpose::STANDARD
        .decode(&image_base64)
        .map_err(|e| format!("base64 decode: {}", e))?;

    let tmp_path = std::env::temp_dir().join("translateit_ocr.png");
    std::fs::write(&tmp_path, &bytes).map_err(|e| format!("write temp: {}", e))?;

    let script = format!(
        r#"import Vision; import AppKit; import Foundation
let p = "{}"; guard let img = NSImage(contentsOfFile: p), let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else {{ print(""); exit(0) }}
let req = VNRecognizeTextRequest(); req.recognitionLevel = .accurate; req.usesLanguageCorrection = true
let h = VNImageRequestHandler(cgImage: cg); try? h.perform([req])
print((req.results as? [VNRecognizedTextObservation] ?? []).compactMap {{ $0.topCandidates(1).first?.string }}.joined(separator: " "))"#,
        tmp_path.to_str().unwrap()
    );

    let output = Command::new("swift")
        .arg("-")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
        .and_then(|mut child| {
            use std::io::Write;
            if let Some(stdin) = child.stdin.as_mut() {
                stdin.write_all(script.as_bytes())?;
            }
            child.wait_with_output()
        })
        .map_err(|e| format!("Swift failed: {}", e))?;

    let _ = std::fs::remove_file(&tmp_path);
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

// ── MyMemory (free translation, no API key needed) ────────────────────────────

async fn mymemory_translate(text: &str, target_lang: &str) -> Result<TranslationResult, String> {
    // MyMemory uses "he" for Hebrew; Google uses the legacy code "iw"
    let lang = if target_lang == "iw" { "he" } else { target_lang };
    let lang_pair = format!("autodetect|{}", lang);

    let client = reqwest::Client::new();
    let resp = client
        .get("https://api.mymemory.translated.net/get")
        .query(&[("q", text), ("langpair", &lang_pair)])
        .send()
        .await
        .map_err(|e| format!("MyMemory request failed: {}", e))?;

    let data: serde_json::Value = resp.json().await
        .map_err(|e| format!("MyMemory parse failed: {}", e))?;

    let translated = data["responseData"]["translatedText"]
        .as_str()
        .unwrap_or("")
        .to_string();

    if translated.is_empty() || translated.to_uppercase().contains("INVALID") {
        return Err("Translation failed. Add a Google API key in Settings for better results.".to_string());
    }

    Ok(TranslationResult {
        original_text: text.to_string(),
        translated_text: translated,
        source_language: "auto".to_string(),
        method: "Apple Vision + MyMemory (Free)".to_string(),
    })
}

// ── Google APIs ───────────────────────────────────────────────────────────────

#[derive(Deserialize)]
struct GTranslateResp { data: GTranslateData }
#[derive(Deserialize)]
struct GTranslateData { translations: Vec<GTranslation> }
#[derive(Deserialize)]
struct GTranslation {
    #[serde(rename = "translatedText")] translated_text: String,
    #[serde(rename = "detectedSourceLanguage")] detected_source_language: Option<String>,
}

async fn google_translate_text(text: &str, target: &str, key: &str) -> Result<TranslationResult, String> {
    let client = reqwest::Client::new();
    let resp = client
        .post(format!("https://translation.googleapis.com/language/translate/v2?key={}", key))
        .json(&serde_json::json!({ "q": text, "target": target, "format": "text" }))
        .send().await
        .map_err(|e| format!("HTTP: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("Google Translate error: {}", resp.text().await.unwrap_or_default()));
    }

    let data: GTranslateResp = resp.json().await.map_err(|e| format!("Parse: {}", e))?;
    let t = data.data.translations.into_iter().next().ok_or("No translation")?;

    Ok(TranslationResult {
        original_text: text.to_string(),
        translated_text: t.translated_text,
        source_language: t.detected_source_language.unwrap_or_else(|| "auto".to_string()),
        method: String::new(),
    })
}

#[derive(Deserialize)]
struct GVisionResp { responses: Vec<GVisionResponse> }
#[derive(Deserialize)]
struct GVisionResponse {
    #[serde(rename = "fullTextAnnotation")] full_text_annotation: Option<GVisionText>,
}
#[derive(Deserialize)]
struct GVisionText { text: String }

async fn google_vision_and_translate(img_b64: String, target: String, key: String) -> Result<TranslationResult, String> {
    let client = reqwest::Client::new();
    let resp = client
        .post(format!("https://vision.googleapis.com/v1/images:annotate?key={}", key))
        .json(&serde_json::json!({
            "requests": [{ "image": { "content": img_b64 }, "features": [{ "type": "DOCUMENT_TEXT_DETECTION" }] }]
        }))
        .send().await
        .map_err(|e| format!("Vision HTTP: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("Google Vision error: {}", resp.text().await.unwrap_or_default()));
    }

    let data: GVisionResp = resp.json().await.map_err(|e| format!("Vision parse: {}", e))?;
    let text = data.responses.into_iter().next()
        .and_then(|r| r.full_text_annotation)
        .map(|a| a.text)
        .unwrap_or_default();

    if text.trim().is_empty() {
        return Err("No text found in the selected area.".to_string());
    }

    google_translate_text(&text, &target, &key).await
}

// ── Window commands ───────────────────────────────────────────────────────────

#[tauri::command]
async fn show_settings(app: AppHandle) -> Result<(), String> {
    let _ = app.emit_to("translation", "show-tab", "settings");
    if let Some(win) = app.get_webview_window("translation") {
        win.show().map_err(|e| e.to_string())?;
        win.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn hide_translation_window(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("translation") {
        win.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ── Entry point ───────────────────────────────────────────────────────────────

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            // Request screen recording permission on first launch (macOS)
            #[cfg(target_os = "macos")]
            ensure_screen_recording_permission();

            // ── Tray ──────────────────────────────────────────────────────
            let translate_item = MenuItem::with_id(app, "translate", "Translate Area  ⌘⇧T", true, None::<&str>)?;
            let settings_item  = MenuItem::with_id(app, "settings",  "Settings",            true, None::<&str>)?;
            let sep             = PredefinedMenuItem::separator(app)?;
            let quit_item       = MenuItem::with_id(app, "quit",     "Quit TranslateIt",    true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&translate_item, &settings_item, &sep, &quit_item])?;

            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .tooltip("TranslateIt – Translate anything on screen")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "translate" => {
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move { trigger_capture(app).await; });
                    }
                    "settings" => {
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move { let _ = show_settings(app).await; });
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up, ..
                    } = event {
                        let app = tray.app_handle().clone();
                        tauri::async_runtime::spawn(async move { trigger_capture(app).await; });
                    }
                })
                .build(app)?;

            // ── Global shortcut ────────────────────────────────────────────
            let shortcut: Shortcut = "CommandOrControl+Shift+T".parse().expect("Invalid shortcut");
            app.global_shortcut().on_shortcut(shortcut, |app, _s, event| {
                if event.state == ShortcutState::Pressed {
                    let app = app.clone();
                    tauri::async_runtime::spawn(async move { trigger_capture(app).await; });
                }
            })?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            capture_and_translate,
            show_settings,
            hide_translation_window,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
