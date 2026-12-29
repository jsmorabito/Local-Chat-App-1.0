// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { codeChats, resetCodeChats } from "../lib/codeChats.svelte";
import CodeChatRow from "./CodeChatRow.svelte";

const session = { id: "s1", title: "Fix the build", folder: "/x", project: "x" };

afterEach(() => {
  cleanup();
  resetCodeChats();
  localStorage.clear();
  location.hash = "";
});

describe("a code chat's row", () => {
  it("marks a finished session until you open it", async () => {
    codeChats.status = { s1: "idle" };
    codeChats.finished = { s1: Date.now() - 1000 };
    render(CodeChatRow, { session: session as never, status: "idle", active: false });

    expect(screen.getByRole("img", { name: "Finished" })).toBeTruthy();
    await fireEvent.click(screen.getByRole("link", { name: /Fix the build/ }));
    await waitFor(() => expect(screen.queryByRole("img", { name: "Finished" })).toBeNull());
  });

  it("lets you dismiss the dot without opening the session", async () => {
    codeChats.status = { s1: "idle" };
    codeChats.finished = { s1: Date.now() - 1000 };
    render(CodeChatRow, { session: session as never, status: "idle", active: false, projects: [] });

    await fireEvent.click(screen.getByRole("button", { name: "Actions for Fix the build" }));
    await fireEvent.click(screen.getByRole("menuitem", { name: "Dismiss finished dot" }));
    expect(screen.queryByRole("img", { name: "Finished" })).toBeNull();
    expect(location.hash).toBe("");
  });
});
