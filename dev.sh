#!/bin/zsh
# TranslateIt - Development launcher
# Run this script to start the app: bash dev.sh

export PATH="$HOME/.cargo/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")"
echo "Starting TranslateIt..."
npm run tauri dev
