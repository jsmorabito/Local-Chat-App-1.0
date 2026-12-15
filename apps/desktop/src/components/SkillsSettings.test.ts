// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, resetMemoryBackend, type Settings } from "../lib/backend";
import SkillsSettings from "./SkillsSettings.svelte";

const LIB = { id: "lib-1", label: "Notes", path: "/n", role: "vault" as const };
const settings: Settings = { ...DEFAULT_SETTINGS, libraries: [LIB] };

describe("Settings › Skills (mocked IPC)", () => {
  let skills: Array<{ name: string; description: string; folder: string }>;
  let created: unknown[];

  beforeEach(() => {
    skills = [];
    created = [];
    mockIPC(
      (cmd, args) => {
        if (cmd === "list_skills") return skills;
        if (cmd === "create_skill") {
          created.push(args);
          const a = args as { name: string; description: string };
          if (a.name === "Taken") throw new Error("A skill with that name already exists");
          return { name: a.name, description: a.description, folder: "Skills/x" };
        }
        throw new Error(`unexpected command ${cmd}`);
      },
      { shouldMockEvents: true },
    );
  });
  afterEach(() => {
    cleanup();
    clearMocks();
    resetMemoryBackend();
    location.hash = "";
  });

  it("says when there are no skills and offers a new one", async () => {
    render(SkillsSettings, { settings });
    expect(await screen.findByText("No skills created")).toBeTruthy();
    expect(screen.getByRole("link", { name: "New skill" }).getAttribute("href")).toBe(
      "#/settings/skills/new",
    );
  });

  it("lists skills with where each one is", async () => {
    skills = [{ name: "log-change", description: "Record a change.", folder: "Skills/log-change" }];
    render(SkillsSettings, { settings });
    expect(await screen.findByText("log-change")).toBeTruthy();
    expect(screen.getByText("Record a change.")).toBeTruthy();
    expect(screen.getByText("Notes")).toBeTruthy();
  });

  it("keeps Create off until there is a name and instructions, then makes the skill", async () => {
    const user = userEvent.setup();
    let saved = 0;
    render(SkillsSettings, { settings, creating: true, onSaved: () => saved++ });
    const create = screen.getByRole("button", { name: "Create" }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    await user.type(screen.getByLabelText("Name"), "Write release notes");
    expect(create.disabled).toBe(true);
    await user.type(screen.getByLabelText("Instructions"), "Be brief.");
    expect(create.disabled).toBe(false);
    await user.click(create);
    await waitFor(() => expect(saved).toBe(1));
    expect(created[0]).toEqual({
      library: "lib-1",
      name: "Write release notes",
      description: "",
      instructions: "Be brief.",
    });
    expect(location.hash).toBe("#/settings/skills");
  });

  it("shows why a skill wasn't made and stays on the form", async () => {
    const user = userEvent.setup();
    render(SkillsSettings, { settings, creating: true });
    await user.type(screen.getByLabelText("Name"), "Taken");
    await user.type(screen.getByLabelText("Instructions"), "x");
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect((await screen.findByRole("alert")).textContent).toContain("already exists");
    expect(screen.getByLabelText("Name")).toBeTruthy();
  });
});
