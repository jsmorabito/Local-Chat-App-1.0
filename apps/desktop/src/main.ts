import { mount } from "svelte";
import "./styles/tokens.css";
import "./styles/base.css";
import App from "./App.svelte";

// The macOS window uses an overlay title bar (tauri.conf.json), so leave room for the traffic lights.
if (/Mac/.test(navigator.platform)) document.documentElement.classList.add("titlebar-overlay");

const target = document.getElementById("app");
if (!target) throw new Error("Missing #app element");

export default mount(App, { target });
