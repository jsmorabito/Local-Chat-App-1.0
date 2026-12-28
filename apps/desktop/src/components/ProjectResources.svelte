<script lang="ts">
  // The links you keep with a project, each with its site's own icon.
  import Modal from "./Modal.svelte";
  import IntegrationIcon from "./IntegrationIcon.svelte";
  import Icon from "./Icon.svelte";
  import Button from "./ui/Button.svelte";
  import Menu from "./ui/Menu.svelte";
  import TextField from "./ui/TextField.svelte";
  import { openLink } from "../lib/backend";
  import { parseResource, webAddress, writeResource, type Resource } from "../lib/resources";

  let {
    resources,
    saving = false,
    onchange,
  }: {
    /** As the project's note has them. */
    resources: string[];
    saving?: boolean;
    onchange: (resources: string[]) => void;
  } = $props();

  // A line that isn't a web link stays in the note, unlisted.
  const links = $derived(
    resources.flatMap((line, at) => {
      const link = parseResource(line);
      return link ? [{ ...link, at }] : [];
    }),
  );

  /** The dialog: the line being changed, or -1 for a new one; null when shut. */
  let editing = $state<number | null>(null);
  let url = $state("");
  let title = $state("");
  let error = $state<string | null>(null);

  function show(link?: Resource & { at: number }) {
    editing = link?.at ?? -1;
    url = link?.url ?? "";
    title = link?.title ?? "";
    error = null;
  }

  function submit(e: SubmitEvent) {
    e.preventDefault();
    const address = webAddress(url);
    if (!address) {
      error = "Paste a web address, such as https://design.penpot.app/…";
      return;
    }
    const line = writeResource({ url: address, title });
    onchange(
      editing === -1 ? [...resources, line] : resources.map((r, i) => (i === editing ? line : r)),
    );
    editing = null;
  }

  const focus = (node: HTMLElement) => node.querySelector("input")?.focus();
</script>

<section class="resources" aria-label="Resources">
  <div class="head">
    <h2>Resources</h2>
    <Button size="sm" disabled={saving} onclick={() => show()}>
      <Icon name="plus" size="var(--size-icon-sm)" /> Add link
    </Button>
  </div>
  {#if links.length > 0}
    <ul>
      {#each links as link (link.at)}
        <li>
          <button
            type="button"
            class="open"
            title={link.url}
            onclick={() => void openLink(link.url)}
          >
            <IntegrationIcon icon="globe" site={link.url} small />
            <span>{link.title}</span>
          </button>
          <Menu
            label={`Actions for ${link.title}`}
            items={[
              { label: "Edit…", onselect: () => show(link) },
              {
                label: "Remove",
                danger: true,
                onselect: () => onchange(resources.filter((_, i) => i !== link.at)),
              },
            ]}
          />
        </li>
      {/each}
    </ul>
  {/if}
</section>

{#if editing !== null}
  <Modal
    title={editing === -1 ? "Add link to project" : "Edit link"}
    onClose={() => (editing = null)}
  >
    <form onsubmit={submit}>
      <label use:focus>
        <span>URL</span>
        <TextField bind:value={url} placeholder="https://…" />
      </label>
      <label>
        <span>Title (optional)</span>
        <TextField bind:value={title} maxlength={120} />
      </label>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="actions">
        <Button onclick={() => (editing = null)}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={!url.trim()}>
          {editing === -1 ? "Add link" : "Save link"}
        </Button>
      </div>
    </form>
  </Modal>
{/if}

<style>
  .resources {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }
  h2 {
    margin: var(--space-0);
    font-size: var(--font-size-md);
    font-weight: var(--font-weight-semibold);
  }
  ul {
    list-style: none;
    margin: var(--space-0);
    padding: var(--space-0);
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }
  .open {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    padding: var(--space-2) var(--space-0);
    font: inherit;
    font-size: var(--font-size-sm);
    text-align: left;
    color: var(--color-text);
    background: none;
    border: none;
    cursor: pointer;
  }
  .open span {
    overflow-wrap: anywhere;
  }
  .open:hover span {
    color: var(--color-accent);
  }
  form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: var(--size-dialog-form);
  }
  label {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
  }
  .error {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
