<script>
  /* The states of one control: drawn large, at its real size, and named; `children` is a live copy to try. */
  let { states, zoom, cell = 150, big = 'auto', control, children = undefined } = $props();
</script>

<div class="stb">
  <div class="stb__row">
    {#each states as s (s.name)}
      <div class="stb__cell" style:width="{cell}px">
        <div class="stb__big" style:height={big}><div style:zoom={zoom}>{@render control(s)}</div></div>
        <div class="stb__real">{@render control(s)}</div>
        <span class="stb__name">{s.name}</span>
      </div>
    {/each}
  </div>
  {#if children}
    <div class="stb__live"><span class="stb__cap">LIVE</span>{@render children()}</div>
  {/if}
</div>

<style>
  .stb { display: flex; flex-direction: column; gap: var(--ff-space-8); width: fit-content; padding: var(--ff-space-8); background: var(--ff-bg); color: var(--ff-text); font-family: var(--ff-font); }
  .stb__row { display: flex; align-items: flex-end; gap: var(--ff-space-7); }
  .stb__cell { display: flex; flex-direction: column; align-items: center; gap: var(--ff-space-5); }
  .stb__big { display: flex; align-items: flex-end; justify-content: center; }
  .stb__real { display: flex; align-items: flex-end; justify-content: center; padding-top: var(--ff-space-8); }
  .stb__name { font-size: var(--ff-type-body); font-weight: 500; }
  .stb__live { display: flex; align-items: center; gap: var(--ff-space-8); padding-top: var(--ff-space-8); border-top: 1px solid var(--ff-border); }
  .stb__cap { font-family: var(--ff-font-mono); font-size: var(--ff-type-label); font-weight: 500; letter-spacing: 0.06em; color: var(--ff-faint); }
</style>
