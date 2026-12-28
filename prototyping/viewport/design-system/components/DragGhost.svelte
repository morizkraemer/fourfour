<script>
  import './drag-ghost.css';

  let { label = '', cover = '', count = 1, x = 0, y = 0, visible = false } = $props();
</script>

{#if visible}
  <div
    class="ff-drag-ghost ff-drag-ghost--floating"
    style="transform: translate({x + 12}px, {y + 12}px);"
  >
    {#if count > 1}
      <span class="ff-drag-ghost__badge">{count}</span>
      <span class="ff-drag-ghost__label">{count} tracks</span>
    {:else}
      {#if cover}<img class="ff-drag-ghost__cover" src={cover} alt="" />{/if}
      <span class="ff-drag-ghost__label">{label || '1 track'}</span>
    {/if}
  </div>
{/if}

<style>
  .ff-drag-ghost--floating {
    position: fixed;
    left: 0;
    top: 0;
    will-change: transform;
    z-index: 10001;
    pointer-events: none;
  }
</style>
