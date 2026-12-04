<script>
  import { Icon } from '$ds';
  import { currentWebviewWindow } from '../services/webview-window.ts';
  import { getIsTauri } from '../services/tauri.svelte.ts';

  async function run(action) {
    if (!getIsTauri()) return;
    const win = await currentWebviewWindow();
    await win[action]();
  }
</script>

<div class="ff-winctl" role="group" aria-label="Window" data-window-controls>
  <button type="button" class="ff-winctl__btn" title="Minimize" aria-label="Minimize" onclick={() => run('minimize')}>
    <Icon name="minus" size={14} />
  </button>
  <button type="button" class="ff-winctl__btn" title="Maximize" aria-label="Maximize" onclick={() => run('toggleMaximize')}>
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="5" y="5" width="14" height="14" rx="2" />
    </svg>
  </button>
  <button type="button" class="ff-winctl__btn ff-winctl__btn--close" title="Close" aria-label="Close" onclick={() => run('close')}>
    <Icon name="x" size={14} />
  </button>
</div>

<style>
  .ff-winctl {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--ff-space-2);
  }
  .ff-winctl__btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--ff-titlebar-control-height);
    height: var(--ff-titlebar-control-height);
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--ff-radius-md);
    background: none;
    color: var(--ff-text-mid);
    cursor: pointer;
    transition:
      color var(--ff-motion-fast) var(--ff-easing),
      background-color var(--ff-motion-fast) var(--ff-easing);
  }
  .ff-winctl__btn:hover {
    background: var(--ff-hover);
    color: var(--ff-text);
  }
  .ff-winctl__btn--close:hover {
    background: var(--ff-danger-bg);
    color: var(--ff-danger);
  }
  .ff-winctl__btn:focus-visible {
    outline: none;
    border-color: var(--ff-border-hi);
  }
</style>
