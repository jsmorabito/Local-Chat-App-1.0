<script lang="ts">
  let { size = 44 }: { size?: number } = $props();
</script>

<!-- A wireframe cube balanced on a corner, turning on its vertical axis. CSS 3D only. -->
<div class="scene" style:--size="{size}px" aria-hidden="true">
  <div class="spin">
    <div class="cube">
      <span class="face front"></span>
      <span class="face back"></span>
      <span class="face right"></span>
      <span class="face left"></span>
      <span class="face top"></span>
      <span class="face bottom"></span>
    </div>
  </div>
</div>

<style>
  .scene {
    width: var(--size);
    height: var(--size);
    perspective: calc(var(--size) * 5);
  }
  .spin,
  .cube {
    position: relative;
    width: 100%;
    height: 100%;
    transform-style: preserve-3d;
  }
  .spin {
    animation: spin var(--duration-spin) linear infinite;
  }
  /* Tip the cube so one corner points straight up (the body diagonal becomes vertical). */
  .cube {
    transform: rotateX(54.7356deg) rotateY(45deg);
  }
  .face {
    position: absolute;
    inset: 0;
    box-sizing: border-box;
    border: var(--border-width-medium) solid var(--color-accent);
  }
  .front {
    transform: translateZ(calc(var(--size) / 2));
  }
  .back {
    transform: rotateY(180deg) translateZ(calc(var(--size) / 2));
  }
  .right {
    transform: rotateY(90deg) translateZ(calc(var(--size) / 2));
  }
  .left {
    transform: rotateY(-90deg) translateZ(calc(var(--size) / 2));
  }
  .top {
    transform: rotateX(90deg) translateZ(calc(var(--size) / 2));
  }
  .bottom {
    transform: rotateX(-90deg) translateZ(calc(var(--size) / 2));
  }
  @keyframes spin {
    to {
      transform: rotateY(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spin {
      animation: none;
      transform: rotateY(30deg);
    }
  }
</style>
