import { afterEach, describe, expect, it, vi } from "vitest";
import {
  activityOf,
  onActivity,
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
