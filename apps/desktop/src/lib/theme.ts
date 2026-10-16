// Theme preference. Stored locally for now; the settings file (task 2.4) takes over persistence.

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
    // Storage can be unavailable (private mode); the theme still applies for this session.
  }
}
