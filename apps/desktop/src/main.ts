import { mount } from "svelte";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/type.css";
import App from "./App.svelte";
import { onWindowBlur } from "./lib/backend";
import { watchScrolling } from "./lib/scrollbars";

// The floating quick-chat panel is its own window with a see-through background and no title bar.
const isQuickWindow = /^#\/(quick|action|launcher|pill)/.test(location.hash);
if (isQuickWindow) {
  document.documentElement.classList.add("quick-window");
  // Linux has no frosted glass behind these windows unless the desktop blurs them when asked (the
  // app tells the page when it does), so the tint would leave the text unreadable.
  if (navigator.userAgent.includes("Linux")) {
    const root = document.documentElement.classList;
    root.add("solid-glass");
    void onWindowBlur((on) => root.toggle("solid-glass", !on));
  }
}

// Home has the same kind of glass on macOS, over the whole screen.
const isHome = location.hash === "#/home";
if (isHome && /Mac/.test(navigator.platform)) document.documentElement.classList.add("home-window");

// The macOS window uses an overlay title bar (tauri.conf.json), so leave room for the traffic lights.
if (!isQuickWindow && !isHome && /Mac/.test(navigator.platform))
  document.documentElement.classList.add("titlebar-overlay");

// Linux has no overlay title bar, so the floating windows have none and the page rounds its own
// corners (macOS rounds a native window).
if (/^#\/(quick|action)/.test(location.hash) && navigator.userAgent.includes("Linux"))
  document.documentElement.classList.add("linux-frame");

watchScrolling();

const target = document.getElementById("app");
if (!target) throw new Error("Missing #app element");

export default mount(App, { target });
