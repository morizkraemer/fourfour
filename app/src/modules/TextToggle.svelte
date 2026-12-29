<!--
  TextToggle.svelte - A small on/off switch that is only its word: MT and Q, in the small strip and the big player.
  Grey while off, in its colour while on: Q blue, MT red (`tone`).
-->
<script lang="ts">
  let {
    label,
    on = false,
    disabled = false,
    tone = 'blue',
    title = '',
    onToggle,
  }: { label: string; on?: boolean; disabled?: boolean; tone?: 'blue' | 'red'; title?: string; onToggle: () => void } = $props();
</script>

<button type="button" class="ff-ttoggle ff-ttoggle--{tone}" aria-pressed={on} {disabled} title={title || undefined} onclick={onToggle}>{label}</button>

<style>
  .ff-ttoggle {
    flex: none;
    padding: 3px 4px;
    border: none;
    border-radius: var(--ff-radius-xs);
    background: none;
    color: var(--ff-text-mid);
    font-family: var(--ff-font-mono);
    font-size: 10.5px;
    font-weight: 600;
    letter-spacing: 0.04em;
    line-height: normal;
    cursor: pointer;
    transition: color var(--ff-motion-fast) var(--ff-easing), background-color var(--ff-motion-fast) var(--ff-easing);
  }
  .ff-ttoggle:hover:not(:disabled) {
    background: var(--ff-hover);
  }
  .ff-ttoggle:active:not(:disabled) {
    background: var(--ff-select);
  }
  .ff-ttoggle:focus-visible {
    outline: 1px solid var(--ff-border-hi);
  }
  .ff-ttoggle--blue[aria-pressed='true'] {
    color: var(--ff-toggle-on, #3b82f6);
  }
  /* The red of a lit Master Tempo button on a player. */
  .ff-ttoggle--red[aria-pressed='true'] {
    color: var(--ff-danger);
  }
  .ff-ttoggle:disabled {
    cursor: default;
  }
</style>
