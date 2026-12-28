/*
 * Svelte design-system barrel — the production entry that lifts into the Tauri
 * app unchanged. Importing it loads tokens + base globally, then re-exports every
 * ported Svelte component plus framework-agnostic helpers.
 *
 * Grows one line per primitive as the port proceeds (see docs/todo.md phase 3).
 * The vanilla `index.js` barrel still exists for the legacy factory artboards;
 * this file is the forward-looking one.
 */
import './tokens.css';
import './base.css';
import './components/dialog.css';
import './components/dialog-native.css';

// Helpers
export { host } from './utils/mount.js';
export { keyColor } from './utils/key-color.js';
export { columnVars } from './utils/column-layout.js';
export { bpmScrub, keyScrub } from './utils/scrub.js';
export { filterCutoffHz, filterLabel } from './utils/filter.js';
export { ICON_NAMES } from './components/icon-glyphs.js';

// Primitives (Svelte) — tier 0 (leaves: tokens/dom only)
export { default as Icon } from './components/Icon.svelte';
export { default as Kbd } from './components/Kbd.svelte';
export { default as Button } from './components/Button.svelte';
export { default as SegmentedControl } from './components/SegmentedControl.svelte';
export { default as Dropdown } from './components/Dropdown.svelte';
export { default as TagBadge } from './components/TagBadge.svelte';
export { default as StatusDot } from './components/StatusDot.svelte';
export { default as ColorSwatch } from './components/ColorSwatch.svelte';
export { default as Spinner } from './components/Spinner.svelte';
export { default as ProgressBar } from './components/ProgressBar.svelte';
export { default as Nudge } from './components/Nudge.svelte';
export { default as ScrubValue } from './components/ScrubValue.svelte';
export { default as GhostField } from './components/GhostField.svelte';
export { default as FilterKnob } from './components/FilterKnob.svelte';
export { default as Crossfader } from './components/Crossfader.svelte';
export { default as ToggleBox } from './components/ToggleBox.svelte';
export { default as LockMark } from './components/LockMark.svelte';
export { default as SidebarSection } from './components/SidebarSection.svelte';
export { default as ResizeHandle } from './components/ResizeHandle.svelte';
export { default as Waveform } from './components/Waveform.svelte';
export { default as WaveformView } from './components/WaveformView.svelte';
export { default as WaveformDisplay } from './waveform-display.js';

// Primitives (Svelte) — tier 1 (compose tier 0)
export { default as IconToggle } from './components/IconToggle.svelte';
export { default as ColumnHeader } from './components/ColumnHeader.svelte';
export { default as StatusBar } from './components/StatusBar.svelte';
export { default as LevelMeter } from './components/LevelMeter.svelte';
export { default as DestinationCard } from './components/DestinationCard.svelte';
export { default as SidebarRow } from './components/SidebarRow.svelte';
export { default as TrackRow, TRACK_COLUMNS } from './components/TrackRow.svelte';
export { default as PlayerCompact } from './components/PlayerCompact.svelte';
export { default as DetailPane } from './components/DetailPane.svelte';
export { default as CueEditor } from './components/CueEditor.svelte';
export { default as EmptyState } from './components/EmptyState.svelte';
export { default as Onboarding } from './components/Onboarding.svelte';
export { default as Dialog } from './components/Dialog.svelte';
export { default as SettingsPage } from './components/SettingsPage.svelte';
export { default as SettingsSheet } from './components/SettingsSheet.svelte';
export { default as SettingRow } from './components/SettingRow.svelte';
export { default as Switch } from './components/Switch.svelte';
export { default as ContextMenu } from './components/ContextMenu.svelte';
export { default as DragGhost } from './components/DragGhost.svelte';
export { default as DropLine } from './components/DropLine.svelte';
export { default as FileDropOverlay } from './components/FileDropOverlay.svelte';
export { default as FilterInput } from './components/FilterInput.svelte';
export { default as CommandPalette } from './components/CommandPalette.svelte';
