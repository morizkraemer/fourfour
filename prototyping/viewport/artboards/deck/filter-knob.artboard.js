import { host } from '../../design-system/svelte.js';
import FilterKnobBoard from './FilterKnobBoard.svelte';

export const meta = { title: 'Filter Knob', layer: 'primitive' };

export default function render() {
  return host(FilterKnobBoard);
}
