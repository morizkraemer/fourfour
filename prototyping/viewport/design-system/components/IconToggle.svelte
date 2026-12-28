<script>
  /*
    An on/off icon button for a title line (32 x 19), the hotswap button of a deck. Armed is white.
    `icon` is a glyph of icon-glyphs.js, `title` is the tooltip and the name for screen readers.
    `state` is a still picture of a pointer state, for artboards.
  */
  import './icon-toggle.css';
  import Icon from './Icon.svelte';

  /** @type {{ icon: string, on?: boolean, disabled?: boolean, title?: string, onToggle?: () => void, state?: 'rest' | 'hover' }} */
  let { icon, on = false, disabled = false, title = '', onToggle = undefined, state: still = 'rest' } = $props();
</script>

<button
  type="button"
  class="ff-icontoggle"
  class:ff-icontoggle--hover={still === 'hover'}
  aria-pressed={on}
  aria-label={title || undefined}
  {disabled}
  title={title || undefined}
  onclick={() => onToggle?.()}><Icon name={icon} size={12} /></button>
