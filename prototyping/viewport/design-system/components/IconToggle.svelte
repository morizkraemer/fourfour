<script>
  /*
    An on/off icon button in line with cue and play (28 px), the hotswap button of a deck. Armed is white. A rounded
    square, so it is not taken for a third transport button. `icon` is a glyph of icon-glyphs.js, `title` is the
    tooltip and the name for screen readers.
    `state` is a still picture of a pointer state, for artboards.
  */
  import './icon-toggle.css';
  import Icon from './Icon.svelte';

  /** @type {{ icon: string, on?: boolean, disabled?: boolean, title?: string, size?: number, onToggle?: () => void, state?: 'rest' | 'hover' }} */
  let { icon, on = false, disabled = false, title = '', size = 28, onToggle = undefined, state: still = 'rest' } = $props();
</script>

<button
  type="button"
  class="ff-icontoggle"
  class:ff-icontoggle--hover={still === 'hover'}
  aria-pressed={on}
  aria-label={title || undefined}
  {disabled}
  title={title || undefined}
  style:width="{size}px"
  style:height="{size}px"
  onclick={() => onToggle?.()}><Icon name={icon} size={Math.round(size / 2)} /></button>
