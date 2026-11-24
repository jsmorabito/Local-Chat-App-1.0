import { mount } from "svelte";
import "./styles/tokens.css";
import "./styles/base.css";
import App from "./App.svelte";
import { refreshQuickScreenHeight } from "./lib/quickScreen";

// The floating quick-chat panel is its own window with a see-through background and no title bar.
const isQuickWindow = /^#\/(quick|action)/.test(location.hash);
if (isQuickWindow) {
  document.documentElement.classList.add("quick-window");
  // The usable screen height, so the chat's lists can scroll within a share of it.
  refreshQuickScreenHeight();
  // The window may be shown on another screen later, so read it again whenever it is shown.
  window.addEventListener("focus", refreshQuickScreenHeight);
}

// The macOS window uses an overlay title bar (tauri.conf.json), so leave room for the traffic lights.
if (!isQuickWindow && /Mac/.test(navigator.platform))
  document.documentElement.classList.add("titlebar-overlay");

const target = document.getElementById("app");
if (!target) throw new Error("Missing #app element");

export default mount(App, { target });
