<script>
  import { ContextMenu } from '$ds';
  import { isTextEntry } from '../lib/native-menu.ts';
  import { buildInspectorMenuItems } from '../menus/context-menus.ts';

  let menu = $state({ open: false, x: 0, y: 0 });

  /** Opens on the inspector itself. Cues, path and values stop the event for their own menus; text fields keep the system one. */
  export function open(e) {
    if (isTextEntry(e.target) || e.target.closest?.('.ff-menu')) return;
    e.preventDefault();
    menu = { open: true, x: e.clientX, y: e.clientY };
  }
</script>

<ContextMenu
  open={menu.open}
  x={menu.x}
  y={menu.y}
  items={buildInspectorMenuItems()}
  onClose={() => (menu = { ...menu, open: false })}
/>
