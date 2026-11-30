<script lang="ts">
  import { project, randomSolid, type Solid } from "../lib/platonic";

  let {
    size = 44,
    solid = randomSolid(),
    spinning = true,
  }: {
    size?: number;
    solid?: Solid;
    /** Turning; when false it holds where it is (a button's icon spins only on hover). */
    spinning?: boolean;
  } = $props();

  /** One full turn takes this long: slow enough to sit quietly beside the greeting. */
  const TURN_MS = 10_000;
  /** Tipped toward you a little, so the top shows and it doesn't read as a flat outline. */
  const TILT = 0.45;
  /** A still pose, for reduced motion and the first frame. */
  let angle = $state(0.5);
  const lines = $derived(project(solid, angle, TILT));

  $effect(() => {
    if (!spinning) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (still || typeof requestAnimationFrame !== "function") return;
    let frame = 0;
    let last = performance.now();
    // Carries on from wherever it stopped.
    const tick = (now: number) => {
      angle += ((now - last) / TURN_MS) * Math.PI * 2;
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
    <line x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} class:far={l.depth < 0} />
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
  line.far {
    opacity: 0.35;
  }
</style>
