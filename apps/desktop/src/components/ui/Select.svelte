<script lang="ts">
  // A dropdown, white and shaped like a button (the look is in styles/base.css, under `.ui-input`).
  let {
    value = $bindable(""),
    options,
    id,
    label,
    disabled = false,
    invalid = false,
    onchange,
  }: {
    value?: string;
    options: { value: string; label: string }[];
    id?: string;
    /** Read aloud when no visible label points at it. */
    label?: string;
    disabled?: boolean;
    /** Marks the field as having a problem; describe it in a Notice or hint nearby. */
    invalid?: boolean;
    onchange?: (value: string) => void;
  } = $props();
</script>

<select
  class="ui-input"
  {id}
  aria-label={label}
  aria-invalid={invalid || undefined}
  bind:value
  {disabled}
  onchange={(e) => onchange?.(e.currentTarget.value)}
>
  {#each options as o (o.value)}
    <option value={o.value}>{o.label}</option>
  {/each}
</select>
