<script>
  /*
    One on/off button of a deck: SYNC, MASTER, MT are all this box (52 x 24), so a column of them has one left and one
    right edge. `small` is the low one for a tool row (18 px, as wide as its text), such as Q.
    `state` is a still picture of a pointer state, for artboards.
  */
  import './toggle-box.css';

  /** @type {{ label: string, on?: boolean, disabled?: boolean, small?: boolean, title?: string, onToggle?: () => void, state?: 'rest' | 'hover' }} */
  let { label, on = false, disabled = false, small = false, title = '', onToggle = undefined, state: still = 'rest' } = $props();
</script>

<button
  type="button"
  class="ff-tbox"
  class:ff-tbox--small={small}
  class:ff-tbox--hover={still === 'hover'}
  aria-pressed={on}
  {disabled}
  title={title || undefined}
  onclick={() => onToggle?.()}>{label}</button>
