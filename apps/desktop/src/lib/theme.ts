// Theme preference. The settings file is the source of truth; localStorage only remembers the
// last choice so the first paint uses the right theme before settings load.

export type Theme = "system" | "light" | "dark";
const KEY = "local-chat.theme";

export function applyTheme(
  theme: Theme,
  root: { dataset: DOMStringMap } = document.documentElement,
): void {
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
}

export function loadTheme(): Theme {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // Storage can be unavailable (private mode); the settings file still has the choice.
  }
}
