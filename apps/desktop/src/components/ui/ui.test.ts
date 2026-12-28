// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRawSnippet, tick } from "svelte";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import Badge from "./Badge.svelte";
import Button from "./Button.svelte";
import EmptyState from "./EmptyState.svelte";
import Menu from "./Menu.svelte";
import MenuList from "./MenuList.svelte";
import Notice from "./Notice.svelte";
import SegmentedControl from "./SegmentedControl.svelte";
import Select from "./Select.svelte";
import Spinner from "./Spinner.svelte";
import Switch from "./Switch.svelte";
import TextField from "./TextField.svelte";
import Toast from "./Toast.svelte";
import Tooltip from "./Tooltip.svelte";
import { dismiss, toast, toasts } from "../../lib/toast.svelte";

const text = (t: string) => createRawSnippet(() => ({ render: () => `<span>${t}</span>` }));

afterEach(cleanup);

describe("Button", () => {
  it("is a button that clicks, and ignores clicks while disabled", async () => {
    const user = userEvent.setup();
    const onclick = vi.fn();
    render(Button, { children: text("Save"), onclick });
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onclick).toHaveBeenCalledOnce();
    cleanup();
    render(Button, { children: text("Save"), onclick, disabled: true });
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onclick).toHaveBeenCalledOnce();
  });

  it("is a link with an href, and a busy, unclickable button while loading", () => {
    render(Button, { children: text("Docs"), href: "#/docs" });
    expect(screen.getByRole("link", { name: "Docs" }).getAttribute("href")).toBe("#/docs");
    cleanup();
    render(Button, { children: text("Save"), loading: true });
    const b = screen.getByRole("button", { name: /Save/ }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(b.getAttribute("aria-busy")).toBe("true");
  });
});

describe("Badge, Notice, EmptyState, Spinner", () => {
  it("shows a badge's text", () => {
    render(Badge, { children: text("Beta"), tone: "accent" });
    expect(screen.getByText("Beta")).toBeTruthy();
  });

  it("announces a danger notice at once and others politely", () => {
    render(Notice, { children: text("Failed"), tone: "danger" });
    expect(screen.getByRole("alert").textContent).toContain("Failed");
    cleanup();
    render(Notice, { children: text("FYI") });
    expect(screen.getByRole("status").textContent).toContain("FYI");
  });

  it("says what is empty and offers the action", () => {
    render(EmptyState, { title: "No skills", children: text("Make one."), action: text("Add") });
    expect(screen.getByText("No skills")).toBeTruthy();
    expect(screen.getByText("Make one.")).toBeTruthy();
    expect(screen.getByText("Add")).toBeTruthy();
  });

  it("names a spinner for screen readers", () => {
    render(Spinner, { label: "Loading skills" });
    expect(screen.getByRole("status", { name: "Loading skills" })).toBeTruthy();
  });
});

