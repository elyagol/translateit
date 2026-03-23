import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useEffect, useState } from "react";
import SelectionOverlay from "./components/SelectionOverlay";
import TranslationWindow from "./components/TranslationWindow";

export default function App() {
  const [windowLabel, setWindowLabel] = useState<string>("");

  useEffect(() => {
    const win = getCurrentWebviewWindow();
    setWindowLabel(win.label);
  }, []);

  if (windowLabel === "selection") {
    return <SelectionOverlay />;
  }

  if (windowLabel === "translation") {
    return <TranslationWindow />;
  }

  return null;
}
