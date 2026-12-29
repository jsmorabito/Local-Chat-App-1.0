<script lang="ts">
  import Notice from "./ui/Notice.svelte";
  // Settings › Skills: the skills in your libraries, and a form to make a new one. A skill is a
  // folder with a SKILL.md that tells a model how to do one kind of task. Making one writes
  // `Skills/<name>/SKILL.md` in the library you pick; the full viewer is the Skills page.
  import {
    createSkill,
    listSkills,
    type Library,
    type Settings,
    type SkillInfo,
  } from "../lib/backend";
  import { agentLibrary } from "../lib/agentFolder";
  import { href } from "../lib/router";
  import { toast } from "../lib/toast.svelte";
  import Button from "./ui/Button.svelte";
  import EmptyState from "./ui/EmptyState.svelte";
  import LinkRow from "./LinkRow.svelte";
  import SkillHubDialog from "./SkillHubDialog.svelte";
  import SettingRow from "./SettingRow.svelte";
  import SettingsCard from "./SettingsCard.svelte";

  interface Props {
    settings: Settings;
    /** Showing the form for a new skill, rather than the list. */
    creating?: boolean;
    /** Called once a change is kept, so the page can say "Saved". */
    onSaved?: () => void;
  }
  let { settings, creating = false, onSaved }: Props = $props();

  type Entry = SkillInfo & { library: Library };
  let entries = $state<Entry[]>([]);
  let loaded = $state(false);
  let error = $state<string | null>(null);

  async function load() {
    const found: Entry[] = [];
    const failed: string[] = [];
    await Promise.all(
      settings.libraries.map(async (library) => {
        try {
          for (const s of await listSkills(library.id)) found.push({ ...s, library });
        } catch (e) {
          failed.push(`${library.label}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }),
    );
    found.sort((a, b) => a.name.localeCompare(b.name));
    entries = found;
    error = failed.length ? `Couldn't read some skills. ${failed.join(" ")}` : null;
    loaded = true;
  }
  $effect(() => {
    if (!creating) void load();
  });

  const agent = $derived(agentLibrary(settings));
  let adding = $state(false);
  let name = $state("");
  let description = $state("");
  let instructions = $state("");
  let libraryId = $state("");
  let saving = $state(false);
  // The agent folder first, else the first library, until you pick another.
  $effect(() => {
    if (!libraryId) libraryId = agent?.id ?? settings.libraries[0]?.id ?? "";
  });
  const ready = $derived(name.trim() !== "" && instructions.trim() !== "" && libraryId !== "");

  async function create() {
    if (!ready || saving) return;
    saving = true;
    error = null;
    try {
      await createSkill(libraryId, name, description, instructions);
      onSaved?.();
      toast("Skill created", { tone: "success" });
      location.hash = href({ name: "settings", section: "skills" });
    } catch (e) {
      error = `The skill wasn't made. ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      saving = false;
    }
  }
</script>

{#if creating}
  <a class="back" href={href({ name: "settings", section: "skills" })}>‹ Skills</a>
  <h1 class="text-large-title">New skill</h1>
  {#if error}<Notice tone="danger">{error}</Notice>{/if}
  {#if settings.libraries.length === 0}
    <p class="lede">Add a library first (Settings › Libraries). A skill is saved in one.</p>
  {:else}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <SettingsCard>
        <SettingRow wide id="skill-name" title="Name">
          <input
            id="skill-name"
            type="text"
            bind:value={name}
            maxlength="80"
            autocomplete="off"
            placeholder="For example: Write release notes"
          />
        </SettingRow>
        <SettingRow
          wide
          id="skill-description"
          title="When to use it"
          description="One line the assistant reads to decide whether this skill fits the task. Optional."
        >
          <input
            id="skill-description"
            type="text"
            bind:value={description}
            maxlength="300"
            autocomplete="off"
            aria-describedby="skill-description-description"
          />
        </SettingRow>
        <SettingRow wide id="skill-instructions" title="Instructions">
          <textarea
            id="skill-instructions"
            rows="12"
            bind:value={instructions}
            placeholder="Describe the steps, tone and anything to avoid."
            spellcheck="true"></textarea>
        </SettingRow>
        {#if settings.libraries.length > 1}
          <SettingRow id="skill-library" title="Save in">
            <select id="skill-library" bind:value={libraryId}>
              {#each settings.libraries as lib (lib.id)}
                <option value={lib.id}>{lib.label}</option>
              {/each}
            </select>
          </SettingRow>
        {/if}
      </SettingsCard>
      <div class="actions">
        <Button href={href({ name: "settings", section: "skills" })}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={!ready} loading={saving}
          >{saving ? "Creating…" : "Create"}</Button
        >
      </div>
    </form>
  {/if}
{:else}
  <h1 class="text-large-title">Skills</h1>
  <p class="lede">
    Reusable instructions the assistant reads when a task calls for them. They are plain files in
    your libraries, so you can edit them anywhere.
  </p>
  {#if error}<Notice tone="danger">{error}</Notice>{/if}
  <SettingsCard
    title="Add from GitHub"
    description="Install a skill, or a bundle of them, from a public GitHub repository. You read each one before it is copied into your agent folder."
  >
    <SettingRow
      title="Add skills from GitHub"
      description={agent ? undefined : "Choose an agent folder in Settings › Libraries first."}
    >
      <Button size="sm" disabled={!agent} onclick={() => (adding = true)}>Add from GitHub…</Button>
    </SettingRow>
  </SettingsCard>
  {#if adding}
    <SkillHubDialog onClose={() => (adding = false)} onInstalled={() => void load()} />
  {/if}
  <SettingsCard
    title={loaded && entries.length > 0
      ? `${entries.length} ${entries.length === 1 ? "skill" : "skills"}`
      : "Your skills"}
    add={{
      label: "New skill",
      onclick: () => (location.hash = href({ name: "settings", section: "skills", item: "new" })),
    }}
  >
    {#if loaded && entries.length === 0}
      <EmptyState title="No skills created">
        Skills are reusable instructions the assistant reads when a task calls for them.
        {#snippet action()}
          <Button size="sm" href={href({ name: "settings", section: "skills", item: "new" })}
            >New skill</Button
          >
        {/snippet}
      </EmptyState>
    {:else if !loaded}
      <SettingRow title="Loading…" />
    {:else}
      {#each entries as e (`${e.library.id}/${e.folder}`)}
        <LinkRow
          href={href({ name: "skills", skill: `${e.library.id}/${e.folder}` })}
          title={e.name}
          description={e.description || undefined}
          value={e.library.label}
        />
      {/each}
    {/if}
  </SettingsCard>
{/if}

<style>
  .lede {
    max-width: var(--size-prose-max);
    color: var(--color-text-muted);
  }
  .back {
    display: inline-block;
    margin-bottom: var(--space-4);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    text-decoration: none;
  }
  .actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-3);
  }
</style>
