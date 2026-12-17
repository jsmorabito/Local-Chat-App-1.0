<script lang="ts" module>
  /** The figures the dots move through, after sacred geometry. */
  export const PATTERNS = ["seed", "hexagram", "vesica", "spiral", "tetractys"] as const;
  export type Pattern = (typeof PATTERNS)[number];

  interface Dot {
    x: number;
    y: number;
    /** Where the dot comes in its figure's sequence (sets its animation delay). */
    i: number;
    kind?: string;
  }

  const round = (n: number) => Math.round(n * 100) / 100;
  /** `n` points evenly round a circle of radius `r`, starting at the top. */
  function ring(n: number, r: number, kind?: (k: number) => string): Dot[] {
    return Array.from({ length: n }, (_, k) => {
      const a = ((k * 360) / n - 90) * (Math.PI / 180);
      return { x: round(r * Math.cos(a)), y: round(r * Math.sin(a)), i: k, kind: kind?.(k) };
    });
  }

  const GOLDEN_ANGLE = 137.508 * (Math.PI / 180);

  /** The still dots of each figure, in a 20-unit box centred on 0,0. */
  export function dotsOf(pattern: Pattern): Dot[] {
    switch (pattern) {
      // Seed of Life: a centre and the six centres around it, lit in turn.
      case "seed":
        return [{ x: 0, y: 0, i: 0, kind: "centre" }, ...ring(6, 6.5)];
      // Star of David: two triangles of the hexagon, trading places while the star turns.
      case "hexagram":
        return ring(6, 7.5, (k) => (k % 2 ? "b" : "a"));
      // Vesica piscis: two circles through each other's centres; their centres stay put.
      case "vesica":
        return [
          { x: -3, y: 0, i: 0, kind: "centre" },
          { x: 3, y: 0, i: 1, kind: "centre" },
        ];
      // Golden-angle spiral (a sunflower's seeds), each seed appearing after the last.
      case "spiral":
        return Array.from({ length: 10 }, (_, i) => ({
          x: round(2.8 * Math.sqrt(i) * Math.cos(i * GOLDEN_ANGLE)),
          y: round(2.8 * Math.sqrt(i) * Math.sin(i * GOLDEN_ANGLE)),
          i,
        }));
      // Tetractys: ten points in rows of one to four, lit row by row.
      case "tetractys":
        return [1, 2, 3, 4].flatMap((count, row) =>
          Array.from({ length: count }, (_, j) => ({
            x: round((j - (count - 1) / 2) * 4),
            y: round((row - 1.5) * 3.8),
            i: row,
          })),
        );
    }
  }
</script>

<script lang="ts">
  interface Props {
    /** What the assistant is doing, for screen readers; "Thinking" by default. */
    label?: string;
    /** The figure to show; one is picked at random when not given. */
    pattern?: Pattern;
  }
  let { label = "Thinking", pattern }: Props = $props();
  const random = PATTERNS[Math.floor(Math.random() * PATTERNS.length)] ?? "seed";
  const shown = $derived(pattern ?? random);
  const dots = $derived(dotsOf(shown));
</script>

<!-- A small indigo figure whose dots move while the assistant works. -->
<span class="typing" role="status" aria-label={label} data-pattern={shown}>
  <svg viewBox="-10 -10 20 20" aria-hidden="true">
    <g class="figure {shown}">
      {#each dots as d, n (n)}
        <circle class="dot {d.kind ?? ''}" cx={d.x} cy={d.y} r="1.5" style:--i={d.i} />
      {/each}
      {#if shown === "vesica"}
        <g transform="translate(-3 0)"><circle class="orbit" r="1.6" /></g>
        <g transform="translate(3 0)"><circle class="orbit back" r="1.6" /></g>
      {/if}
    </g>
  </svg>
</span>

<style>
  .typing {
    display: inline-flex;
    align-items: center;
    padding: var(--space-1) var(--space-0);
    vertical-align: middle;
  }
  svg {
    width: var(--space-4);
    height: var(--space-4);
    overflow: visible;
  }
  circle {
    fill: var(--color-accent);
  }
  .dot {
    transform-box: fill-box;
    transform-origin: center;
  }
  /* Groups and orbits turn about their own 0,0. */
  .figure,
  .orbit {
    transform-origin: 0 0;
  }

  /* Seed of Life: the ring lights up one centre after another; the middle breathes. */
  .seed .dot {
    animation: glow calc(var(--duration-normal) * 6) ease-in-out infinite;
    animation-delay: calc(var(--i) * var(--duration-normal));
  }
  .seed .centre {
    animation-name: breathe;
  }

  /* Star of David: the two triangles take turns, the star slowly turns. */
  .hexagram {
    animation: turn calc(var(--duration-pulse) * 6) linear infinite;
  }
  .hexagram .dot {
    animation: swap calc(var(--duration-pulse) * 1.6) ease-in-out infinite;
  }
  .hexagram .b {
    animation-delay: calc(var(--duration-pulse) * -0.8);
  }

  /* Vesica piscis: each dot runs round its circle, which passes through the other's centre. */
  .vesica .centre {
    opacity: var(--opacity-faint);
  }
  .orbit {
    animation: orbit calc(var(--duration-pulse) * 1.8) linear infinite;
  }
  .orbit.back {
    animation-direction: reverse;
    animation-delay: calc(var(--duration-pulse) * -0.9);
  }

  /* Golden-angle spiral: seeds appear outward, then fade together. */
  .spiral {
    animation: turn calc(var(--duration-pulse) * 8) linear infinite;
  }
  .spiral .dot {
    animation: bloom calc(var(--duration-pulse) * 2) ease-out infinite;
    animation-delay: calc(var(--i) * var(--duration-fast));
  }

  /* Tetractys: one, two, three, four, lit row by row. */
  .tetractys .dot {
    animation: glow calc(var(--duration-normal) * 6) ease-in-out infinite;
    animation-delay: calc(var(--i) * var(--duration-normal) * 1.5);
  }

  @keyframes glow {
    0%,
    100% {
      opacity: 0.25;
      transform: scale(0.7);
    }
    35% {
      opacity: 1;
      transform: scale(1);
    }
  }
  @keyframes breathe {
    0%,
    100% {
      opacity: 0.5;
      transform: scale(0.8);
    }
    50% {
      opacity: 1;
      transform: scale(1.1);
    }
  }
  @keyframes swap {
    0%,
    100% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.2;
      transform: scale(0.6);
    }
  }
  @keyframes bloom {
    0% {
      opacity: 0;
      transform: scale(0.3);
    }
    20%,
    70% {
      opacity: 1;
      transform: scale(1);
    }
    100% {
      opacity: 0;
      transform: scale(1);
    }
  }
  @keyframes turn {
    to {
      transform: rotate(360deg);
    }
  }
  @keyframes orbit {
    from {
      transform: rotate(0deg) translateX(6px);
    }
    to {
      transform: rotate(360deg) translateX(6px);
    }
  }

  /* No motion: the figure stands still. */
  @media (prefers-reduced-motion: reduce) {
    .figure,
    circle {
      animation: none;
    }
    .orbit {
      transform: translateX(6px);
    }
  }
</style>
