<script lang="ts">
  interface Props {
    /** The chat is working on something: the horse gallops. Otherwise it stands. */
    working?: boolean;
  }
  let { working = false }: Props = $props();
</script>

<!-- A round badge with a pixel-art horse (drawn by the LLM plugin): galloping while the chat is
     working, standing when it is idle. -->
<span class="orb" class:working role="img" aria-label={working ? "Working" : "Idle"}>
  {#if working}
    <svg
      class="horse"
      aria-hidden="true"
      viewBox="0 0 30 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      shape-rendering="crispEdges"
    >
      <g id="orb-f1">
        <path
          d="M18 19H17V18H18V19ZM24 7H25V8H22V10H21V11H20V13H19V14H18V16H17V18H16V16H13V15H17V14H16V13H13V12H12V13H10V15H9V13H8V12H10V11H9V10H8V11H6V10H7V9H11V8H13V9H18V8H20V7H21V5H22V6H24V7ZM7 16H6V15H7V16ZM11 16H10V15H11V16ZM8 15H7V13H8V15ZM6 12H5V11H6V12ZM5 11H4V10H5V11Z"
        />
        <animate
          attributeName="display"
          values="inline;none;none;none"
          keyTimes="0;0.25;0.5;0.75"
          calcMode="discrete"
          dur="0.5s"
          repeatCount="indefinite"
        />
      </g>
      <g id="orb-f2" display="none">
        <path
          d="M15 16H16V17H13V16H14V15H15V16ZM24 7H25V8H22V10H21V11H20V15H19V14H18V15H19V16H16V15H17V14H16V13H15V12H13V14H14V15H13V16H12V15H11V14H12V13H11V12H10V11H9V10H8V9H11V8H19V7H20V6H21V5H22V6H24V7ZM11 14H10V13H11V14ZM5 11H6V12H4V10H5V11ZM8 11H6V10H8V11Z"
        />
        <animate
          attributeName="display"
          values="none;inline;none;none"
          keyTimes="0;0.25;0.5;0.75"
          calcMode="discrete"
          dur="0.5s"
          repeatCount="indefinite"
        />
      </g>
      <g id="orb-f3" display="none">
        <path
          d="M25 7H26V8H23V10H22V13H23V15H22V14H21V13H20V14H19V16H16V15H18V13H16V12H15V14H16V15H12V13H13V14H14V13H13V12H11V10H10V11H7V10H9V9H12V8H20V7H21V6H22V5H23V6H25V7ZM22 16H20V15H22V16ZM7 12H5V11H7V12Z"
        />
        <animate
          attributeName="display"
          values="none;none;inline;none"
          keyTimes="0;0.25;0.5;0.75"
          calcMode="discrete"
          dur="0.5s"
          repeatCount="indefinite"
        />
      </g>
      <g id="orb-f4" display="none">
        <path
          d="M16 18H15V17H16V18ZM24 7H25V8H22V9H21V12H23V16H22V13H20V14H19V15H20V16H18V14H17V13H15V12H14V14H16V15H14V16H15V17H13V16H12V13H11V12H10V10H9V11H6V12H4V11H5V10H8V9H11V8H19V7H20V6H21V5H22V6H24V7ZM17 16H16V15H17V16ZM21 15H20V14H21V15Z"
        />
        <animate
          attributeName="display"
          values="none;none;none;inline"
          keyTimes="0;0.25;0.5;0.75"
          calcMode="discrete"
          dur="0.5s"
          repeatCount="indefinite"
        />
      </g>
    </svg>
  {:else}
    <svg
      class="horse"
      viewBox="0 0 30 20"
      xmlns="http://www.w3.org/2000/svg"
      shape-rendering="crispEdges"
      aria-hidden="true"
    >
      <path
        d="M22 5h1v1h-1zM23 6h1v1h-1zM24 6h1v1h-1zM23 5h1v1h-1zM22 6h1v1h-1zM21 4h1v1h-1zM20 5h1v1h-1zM21 6h1v1h-1zM20 7h1v1h-1zM20 6h1v1h-1zM19 6h1v1h-1zM18 6h1v1h-1zM19 7h1v1h-1zM18 7h1v1h-1zM16 8h1v1h-1zM15 8h1v1h-1zM12 7h1v1h-1zM11 7h1v1h-1zM21 7h1v1h-1zM20 10h1v1h-1zM19 11h1v1h-1zM19 12h1v1h-1zM17 14h1v1h-1zM17 13h1v1h-1zM19 14h1v1h-1zM19 15h1v1h-1zM19 16h1v1h-1zM20 17h1v1h-1zM9 11h1v1h-1zM9 10h1v1h-1zM12 17h1v1h-1zM10 8h1v1h-1zM12 8h1v1h-1zM13 8h1v1h-1zM14 8h1v1h-1zM9 8h1v1h-1zM10 12h1v1h-1zM10 13h1v1h-1zM11 13h1v1h-1zM11 14h1v1h-1zM9 14h1v1h-1zM9 12h1v1h-1zM10 17h1v1h-1zM9 16h1v1h-1zM9 15h1v1h-1zM11 8h1v1h-1zM11 15h1v1h-1zM11 16h1v1h-1zM8 10h1v1h-1zM7 11h1v1h-1zM7 12h1v1h-1zM6 13h1v1h-1zM11 12h1v1h-1zM10 11h1v1h-1zM10 9h1v1h-1zM13 9h1v1h-1zM14 9h1v1h-1zM15 9h1v1h-1zM16 9h1v1h-1zM17 9h1v1h-1zM18 9h1v1h-1zM19 8h1v1h-1zM20 8h1v1h-1zM20 9h1v1h-1zM19 9h1v1h-1zM19 10h1v1h-1zM18 10h1v1h-1zM10 10h1v1h-1zM11 9h1v1h-1zM12 9h1v1h-1zM11 11h1v1h-1zM11 10h1v1h-1zM12 10h1v1h-1zM13 10h1v1h-1zM13 11h1v1h-1zM14 11h1v1h-1zM15 11h1v1h-1zM16 11h1v1h-1zM17 11h1v1h-1zM17 12h1v1h-1zM18 12h1v1h-1zM18 11h1v1h-1zM17 10h1v1h-1zM16 10h1v1h-1zM15 10h1v1h-1zM14 10h1v1h-1zM17 8h1v1h-1zM17 7h1v1h-1zM18 8h1v1h-1zM9 9h1v1h-1zM8 9h1v1h-1zM19 13h1v1h-1zM16 12h1v1h-1zM21 5h1v1h-1zM17 15h1v1h-1zM17 16h1v1h-1zM18 17h1v1h-1z"
      />
    </svg>
  {/if}
</span>

<style>
  .orb {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--size-orb);
    height: var(--size-orb);
    /* Frosted glass, so text scrolling underneath is blurred out. */
    background: var(--color-orb-glass);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
    border-radius: var(--radius-full);
  }
  .orb.working {
    animation: ring var(--duration-pulse) ease-out infinite;
  }
  .horse {
    width: var(--size-orb-icon);
    height: auto;
    image-rendering: pixelated;
  }
  .horse :global(path) {
    fill: var(--color-accent);
  }
  @keyframes ring {
    from {
      box-shadow: 0 0 0 0 var(--color-accent-subtle);
    }
    to {
      box-shadow: 0 0 0 var(--space-2) transparent;
    }
  }
  /* No motion: one still frame, no pulsing ring. */
  @media (prefers-reduced-motion: reduce) {
    .orb.working {
      animation: none;
    }
    .horse :global(g:not(:first-child)),
    .horse :global(animate) {
      display: none;
    }
  }
</style>
