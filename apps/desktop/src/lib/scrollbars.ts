// Draws a thin scroll bar over whatever list is scrolling and fades it out shortly after it
// stops. The real bar is hidden in these lists (see base.css), because the webview doesn't redraw
// it when only a class changes, so it stayed hidden while the wheel turned over the items.
// Applies to `.autohide-scroll` lists and to every list in a floating window.
const HIDE_AFTER_MS = 800;
const MIN_THUMB_PX = 24;

function inScope(el: Element): boolean {
  return (
    el.classList.contains("autohide-scroll") ||
    document.documentElement.classList.contains("quick-window")
  );
}

export function watchScrolling(): () => void {
  let thumb: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const onScroll = (e: Event) => {
    const el = e.target;
    if (!(el instanceof Element) || !inScope(el)) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    if (scrollHeight <= clientHeight + 1) return;
    if (!thumb) {
      thumb = document.createElement("div");
      thumb.className = "scroll-thumb";
      document.body.appendChild(thumb);
    }
    const box = el.getBoundingClientRect();
    const height = Math.max(MIN_THUMB_PX, (box.height * clientHeight) / scrollHeight);
    const ratio = Math.min(1, Math.max(0, scrollTop / (scrollHeight - clientHeight)));
    thumb.style.height = `${height}px`;
    thumb.style.top = `${box.top + ratio * (box.height - height)}px`;
    // The same inset from the edge as a real bar has (its clear border).
    thumb.style.left = `${box.right - thumb.offsetWidth - 2}px`;
    thumb.setAttribute("data-visible", "");
    clearTimeout(timer);
    timer = setTimeout(() => thumb?.removeAttribute("data-visible"), HIDE_AFTER_MS);
  };

  // Scroll events don't bubble, so listen while they travel down to the element.
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  return () => {
    document.removeEventListener("scroll", onScroll, { capture: true });
    clearTimeout(timer);
    thumb?.remove();
    thumb = null;
  };
}
