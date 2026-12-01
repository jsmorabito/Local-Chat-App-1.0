// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { followBottom } from "./followBottom";

/** A list with fixed geometry (jsdom has no layout): 100px tall, content `height` tall. */
function list(height: number) {
  const el = document.createElement("div");
  let content = height;
  Object.defineProperty(el, "clientHeight", { value: 100 });
  Object.defineProperty(el, "scrollHeight", { get: () => content });
  document.body.append(el);
  return {
    el,
    grow(to: number) {
      content = to;
      el.append(document.createElement("p")); // a content change, as streaming text makes
    },
  };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("following the bottom of a list", () => {
  afterEach(() => document.body.replaceChildren());

  it("starts at the bottom and follows content that grows", async () => {
    const { el, grow } = list(300);
    const stop = followBottom(el);
    expect(el.scrollTop).toBe(300);
    grow(450);
    await settle();
    expect(el.scrollTop).toBe(450);
    stop();
  });

  it("leaves a reader who scrolled up alone", async () => {
    const { el, grow } = list(300);
    const stop = followBottom(el);
    el.scrollTop = 50;
    el.dispatchEvent(new Event("scroll"));
    grow(450);
    await settle();
    expect(el.scrollTop).toBe(50);
    stop();
  });

  it("jumps back down when something they will want to see was added", async () => {
    const { el, grow } = list(300);
    let jump = false;
    const stop = followBottom(el, () => jump);
    el.scrollTop = 50;
    el.dispatchEvent(new Event("scroll"));
    jump = true;
    grow(450);
    await settle();
    expect(el.scrollTop).toBe(450);
    stop();
  });

  it("stops following when told to", async () => {
    const { el, grow } = list(300);
    followBottom(el)();
    el.scrollTop = 0;
    grow(450);
    await settle();
    expect(el.scrollTop).toBe(0);
  });

  it("says when you scroll away from the bottom and back", async () => {
    const { el } = list(300);
    const heard: boolean[] = [];
    const stop = followBottom(el, undefined, (f) => heard.push(f));
    el.scrollTop = 0;
    el.dispatchEvent(new Event("scroll"));
    el.scrollTop = 200;
    el.dispatchEvent(new Event("scroll"));
    // Only changes are reported, after the first.
    el.dispatchEvent(new Event("scroll"));
    expect(heard).toEqual([true, false, true]);
    stop();
  });
});
