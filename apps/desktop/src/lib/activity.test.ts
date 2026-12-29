// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  activityOf,
  onActivity,
  onOpened,
  showing,
  replyEnded,
  replyStarted,
  resetActivity,
  setViewing,
} from "./activity";

afterEach(() => resetActivity());

describe("chat activity", () => {
  it("pulses while a reply runs and leaves a dot when it ends out of view", () => {
    expect(activityOf("a")).toBeNull();
    replyStarted("a");
    expect(activityOf("a")).toBe("running");
    replyEnded("a");
    expect(activityOf("a")).toBe("unseen");
  });

  it("clears the dot when you open the chat", () => {
    replyStarted("a");
    replyEnded("a");
    setViewing("a");
    expect(activityOf("a")).toBeNull();
  });

  it("leaves no dot for a chat you are looking at", () => {
    setViewing("a");
    replyStarted("a");
    replyEnded("a");
    expect(activityOf("a")).toBeNull();
  });

  it("goes back to pulsing when a finished chat replies again", () => {
    replyStarted("a");
    replyEnded("a");
    replyStarted("a");
    expect(activityOf("a")).toBe("running");
  });

  it("tells listeners, and stops when they unsubscribe", () => {
    const seen = vi.fn();
    const stop = onActivity(seen);
    replyStarted("a");
    expect(seen).toHaveBeenCalledTimes(1);
    stop();
    replyEnded("a");
    expect(seen).toHaveBeenCalledTimes(1);
  });
});

describe("seeing a reply", () => {
  it("leaves no dot for a chat a view in this window shows, and says it was seen", () => {
    const seen = vi.fn();
    const stop = onOpened(seen);
    const hide = showing("a");
    seen.mockClear();
    replyStarted("a");
    replyEnded("a");
    expect(activityOf("a")).toBeNull();
    expect(seen).toHaveBeenCalledWith("a");
    hide();
    stop();
  });

  it("keeps the dot for the open chat until you come back to the window", () => {
    setViewing("a");
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    window.dispatchEvent(new Event("blur"));
    replyStarted("a");
    replyEnded("a");
    expect(activityOf("a")).toBe("unseen");
    window.dispatchEvent(new Event("focus"));
    expect(activityOf("a")).toBeNull();
    vi.restoreAllMocks();
  });
});
