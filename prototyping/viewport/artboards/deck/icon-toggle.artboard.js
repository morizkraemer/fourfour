import { host } from '../../design-system/svelte.js';
import IconToggleBoard from './IconToggleBoard.svelte';

export const meta = { title: 'Icon Toggle (hotswap)', layer: 'primitive' };

export default function render() {
  return host(IconToggleBoard);
}
