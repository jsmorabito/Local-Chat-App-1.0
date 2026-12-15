<script lang="ts">
  import { project, randomSolid, type Solid } from "../lib/platonic";

  let {
    size = 44,
    solid = randomSolid(),
    spinning = true,
    rainbow = false,
  }: {
    size?: number;
    solid?: Solid;
    /** Turning; when false it holds where it is (a button's icon spins only on hover). */
    spinning?: boolean;
    /** Colours run along every edge, like light down a wire (the help button's easter egg). */
    rainbow?: boolean;
  } = $props();

  /** One full turn takes this long: slow enough to sit quietly beside the greeting. */
  const TURN_MS = 10_000;
  /** Tipped toward you a little, so the top shows and it doesn't read as a flat outline. */
  const TILT = 0.45;
  /** A still pose, for reduced motion and the first frame. */
  let angle = $state(0.5);
  const lines = $derived(project(solid, angle, TILT));

  /** The rainbow's colours, in the order they travel. */
  const RAINBOW = [1, 2, 3, 4, 5, 6].map((n) => `var(--color-rainbow-${n})`);
  /** One full rainbow spans this many edge lengths, so a few colours show on an edge at once
   *  (all six on one edge would be too tight at icon size). */
  const CYCLE_EDGES = 2;
  /** How long the colours take to move one full rainbow along an edge. */
  const CYCLE_MS = 2_400;
  /** How far the colours have moved, as a share of one full rainbow cycle. */
  let flow = $state(0);
  /** Gradient ids, unique to this drawing. */
  const uid = `solid-${Math.random().toString(36).slice(2, 8)}`;
  /** The viewBox is 2.2 units across, so this is one screen pixel in its units. */
  const pixel = $derived(2.2 / size);

  $effect(() => {
    if (!spinning) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (still || typeof requestAnimationFrame !== "function") return;
    let frame = 0;
    let last = performance.now();
    // Carries on from wherever it stopped.
    const tick = (now: number) => {
      angle += ((now - last) / TURN_MS) * Math.PI * 2;
      if (rainbow) flow = (flow + (now - last) / CYCLE_MS) % 1;
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  });
</script>

<!-- A wireframe Platonic solid turning on its vertical axis; the far edges are fainter. -->
<svg
  class="solid"
  width={size}
  height={size}
  viewBox="-1.1 -1.1 2.2 2.2"
  data-solid={solid.name}
  aria-hidden="true"
>
  {#if rainbow}
    <!-- One gradient per edge, running along it: the six colours blend into each other and
         repeat every CYCLE_EDGES edge lengths, and the whole pattern slides from one end of the
         edge toward the other. -->
    <defs>
      {#each lines as l, i (i)}
        {@const dx = (l.x2 - l.x1) * CYCLE_EDGES}
        {@const dy = (l.y2 - l.y1) * CYCLE_EDGES}
        <linearGradient
          id="{uid}-{i}"
          gradientUnits="userSpaceOnUse"
          spreadMethod="repeat"
          x1={l.x1 + dx * flow}
          y1={l.y1 + dy * flow}
          x2={l.x1 + dx * (flow + 1)}
          y2={l.y1 + dy * (flow + 1)}
        >
          {#each [...RAINBOW, RAINBOW[0]] as colour, k (k)}
            <stop offset={k / RAINBOW.length} style:stop-color={colour} />
          {/each}
        </linearGradient>
      {/each}
    </defs>
  {/if}
  {#each lines as l, i (i)}
    {#if rainbow}
      <!-- Drawn in the viewBox's own units (not the non-scaling stroke) so the gradient lines up
           with the edge in every browser; the width is an inline style because the
           stylesheet's 1.5px would beat an attribute, and in these units that's a line nine
           times too thick. -->
      <line
        class="glow"
        class:far={l.depth < 0}
        x1={l.x1}
        y1={l.y1}
        x2={l.x2}
        y2={l.y2}
        style:stroke="url(#{uid}-{i})"
        style:stroke-width="{1.5 * pixel}px"
      />
    {:else}
      <line x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} class:far={l.depth < 0} />
    {/if}
  {/each}
</svg>

<style>
  .solid {
    display: block;
    overflow: visible;
  }
  line {
    /* Indigo unless whatever holds it sets --solid-color (the help button's is neutral). */
    stroke: var(--solid-color, var(--color-accent));
    stroke-width: var(--border-width-medium);
    stroke-linecap: round;
    vector-effect: non-scaling-stroke;
  }
  line.glow {
    vector-effect: none;
  }
  line.far {
    opacity: var(--opacity-faint);
  }
</style>
