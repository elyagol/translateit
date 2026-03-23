#!/bin/zsh
# TranslateIt - Build & Install
# Run once: bash ~/Documents/TranslateIt/install.sh

export PATH="$HOME/.cargo/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")"

echo "🔨 Building TranslateIt (this takes ~2 min the first time)..."
npm run tauri build

APP_SRC="src-tauri/target/release/bundle/macos/TranslateIt.app"
APP_DEST="/Applications/TranslateIt.app"

if [ ! -d "$APP_SRC" ]; then
  echo "❌ Build failed — app not found at $APP_SRC"
  exit 1
fi

echo "📦 Installing to /Applications..."
rm -rf "$APP_DEST"
cp -R "$APP_SRC" "$APP_DEST"

echo "🚀 Launching TranslateIt..."
open "$APP_DEST"

echo ""
echo "✅ Done! TranslateIt is now in your Applications folder."
echo ""
echo "To auto-start on login:"
echo "  System Settings → General → Login Items → add TranslateIt"
