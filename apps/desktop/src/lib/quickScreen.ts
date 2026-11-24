/**
 * Tells the small windows' stylesheet how tall the usable part of the screen they are on is, so
 * their lists can scroll within a share of it. The window opens on whichever screen the pointer
 * is on, so this is read again whenever the window is measured, not once at start-up.
 */
export function refreshQuickScreenHeight(): void {
  document.documentElement.style.setProperty("--quick-screen-h", `${window.screen.availHeight}px`);
}
