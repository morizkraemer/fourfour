import { host } from '../../design-system/svelte.js';
import ToggleBoxBoard from './ToggleBoxBoard.svelte';

export const meta = { title: 'Toggle Box', layer: 'primitive' };

export default function render() {
  return host(ToggleBoxBoard);
}
