<script lang="ts" module>
  export type BrowserCommand = { name: "focus" | "reload"; n: number };
</script>

<script lang="ts">
  // The floating window's browser: an address bar over a page. The page is a native web view that
  // fills the window *under* this one. While a page is open, Rust shrinks this window's web view
  // to the bar, so the page gets every click below it and scrolls beneath the bar; this component
  // only says how tall the bar is, and whether a menu or panel is open and needs the whole window.
  import { untrack } from "svelte";
  import { looksLocal, pageAddress } from "../lib/browserAddress";
  import {
    floatBrowserLayout,
    floatBrowserGo,
    floatBrowserSearch,
    floatBrowserHide,
    floatBrowserTint,
    floatBrowserAgent,
    floatBrowserWide,
    floatBrowserNav,
    floatBrowserUrl,
    onFloatBrowserUrl,
  } from "../lib/backend";
  import { savePhone, savedPhone, siteOf } from "../lib/browserPhone";
  import { createScope } from "../lib/scope";
  import { toneOf } from "../lib/tone";

  interface Props {
    /** A menu or panel of the window is open over this view, so the page must step aside. */
    covered?: boolean;
    /** Where the buttons and address bar go (the window's top bar); in place when there is none. */
    host?: HTMLElement | null;
    /** The window's last request (focus the address bar, reload); each one has a new `n`. */
    command?: BrowserCommand;
    /** Whether the page's colour is pale or deep, so the window's header can match it; null when there is none. */
    tone?: "light" | "dark" | null;
  }
  let {
    host = null,
    covered = false,
    command = { name: "focus", n: 0 },
    tone = $bindable(null),
  }: Props = $props();
  // A request made before this view was shown is not for it.
  let seen = untrack(() => command.n);
  /** How often the page's colour is read. */
  const TINT_EVERY_MS = 300;
  /** How often the page's width is checked. */
  const WIDE_EVERY_MS = 1500;

  let top = $state<HTMLDivElement | null>(null);
  let field = $state<HTMLInputElement | null>(null);
  let navBar = $state<HTMLFormElement | null>(null);
  // The buttons and address bar sit in the window's top bar, over this view's tinted strip.
  $effect(() => {
    if (host && navBar && navBar.parentElement !== host) host.appendChild(navBar);
  });
  /** What is in the address bar. */
  let address = $state("");
  /** Whether the page is shown with its phone layout. */
  let phone = $state(false);
  /** The site of the page that is open. */
  let site = $state<string | null>(null);
  /** The page spills past the window's edge, so its phone layout may fit better. */
  let wide = $state(false);
  /** Whether the page is open, which the back, forward and reload buttons need. */
  let hasPage = $state(false);
  let problem = $state<string | null>(null);
  /** The page's top colour, which washes the bar over it as Safari's toolbar takes the page's colour. */
  let tint = $state<string | null>(null);
  /** Pages opened so far, and the one the tint was last read from at the page's top. */
  let loads = 0;
  let tintLoad = -1;
  /** The page has scrolled, so the bar turns from the page's colour to a translucent tint of it, as Safari's does. */
  let scrolled = $state(false);
  /** The tint that is shown: only while a page is open. */
  const shown = $derived(hasPage ? tint : null);
  $effect(() => {
    tone = shown ? toneOf(shown) : null;
  });

  $effect(() => {
    const scope = createScope();
    scope.keep(
      onFloatBrowserUrl((url) => {
        // Don't overwrite what you are typing.
        if (document.activeElement !== field) address = url;
        hasPage = true;
        site = siteOf(url);
        loads += 1;
        void followSite(url);
      }),
    );
    // The browser keeps its page while you are in another view: show that page's address again.
    void floatBrowserUrl()
      .then((url) => {
        if (url) {
          address = url;
          hasPage = true;
          site = siteOf(url);
          // The page was loaded as this site asks, so there is nothing to load again.
          void floatBrowserAgent(savedPhone(site))
            .then((now) => (phone = now))
            .catch(() => {});
        }
      })
      .catch(() => {});
    // Leaving this view: the page must not stay on top of the next one.
    scope.add(() => void floatBrowserHide().catch(() => {}));
    return () => scope.dispose();
  });

  // Read the page's top colour now and then: it changes with the page, and as you scroll.
  $effect(() => {
    if (!hasPage || covered) return;
    let stopped = false;
    const read = async () => {
      // Nobody sees the bar while the window is hidden.
      if (document.hidden) return;
      const answer = await floatBrowserTint().catch(() => null);
      if (stopped) return;
      const next = answer && /^[0-9a-f]{6}$/i.test(answer.hex) ? `#${answer.hex}` : null;
      // Once the page has scrolled, what is at its top edge is whatever scrolls under the bar (an
      // image, say), not the page's own colour: keep the colour read before it scrolled.
      if (!(answer?.scrolled && tint && tintLoad === loads)) {
        tint = next;
        tintLoad = loads;
      }
      scrolled = answer?.scrolled ?? false;
    };
    void read();
    const timer = setInterval(() => void read(), TINT_EVERY_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  });

  // Check now and then whether the page spills past the window, to suggest its phone layout.
  $effect(() => {
    if (!hasPage || covered || phone) {
      wide = false;
      return;
    }
    let stopped = false;
    const read = async () => {
      if (document.hidden) return;
      const answer = await floatBrowserWide().catch(() => null);
      if (!stopped) wide = answer === true;
    };
    void read();
    const timer = setInterval(() => void read(), WIDE_EVERY_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  });

  // Tell Rust how tall the bar is. With no page yet, or a menu or panel open, this window's web
  // view needs the whole window.
  $effect(() => {
    const el = top;
    if (!el) return;
    const expanded = covered || !hasPage;
    const page = hasPage;
    const report = () => void floatBrowserLayout(el.offsetHeight, expanded, page).catch(() => {});
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  });

  $effect(() => {
    if (command.n === seen) return;
    seen = command.n;
    if (command.name === "reload") void nav("reload");
    else {
      field?.focus();
      field?.select();
    }
  });

  async function go(event: SubmitEvent) {
    event.preventDefault();
    problem = null;
    const text = address.trim();
    if (!text) {
      problem = "Type a web address, like example.com, or something to search for.";
      return;
    }
    if (looksLocal(text)) {
      problem = "Pages on this computer or your own network can't be opened.";
      return;
    }
    try {
      // Anything that isn't an address is searched for with the engine chosen in Settings.
      const target = pageAddress(text) ?? (await floatBrowserSearch(text));
      // The site's layout is chosen before its first request, so it needs no second load.
      phone = await floatBrowserAgent(savedPhone(siteOf(target))).catch(() => phone);
      await floatBrowserGo(target);
      field?.blur();
    } catch (e) {
      problem = String(e);
    }
  }

  /** A page opened on another site (a link, say): ask for the layout chosen for that site, and load it again if that differs. */
  async function followSite(url: string) {
    const now = await floatBrowserAgent(savedPhone(siteOf(url))).catch(() => phone);
    if (now === phone) return;
    phone = now;
    await nav("reload");
  }

  /** The phone button: show this site as a phone or as a desktop from now on. */
  async function togglePhone() {
    const next = !phone;
    problem = null;
    try {
      phone = await floatBrowserAgent(next);
      if (site) savePhone(site, next);
      await floatBrowserNav("reload");
    } catch (e) {
      problem = String(e);
    }
  }

  async function nav(action: "back" | "forward" | "reload") {
    problem = null;
    try {
      await floatBrowserNav(action);
    } catch (e) {
      problem = String(e);
    }
  }
</script>

<div class="pad">
  <!-- The page's colour runs under the window's header and the address bar and meets the page, so
       the bar and the page look like one surface, as in Safari. -->
  <div
    class="top"
    bind:this={top}
    class:tinted={shown !== null}
    class:scrolled
    class:tone-light={tone === "light"}
    class:tone-dark={tone === "dark"}
    style:--tint={shown}
  >
    <form class="nav" bind:this={navBar} onsubmit={go}>
      <!-- Shown only while the pointer is over the window, like its other buttons. -->
      <span class="steps">
        <button
          type="button"
          aria-label="Back"
          title="Back"
          disabled={!hasPage}
          onclick={() => void nav("back")}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" /></svg>
        </button>
        <button
          type="button"
          aria-label="Forward"
          title="Forward"
          disabled={!hasPage}
          onclick={() => void nav("forward")}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
        </button>
      </span>
      <div class="address">
        <input
          bind:this={field}
          bind:value={address}
          type="text"
          aria-label="Address"
          placeholder="Search or type a web address"
          spellcheck="false"
          autocapitalize="off"
          autocomplete="off"
        />
        <span class="lead">
          <button
            type="button"
            class="phone"
            class:on={phone}
            class:suggest={wide}
            aria-label={phone ? "View as desktop" : "View as phone"}
            aria-pressed={phone}
            title={wide
              ? "This page is wider than the window. View as phone?"
              : phone
                ? "View as desktop"
                : "View as phone"}
            disabled={!hasPage}
            onclick={() => void togglePhone()}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <rect x="4.5" y="1.5" width="7" height="13" rx="1.5" />
              <path d="M7 12.5h2" />
            </svg>
          </button>
        </span>
        <span class="inside">
          <button
            type="button"
            aria-label="Reload"
            title="Reload"
            disabled={!hasPage}
            onclick={() => void nav("reload")}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3" />
            </svg>
          </button>
        </span>
      </div>
    </form>
    {#if problem}
      <p class="problem" role="alert">{problem}</p>
    {/if}
  </div>
  <!-- With a page open this window's web view is only as tall as the bar, so this isn't seen. -->
  <div class="page">
    {#if !hasPage}
      <p class="empty">Type an address or a search above to open a page.</p>
    {/if}
  </div>
</div>

<style>
  .pad {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: var(--space-0);
  }
  .top {
    position: relative;
    flex: none;
    /* The window's header floats over the top; the address bar sits just under it. */
    padding-top: var(--size-quick-bar);
  }
  /* The page's colour, solid at the top of the page and a translucent tint once it scrolls. */
  .top::before {
    content: "";
    position: absolute;
    inset: var(--space-0);
    background: var(--tint);
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--duration-normal);
  }
  .top.tinted::before {
    opacity: 1;
  }
  .top.tinted.scrolled::before {
    /* Light enough that the page beneath shows through, blurred, as under Safari's toolbar. */
    opacity: var(--opacity-faint);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
  }
  .nav {
    position: relative;
    display: flex;
    flex: 1;
    min-width: var(--space-0);
    align-items: center;
    gap: var(--space-1);
  }
  .nav button {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--size-control);
    height: var(--size-control);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
    transition:
      color var(--duration-fast),
      background var(--duration-fast);
  }
  .nav button:hover:not(:disabled) {
    color: var(--color-text);
    background: var(--color-glass-lift);
  }
  .nav button:disabled {
    opacity: var(--opacity-quiet);
    cursor: default;
  }
  svg {
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: var(--size-icon-stroke);
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .steps {
    display: flex;
    flex: none;
    gap: var(--space-1);
  }
  /* The reload button sits inside the right end of the address field, as in Safari. */
  .address {
    position: relative;
    display: flex;
    flex: 1;
    min-width: var(--space-0);
    align-items: center;
  }
  /* The phone button sits inside the left end of the address field, and reload inside the right. */
  .lead,
  .inside {
    position: absolute;
    display: flex;
  }
  .lead {
    left: var(--space-1);
  }
  .inside {
    right: var(--space-1);
  }
  .lead button,
  .inside button {
    /* Smaller than the field, so they sit inside its edge. */
    width: calc(var(--size-control) - var(--space-2));
    height: calc(var(--size-control) - var(--space-2));
    /* Round, like the buttons in the header's pill. */
    border-radius: var(--radius-full);
  }
  /* The phone layout is on: a plain filled circle, so the accent stays for the suggestion. */
  .nav button.phone.on:not(:disabled) {
    color: var(--color-text);
    background: var(--color-glass-lift);
  }
  /* The page spills past the window: the phone layout may fit it better. */
  .nav button.phone.suggest:not(:disabled) {
    color: var(--color-accent);
    background: var(--color-glass-lift);
  }
  input {
    flex: 1;
    min-width: var(--space-0);
    /* As tall as the buttons beside it. */
    box-sizing: border-box;
    height: var(--size-control);
    padding: var(--space-0) calc(var(--size-control) + var(--space-1)) var(--space-0)
      calc(var(--size-control) + var(--space-1));
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    /* Frosted glass, like the buttons in the header. */
    background: var(--color-glass);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-edge);
    border-radius: var(--radius-full);
    box-shadow: var(--shadow-glass);
  }
  input::placeholder {
    color: var(--color-text-muted);
  }
  .problem {
    position: relative;
    flex: none;
    margin: var(--space-0) var(--space-3) var(--space-2);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
  }
  .page {
    flex: 1;
    min-height: var(--space-0);
  }
  .empty {
    margin: var(--space-8) var(--space-4);
    text-align: center;
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
</style>
