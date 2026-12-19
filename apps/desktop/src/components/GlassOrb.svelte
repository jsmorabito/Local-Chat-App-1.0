<script lang="ts">
  let {
    lit = false,
  }: {
    /** Pointed at or open: the lights and halo glow brighter. */
    lit?: boolean;
  } = $props();
</script>

<!-- A green glass ball around a hot core, with soft lights drifting inside it, a wispy layer
     turning slowly and a halo around it. The motion is all CSS, so it costs nothing in script,
     and it holds still when the system asks for less motion. -->
<span class="orb" class:lit aria-hidden="true">
  <span class="halo"></span>
  <span class="glass">
    <span class="core"></span>
    <span class="wisp"></span>
    <span class="wisp back"></span>
    <span class="depth"></span>
    <span class="glow one"></span>
    <span class="glow two"></span>
    <span class="glow three"></span>
    <span class="shine"></span>
    <span class="bounce"></span>
  </span>
</span>

<style>
  .orb {
    position: relative;
    display: block;
    width: var(--size-sphere);
    height: var(--size-sphere);
  }
  /* The glow that spills past the edge, like the dashboard's light on its own backdrop. */
  .halo {
    position: absolute;
    inset: calc(var(--space-1) * -1);
    border-radius: var(--radius-full);
    background: radial-gradient(circle, var(--color-sphere-halo), transparent 70%);
    filter: blur(3px);
    opacity: var(--opacity-soft);
    transition: opacity var(--duration-normal);
  }
  .lit .halo {
    opacity: 1;
  }
  .glass {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border: var(--border-width) solid var(--color-sphere-glass);
    border-radius: var(--radius-full);
    /* Dark green at the edge, green through the body, and the yellow core a little low and left
       of centre. */
    background: radial-gradient(
      circle at 40% 58%,
      var(--color-sphere-core),
      var(--color-sphere-glass) 30%,
      var(--color-sphere-deep) 85%
    );
    /* Keeps the blurred lights inside the rounded edge. */
    isolation: isolate;
  }
  /* The hot core: it swells and fades a little, like it is breathing. */
  .core {
    position: absolute;
    inset: 0;
    border-radius: var(--radius-full);
    background: radial-gradient(circle at 40% 58%, var(--color-sphere-core), transparent 42%);
    animation: breathe var(--duration-sphere-1) ease-in-out infinite alternate;
  }
  @keyframes breathe {
    from {
      opacity: var(--opacity-soft);
      transform: scale(0.85);
    }
    to {
      opacity: 1;
      transform: scale(1.1);
    }
  }
  /* The translucent membranes that swirl around the core: one turns each way, and they are
     taller than the ball so their edges sweep across it like folds of a veil. */
  .wisp {
    position: absolute;
    inset: 0;
    border-radius: var(--radius-full);
    background: conic-gradient(
      from 0deg,
      transparent,
      var(--color-sphere-glow-1),
      transparent 22%,
      var(--color-sphere-glow-2),
      transparent 55%,
      var(--color-sphere-glow-3),
      transparent 80%
    );
    filter: blur(1px);
    opacity: var(--opacity-strong);
    animation: turn var(--duration-sphere-spin) linear infinite;
  }
  .wisp.back {
    background: conic-gradient(
      from 90deg,
      transparent 10%,
      var(--color-sphere-rim),
      transparent 35%,
      var(--color-sphere-glow-3),
      transparent 70%,
      var(--color-sphere-glow-1),
      transparent 92%
    );
    opacity: var(--opacity-soft);
    transform: scale(1.4, 0.8);
    animation: turn-back var(--duration-sphere-2) linear infinite;
  }
  @keyframes turn {
    to {
      transform: rotate(360deg);
    }
  }
  @keyframes turn-back {
    from {
      transform: rotate(360deg) scale(1.4, 0.8);
    }
    to {
      transform: rotate(0deg) scale(1.4, 0.8);
    }
  }
  /* The shell's thickness: dark at the edge, clear toward the middle. */
  .depth {
    position: absolute;
    inset: 0;
    border-radius: var(--radius-full);
    background: radial-gradient(circle, transparent 30%, var(--color-sphere-deep) 100%);
    opacity: var(--opacity-strong);
  }
  .glow {
    position: absolute;
    inset: 0;
    width: var(--size-sphere-glow);
    height: var(--size-sphere-glow);
    margin: auto;
    border-radius: var(--radius-full);
    filter: blur(3px);
    opacity: var(--opacity-strong);
    transition: opacity var(--duration-normal);
    animation-timing-function: ease-in-out;
    animation-iteration-count: infinite;
    animation-direction: alternate;
  }
  .lit .glow {
    opacity: 1;
  }
  .one {
    background: var(--color-sphere-glow-1);
    animation-name: drift-one;
    animation-duration: var(--duration-sphere-1);
  }
  .two {
    background: var(--color-sphere-glow-2);
    animation-name: drift-two;
    animation-duration: var(--duration-sphere-2);
  }
  .three {
    background: var(--color-sphere-glow-3);
    animation-name: drift-three;
    animation-duration: var(--duration-sphere-3);
  }
  /* Each light has its own path and pace, so they cross and part and never settle into a loop
     you can see. The offsets are shares of the light's own size, which keeps them inside. */
  @keyframes drift-one {
    0% {
      transform: translate(-45%, -35%) scale(1);
    }
    50% {
      transform: translate(35%, -10%) scale(0.8);
    }
    100% {
      transform: translate(10%, 45%) scale(1.1);
    }
  }
  @keyframes drift-two {
    0% {
      transform: translate(45%, 30%) scale(0.9);
    }
    50% {
      transform: translate(-30%, 40%) scale(1.1);
    }
    100% {
      transform: translate(-40%, -20%) scale(0.85);
    }
  }
  @keyframes drift-three {
    0% {
      transform: translate(0%, -50%) scale(0.8);
    }
    50% {
      transform: translate(-35%, 5%) scale(1);
    }
    100% {
      transform: translate(40%, 10%) scale(1.15);
    }
  }
  /* The glint of a window on the curve, top left, and a faint bounce of light underneath. */
  .shine,
  .bounce {
    position: absolute;
    inset: 0;
    opacity: var(--opacity-soft);
  }
  .shine {
    background: radial-gradient(ellipse 38% 26% at 34% 24%, var(--color-sphere-shine), transparent);
  }
  .bounce {
    background: radial-gradient(ellipse 50% 22% at 50% 96%, var(--color-sphere-shine), transparent);
    opacity: var(--opacity-faint);
  }
  @media (prefers-reduced-motion: reduce) {
    .glow,
    .core,
    .wisp {
      animation: none;
    }
  }
</style>
