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
  /** Each colour's band is this share of an edge, so a few colours show on an edge at once
   *  (all six would be specks at icon size). */
  const BAND = 1 / 3;
  /** How long one band takes to move its own length along an edge. */
  const BAND_MS = 400;
  /** How far the colours have moved, as a share of one full rainbow cycle. */
  let flow = $state(0);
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
      if (rainbow) flow = (flow + (now - last) / (BAND_MS * RAINBOW.length)) % 1;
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
  {#each lines as l, i (i)}
    {#if rainbow}
      <!-- Each edge as six dashed copies, one per colour: bands a third of the edge long, side
           by side in rainbow order, all sliding along it together. Drawn in the viewBox's own
           units (not the non-scaling stroke) so the dashes measure the same in every browser;
           the width is an inline style because the stylesheet's 1.5px would beat an attribute,
           and in these units that's a line nine times too thick. -->
      {@const seg = Math.hypot(l.x2 - l.x1, l.y2 - l.y1) * BAND}
      {#each RAINBOW as colour, k (k)}
        <line
          class="glow"
          class:far={l.depth < 0}
          x1={l.x1}
          y1={l.y1}
          x2={l.x2}
          y2={l.y2}
          style:stroke={colour}
          style:stroke-width="{1.5 * pixel}px"
          stroke-dasharray="{seg} {seg * (RAINBOW.length - 1)}"
          stroke-dashoffset={-(k + flow * RAINBOW.length) * seg}
        />
      {/each}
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
    stroke-linecap: butt;
    vector-effect: none;
  }
  line.far {
    opacity: 0.35;
  }
</style>
