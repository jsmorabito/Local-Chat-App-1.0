// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "./App.svelte";

function go(hash: string) {
  window.location.hash = hash;
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

describe("app shell", () => {
  beforeEach(() => {
    window.location.hash = "";
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });
  afterEach(() => cleanup());

  it("shows the sidebar, an empty chat and the message box", async () => {
    render(App);
    expect(screen.getByRole("navigation", { name: "Chats" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "New chat" })).toBeTruthy();
    expect(await screen.findByText("No chats yet.")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps Shift+Enter as a newline, and explains it can't save without a library", async () => {
    const user = userEvent.setup();
    render(App);
    const box = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    await user.type(box, "Hello{Shift>}{Enter}{/Shift}there");
    expect(box.value).toBe("Hello\nthere");
    await user.keyboard("{Enter}");
    expect(await screen.findByText(/Add a chat folder in Settings/)).toBeTruthy();
    expect(box.value).toBe("Hello\nthere");
  });

  it("doesn't send blank messages", async () => {
    const user = userEvent.setup();
    render(App);
    await user.type(screen.getByRole("textbox", { name: "Message" }), "   {Enter}");
    expect(screen.getByText(/^Good (morning|afternoon|evening)$/)).toBeTruthy();
  });

  it("goes back to an empty chat with New chat", async () => {
    const user = userEvent.setup();
    render(App);
    go("#/settings");
    await screen.findByRole("heading", { name: "General" });
    go("#/");
    await user.click(await screen.findByRole("button", { name: "New chat" }));
    await waitFor(() =>
      expect(screen.getByText(/^Good (morning|afternoon|evening)$/)).toBeTruthy(),
    );
    expect(window.location.hash === "" || window.location.hash === "#/").toBe(true);
  });

  it("puts the keyboard in the message box when New chat is pressed", async () => {
    const user = userEvent.setup();
    render(App);
    await user.click(await screen.findByRole("button", { name: "New chat" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Message" })),
    );
  });

  it("routes to settings and back", async () => {
    render(App);
    go("#/settings");
    await waitFor(() => expect(screen.getByRole("heading", { name: "General" })).toBeTruthy());
    go("#/settings/permissions");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Permissions" })).toBeTruthy());
    expect(screen.getByRole("combobox", { name: "New chats" })).toBeTruthy();
    go("#/");
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" })).toBeTruthy());
  });

  it("applies and remembers the theme choice", async () => {
    const user = userEvent.setup();
    render(App);
    go("#/settings");
    await user.selectOptions(await screen.findByRole("combobox", { name: "Theme" }), "dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("local-chat.theme")).toBe("dark");
    await user.selectOptions(screen.getByRole("combobox", { name: "Theme" }), "system");
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it("shows a not-found page for unknown routes", async () => {
    render(App);
    go("#/nowhere/at/all");
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Page not found" })).toBeTruthy(),
    );
  });
});
