<script lang="ts">
  // An on/off switch that applies as soon as you flip it. Always give it a `label` (read aloud) or
  // put it in a SettingRow, which labels it.
  let {
    checked = $bindable(false),
    disabled = false,
    label,
    id,
    onchange,
  }: {
    checked?: boolean;
    disabled?: boolean;
    label?: string;
    id?: string;
    onchange?: (checked: boolean) => void;
  } = $props();
</script>

<input
  {id}
  type="checkbox"
  class="switch"
  role="switch"
  aria-label={label}
  bind:checked
  {disabled}
  onchange={(e) => onchange?.(e.currentTarget.checked)}
/>
