<script lang="ts">
  interface Props {
    /** What the model is doing; "Thinking" by default. */
    label?: string;
  }
  let { label = "Thinking" }: Props = $props();
</script>

<!-- A pixel-art horse galloping while the model works (four frames, drawn by the LLM plugin). -->
<div class="thinking" role="status" aria-label={label}>
  <span class="text"
    >{label}<span class="dots" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span></span
  >
  <svg
    class="horse"
    width="45"
    height="30"
    viewBox="0 0 30 20"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    shape-rendering="crispEdges"
  >
    <g id="f1">
      <path
        d="M18 19H17V18H18V19ZM24 7H25V8H22V10H21V11H20V13H19V14H18V16H17V18H16V16H13V15H17V14H16V13H13V12H12V13H10V15H9V13H8V12H10V11H9V10H8V11H6V10H7V9H11V8H13V9H18V8H20V7H21V5H22V6H24V7ZM7 16H6V15H7V16ZM11 16H10V15H11V16ZM8 15H7V13H8V15ZM6 12H5V11H6V12ZM5 11H4V10H5V11Z"
        fill="var(--interactive-accent)"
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
    <g id="f2" display="none">
      <path
        d="M15 16H16V17H13V16H14V15H15V16ZM24 7H25V8H22V10H21V11H20V15H19V14H18V15H19V16H16V15H17V14H16V13H15V12H13V14H14V15H13V16H12V15H11V14H12V13H11V12H10V11H9V10H8V9H11V8H19V7H20V6H21V5H22V6H24V7ZM11 14H10V13H11V14ZM5 11H6V12H4V10H5V11ZM8 11H6V10H8V11Z"
        fill="var(--interactive-accent)"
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
    <g id="f3" display="none">
      <path
        d="M25 7H26V8H23V10H22V13H23V15H22V14H21V13H20V14H19V16H16V15H18V13H16V12H15V14H16V15H12V13H13V14H14V13H13V12H11V10H10V11H7V10H9V9H12V8H20V7H21V6H22V5H23V6H25V7ZM22 16H20V15H22V16ZM7 12H5V11H7V12Z"
        fill="var(--interactive-accent)"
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
    <g id="f4" display="none">
      <path
        d="M16 18H15V17H16V18ZM24 7H25V8H22V9H21V12H23V16H22V13H20V14H19V15H20V16H18V14H17V13H15V12H14V14H16V15H14V16H15V17H13V16H12V13H11V12H10V10H9V11H6V12H4V11H5V10H8V9H11V8H19V7H20V6H21V5H22V6H24V7ZM17 16H16V15H17V16ZM21 15H20V14H21V15Z"
        fill="var(--interactive-accent)"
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
</div>

<style>
  .thinking {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-0);
    color: var(--color-text-muted);
  }
  .text {
    font-size: var(--font-size-sm);
    font-style: italic;
  }
  .dots i {
    font-style: normal;
    animation: blink var(--duration-pulse) ease-in-out infinite;
  }
  .dots i:nth-child(2) {
    animation-delay: var(--duration-fast);
  }
  .dots i:nth-child(3) {
    animation-delay: var(--duration-normal);
  }
  .horse {
    width: var(--size-horse-width);
    height: auto;
    image-rendering: pixelated;
  }
  .horse :global(path) {
    fill: var(--color-accent);
  }
  @keyframes blink {
    0%,
    100% {
      opacity: 0.25;
    }
    50% {
      opacity: 1;
    }
  }
  /* No motion: show one still frame and a steady label. */
  @media (prefers-reduced-motion: reduce) {
    .dots i {
      animation: none;
    }
    .horse :global(g:not(:first-child)) {
      display: none;
    }
    .horse :global(animate) {
      display: none;
    }
  }
</style>