describe("Switch, Select, TextField, SegmentedControl", () => {
  it("flips a switch and reports it", async () => {
    const user = userEvent.setup();
    const onchange = vi.fn();
    render(Switch, { label: "Enable", onchange });
    const sw = screen.getByRole("switch", { name: "Enable" }) as HTMLInputElement;
    await user.click(sw);
    expect(sw.checked).toBe(true);
    expect(onchange).toHaveBeenCalledWith(true);
  });

  it("picks from a dropdown and marks it invalid", async () => {
    const user = userEvent.setup();
    const onchange = vi.fn();
    render(Select, {
      label: "Theme",
      value: "a",
      options: [
        { value: "a", label: "Alpha" },
        { value: "b", label: "Beta" },
      ],
      invalid: true,
      onchange,
    });
    const sel = screen.getByRole("combobox", { name: "Theme" });
    await user.selectOptions(sel, "b");
    expect(onchange).toHaveBeenCalledWith("b");
    expect(sel.getAttribute("aria-invalid")).toBe("true");
  });

  it("types into a field, single or multi-line", async () => {
    const user = userEvent.setup();
    render(TextField, { "aria-label": "Name" });
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Ada");
    expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Ada");
    cleanup();
    render(TextField, { rows: 3, "aria-label": "Notes" });
    expect(screen.getByRole("textbox", { name: "Notes" }).tagName).toBe("TEXTAREA");
  });

  it("moves a segmented choice with the arrow keys", async () => {
    const user = userEvent.setup();
    const onchange = vi.fn();
    render(SegmentedControl, {
      label: "Mode",
      value: "a",
      options: [
        { value: "a", label: "One" },
        { value: "b", label: "Two" },
      ],
      onchange,
    });
    expect(screen.getByRole("radio", { name: "One" }).getAttribute("aria-checked")).toBe("true");
    screen.getByRole("radio", { name: "One" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(onchange).toHaveBeenCalledWith("b");
    expect(screen.getByRole("radio", { name: "Two" }).getAttribute("aria-checked")).toBe("true");
  });
});

describe("Tooltip", () => {
  it("describes what it wraps, and Escape hides it", async () => {
    const user = userEvent.setup();
    const { container } = render(Tooltip, {
      text: "Remove it",
      children: createRawSnippet(() => ({ render: () => "<button>x</button>" })),
    });
    const tip = screen.getByRole("tooltip", { hidden: true });
    expect(tip.textContent).toBe("Remove it");
    expect(container.querySelector("[aria-describedby]")?.getAttribute("aria-describedby")).toBe(
      tip.id,
    );
    screen.getByRole("button", { name: "x" }).focus();
    await user.keyboard("{Escape}");
    expect(container.querySelector(".tip")?.classList.contains("hidden")).toBe(true);
  });
});

describe("Menu", () => {
  const items = (picked: string[]) => [
    { label: "Rename", onselect: () => picked.push("rename") },
    { label: "Delete", onselect: () => picked.push("delete"), danger: true },
  ];

  it("opens from the button, moves with arrows, picks with Enter and closes", async () => {
    const user = userEvent.setup();
    const picked: string[] = [];
    render(Menu, { label: "More actions", items: items(picked) });
    const trigger = screen.getByRole("button", { name: "More actions" });
    await user.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    await Promise.resolve();
    expect(document.activeElement?.textContent?.trim()).toBe("Rename");
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement?.textContent?.trim()).toBe("Delete");
    await user.keyboard("{Home}");
    expect(document.activeElement?.textContent?.trim()).toBe("Rename");
    await user.keyboard("{End}{Enter}");
    expect(picked).toEqual(["delete"]);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("opens with ArrowDown on the button and closes on Escape and outside clicks", async () => {
    const user = userEvent.setup();
    render(Menu, { label: "More actions", items: items([]) });
    screen.getByRole("button", { name: "More actions" }).focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menu")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("Toast", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    toasts.list = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a message and removes it after a few seconds", async () => {
    render(Toast);
    toast("Skill created", { tone: "success" });
    await tick();
    expect(screen.getByText("Skill created")).toBeTruthy();
    vi.advanceTimersByTime(4100);
    expect(toasts.list).toHaveLength(0);
  });

  it("keeps an error until it is dismissed", () => {
    const id = toast("Couldn't save", { tone: "danger" });
    vi.advanceTimersByTime(60_000);
    expect(toasts.list).toHaveLength(1);
    dismiss(id);
    expect(toasts.list).toHaveLength(0);
  });
});

describe("MenuList", () => {
  it("shows ticked choices, hints, headings and a submenu, and runs the action before closing", async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const onclose = vi.fn(() => calls.push("close"));
    render(MenuList, {
      label: "Things",
      onclose,
      items: [
        { label: "One", checked: true, hint: "⌘1", onselect: () => calls.push("one") },
        { label: "Two", checked: false, onselect: () => calls.push("two") },
        { type: "separator" },
        { type: "heading", label: "More" },
        {
          type: "submenu",
          label: "Move to",
          menuLabel: "Move to library",
          items: [{ label: "Vault", onselect: () => calls.push("vault") }],
        },
      ],
    });
    expect(screen.getByRole("menuitemradio", { name: /One/ }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.getByRole("menuitemradio", { name: "Two" }).getAttribute("aria-checked")).toBe(
      "false",
    );
    expect(screen.queryByRole("menu", { name: "Move to library" })).toBeNull();
    await user.click(screen.getByRole("menuitem", { name: "Move to" }));
    await user.click(screen.getByRole("menuitem", { name: "Vault" }));
    expect(calls).toEqual(["vault", "close"]);
  });

  it("goes into a submenu with the right arrow and back out with left or Escape", async () => {
    const user = userEvent.setup();
    const onclose = vi.fn();
    const choice = (label: string) => ({ label, onselect: () => {} });
    render(MenuList, {
      label: "Things",
      onclose,
      items: [
        {
          type: "submenu",
          label: "Sort by",
          value: "Name",
          items: [choice("Age"), choice("Size")],
        },
        choice("Reset"),
      ],
    });
    const line = screen.getByRole("menuitem", { name: /Sort by/ });
    await waitFor(() => expect(document.activeElement).toBe(line));
    for (const back of ["{ArrowLeft}", "{Escape}"]) {
      await user.keyboard("{ArrowRight}");
      await waitFor(() => expect(document.activeElement?.textContent?.trim()).toBe("Age"));
      // Up and Down stay among the submenu's own choices.
      await user.keyboard("{ArrowDown}{ArrowDown}");
      expect(document.activeElement?.textContent?.trim()).toBe("Age");
      await user.keyboard(back);
      expect(document.activeElement).toBe(line);
      expect(screen.queryByRole("menuitem", { name: "Age" })).toBeNull();
    }
    expect(onclose).not.toHaveBeenCalled();
  });

  it("closes on Escape without letting the page's own Escape handling run", async () => {
    const user = userEvent.setup();
    const onclose = vi.fn();
    const page = vi.fn();
    window.addEventListener("keydown", page);
    render(MenuList, { label: "Things", onclose, items: [{ label: "One", onselect: () => {} }] });
    await user.keyboard("{Escape}");
    window.removeEventListener("keydown", page);
    expect(onclose).toHaveBeenCalledWith(true);
    expect(page).not.toHaveBeenCalled();
  });
});

describe("Menu keyboard details", () => {
  const items = [
    { label: "Rename", onselect: () => {} },
    { label: "Delete", onselect: () => {} },
  ];

  it("opens on the last item with ArrowUp and returns focus to the button on Tab", async () => {
    const user = userEvent.setup();
    const { container } = render(Menu, { label: "More actions", items });
    const next = container.appendChild(document.createElement("button"));
    const trigger = screen.getByRole("button", { name: "More actions" });
    trigger.focus();
    await user.keyboard("{ArrowUp}");
    await tick();
    expect(document.activeElement?.textContent?.trim()).toBe("Delete");
    await user.keyboard("{Tab}");
    expect(screen.queryByRole("menu")).toBeNull();
    // Focus went back to the button, so Tab carried on to the next control.
    expect(document.activeElement).toBe(next);
  });

  it("focuses the ticked choice first", async () => {
    render(MenuList, {
      label: "View",
      onclose: () => {},
      items: [
        { label: "One", checked: false, onselect: () => {} },
        { label: "Two", checked: true, onselect: () => {} },
      ],
    });
    await tick();
    expect(document.activeElement?.textContent?.trim()).toBe("Two");
  });

  it("reaches a marked field with the arrows, leaves its arrows alone, and keeps Tab for it", async () => {
    const user = userEvent.setup();
    const onclose = vi.fn();
    const field = createRawSnippet(() => ({
      render: () => '<input type="date" data-menu-focus aria-label="Pick a date" />',
    }));
    render(MenuList, {
      label: "Task",
      onclose,
      items: [
        { label: "Today", onselect: () => {} },
        { type: "custom", content: field },
      ],
    });
    await tick();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(screen.getByLabelText("Pick a date"));
    await user.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(screen.getByLabelText("Pick a date"));
    await user.keyboard("{Tab}");
    expect(onclose).not.toHaveBeenCalled();
  });

  it("leaves Escape alone when focus is somewhere else on the page", async () => {
    const user = userEvent.setup();
    const onclose = vi.fn();
    const outside = document.body.appendChild(document.createElement("input"));
    render(MenuList, { label: "Things", onclose, items, autofocus: "none" });
    outside.focus();
    const page = vi.fn();
    window.addEventListener("keydown", page);
    await user.keyboard("{Escape}");
    window.removeEventListener("keydown", page);
    outside.remove();
    expect(onclose).not.toHaveBeenCalled();
    expect(page).toHaveBeenCalled();
  });
});
