<script lang="ts">
  // The changelog (CHANGELOG.md at the repository root, built into the app), shown from the help
  // menu. Its own "# Changelog" heading is dropped: the dialog's title says it.
  import changelog from "../../../../CHANGELOG.md?raw";
  import Markdown from "./Markdown.svelte";
  import Modal from "./Modal.svelte";

  let { onClose }: { onClose: () => void } = $props();
  const text = changelog.replace(/^# .*\n+/, "");
</script>

<Modal title="Changelog" {onClose} wide>
  <div class="changelog">
    <Markdown {text} />
  </div>
</Modal>

<style>
  .changelog {
    font-size: var(--font-size-sm);
  }
</style>
