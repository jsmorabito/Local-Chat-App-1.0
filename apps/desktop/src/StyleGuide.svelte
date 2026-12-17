<script lang="ts">
  import css from "./styles/tokens.css?raw";
  import Badge from "./components/ui/Badge.svelte";
  import Button from "./components/ui/Button.svelte";
  import EmptyState from "./components/ui/EmptyState.svelte";
  import Menu from "./components/ui/Menu.svelte";
  import Notice from "./components/ui/Notice.svelte";
  import SegmentedControl from "./components/ui/SegmentedControl.svelte";
  import Select from "./components/ui/Select.svelte";
  import Spinner from "./components/ui/Spinner.svelte";
  import Switch from "./components/ui/Switch.svelte";
  import TextField from "./components/ui/TextField.svelte";
  import Tooltip from "./components/ui/Tooltip.svelte";
  import { toast } from "./lib/toast.svelte";
  import { applyTheme, loadTheme, type Theme } from "./lib/theme";
  import { TOKEN_GROUPS, groupOf, parseTokens, type Token } from "./lib/tokens";

  // Tiny style guide (build plan task 2.2): renders every token from tokens.css.
  const { light } = parseTokens(css);
  const labels = [...new Set(TOKEN_GROUPS.map((g) => g.label))];
  const byLabel = (label: string): Token[] =>
    light.filter((t) => TOKEN_GROUPS.find((g) => g.label === label && t.name.startsWith(g.prefix)));

  let theme = $state<Theme>(loadTheme());
  let segment = $state("two");
  let choice = $state("a");
  let on = $state(true);
  $effect(() => applyTheme(theme));
</script>

<div class="guide">
  <header>
    <h1>Design tokens</h1>
    <div class="theme" role="radiogroup" aria-label="Theme">
      {#each ["system", "light", "dark"] as const as option (option)}
        <label>
          <input type="radio" name="theme" value={option} bind:group={theme} />
          {option}
        </label>
      {/each}
    </div>
  </header>

  {#each labels as label (label)}
    <section>
      <h2>{label}</h2>
      <ul>
        {#each byLabel(label) as token (token.name)}
          <li>
            {#if groupOf(token.name) === "color"}
              <span class="swatch" style="background: var({token.name})"></span>
            {:else if token.name.startsWith("--font-size-")}
              <span class="sample" style="font-size: var({token.name})">Aa</span>
            {:else if token.name.startsWith("--font-weight-")}
              <span class="sample" style="font-weight: var({token.name})">Aa</span>
            {:else if token.name === "--font-sans" || token.name === "--font-mono"}
              <span class="sample" style="font-family: var({token.name})">The quick brown fox</span>
            {:else if token.name.startsWith("--line-height-")}
              <span class="sample lines" style="line-height: var({token.name})"
                >Line one<br />Line two</span
              >
            {:else if groupOf(token.name) === "space"}
              <span class="bar" style="padding-left: var({token.name})"></span>
            {:else if groupOf(token.name) === "radius"}
              <span class="box" style="border-radius: var({token.name})"></span>
            {:else if groupOf(token.name) === "shadow"}
              <span class="box" style="box-shadow: var({token.name})"></span>
            {:else if groupOf(token.name) === "border"}
              <span class="line" style="border-top-width: var({token.name})"></span>
            {:else}
              <span></span>
            {/if}
            <code>{token.name}</code>
            <span class="value">{token.value}</span>
          </li>
        {/each}
      </ul>
    </section>
  {/each}

  <section class="components">
    <h2>Components</h2>
    <p class="note">
      Everything below is in <code>components/ui</code>. Use these before writing new ones.
    </p>
    <div class="demo">
      <h3>Button</h3>
      <div class="row">
        <Button variant="primary">Save</Button>
        <Button>Cancel</Button>
        <Button variant="danger">Remove</Button>
        <Button variant="link">Learn more</Button>
        <Button size="sm">Edit</Button>
        <Button variant="primary" loading>Saving</Button>
        <Button disabled>Disabled</Button>
      </div>
      <h3>Badge</h3>
      <div class="row">
        <Badge>Neutral</Badge><Badge tone="accent">Default</Badge><Badge tone="success"
          >Enabled</Badge
        ><Badge tone="warning">Beta</Badge><Badge tone="danger">Needs attention</Badge>
      </div>
      <h3>Notice</h3>
      <Notice>Plain information.</Notice>
      <Notice tone="success">It worked.</Notice>
      <Notice tone="warning">Check this first.</Notice>
      <Notice tone="danger">That change wasn't saved.</Notice>
      <h3>Fields</h3>
      <div class="row">
        <TextField aria-label="Name" placeholder="Text field" />
        <TextField aria-label="Invalid" placeholder="Invalid" invalid />
        <Select
          label="Choice"
          bind:value={choice}
          options={[
            { value: "a", label: "First option" },
            { value: "b", label: "Second option" },
          ]}
        />
        <Switch label="Sample switch" bind:checked={on} />
      </div>
      <h3>Segmented control</h3>
      <SegmentedControl
        label="Sample"
        bind:value={segment}
        options={[
          { value: "one", label: "One" },
          { value: "two", label: "Two" },
          { value: "three", label: "Three" },
        ]}
      />
      <h3>Menu, tooltip, toast, spinner</h3>
      <div class="row">
        <Menu
          label="More actions"
          items={[
            { label: "Rename", onselect: () => toast("Renamed", { tone: "success" }) },
            {
              label: "Delete",
              onselect: () => toast("Couldn't delete", { tone: "danger" }),
              danger: true,
            },
          ]}
        />
        <Tooltip text="Hint on hover or focus"><Button size="sm">Hover me</Button></Tooltip>
        <Button onclick={() => toast("Saved")}>Show a toast</Button>
        <Spinner />
      </div>
      <h3>Empty state</h3>
      <div class="boxed">
        <EmptyState title="No skills created">
          Skills are reusable instructions.
          {#snippet action()}<Button size="sm">New skill</Button>{/snippet}
        </EmptyState>
      </div>
    </div>
  </section>
</div>

<style>
  .note {
    color: var(--color-text-muted);
  }
  h3 {
    margin: var(--space-4) var(--space-0) var(--space-2);
    font-size: var(--font-size-md);
    font-weight: var(--font-weight-medium);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3);
  }
  .boxed {
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .guide {
    padding: var(--space-8);
    max-width: var(--size-content-max);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
  }
  h1 {
    font-size: var(--font-size-2xl);
    font-weight: var(--font-weight-semibold);
  }
  h2 {
    font-size: var(--font-size-lg);
    font-weight: var(--font-weight-semibold);
    margin-top: var(--space-8);
  }
  .theme {
    display: flex;
    gap: var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  ul {
    list-style: none;
    padding: var(--space-0);
    margin: var(--space-0);
    display: grid;
    gap: var(--space-2);
  }
  li {
    display: grid;
    grid-template-columns: var(--size-sidebar) minmax(0, 1fr) minmax(0, 1fr);
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  code {
    font-size: var(--font-size-sm);
  }
  .value {
    overflow-wrap: anywhere;
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
    font-family: var(--font-mono);
  }
  .swatch,
  .box {
    display: block;
    width: var(--size-control);
    height: var(--size-control);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .box {
    background: var(--color-surface-raised);
  }
  .bar {
    display: block;
    height: var(--space-3);
    width: var(--space-0);
    background: var(--color-accent);
    border-radius: var(--radius-sm);
  }
  .line {
    display: block;
    width: var(--size-control);
    border-top: var(--border-width) solid var(--color-text);
  }
  .lines {
    font-size: var(--font-size-sm);
  }
</style>
