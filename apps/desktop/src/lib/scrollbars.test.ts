// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { watchScrolling } from "./scrollbars";

function list(scrollHeight: number, scrollTop: number): HTMLElement {
  const el = document.createElement("div");
  el.className = "autohide-scroll";
  Object.defineProperty(el, "scrollHeight", { value: scrollHeight });
  Object.defineProperty(el, "clientHeight", { value: 100 });
  Object.defineProperty(el, "scrollTop", { value: scrollTop });
  el.getBoundingClientRect = () => ({ top: 10, height: 100, right: 200 }) as DOMRect;
  document.body.appendChild(el);
  return el;
}

describe("watchScrolling", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  it("shows a thumb while a long list scrolls, then hides it", () => {
    vi.useFakeTimers();
    const stop = watchScrolling();
    list(400, 150).dispatchEvent(new Event("scroll"));
    const thumb = document.querySelector<HTMLElement>(".scroll-thumb")!;
    expect(thumb.hasAttribute("data-visible")).toBe(true);
    expect(thumb.style.height).toBe("25px");
    expect(thumb.style.top).toBe(`${10 + 0.5 * 75}px`);
    vi.advanceTimersByTime(900);
    expect(thumb.hasAttribute("data-visible")).toBe(false);
    stop();
    expect(document.querySelector(".scroll-thumb")).toBeNull();
  });

  it("ignores lists that fit and lists outside its scope", () => {
    const stop = watchScrolling();
    list(100, 0).dispatchEvent(new Event("scroll"));
    const other = list(400, 0);
    other.className = "";
    other.dispatchEvent(new Event("scroll"));
    expect(document.querySelector(".scroll-thumb")).toBeNull();
    stop();
  });
});
