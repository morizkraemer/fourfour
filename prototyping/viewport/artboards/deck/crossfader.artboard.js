import { host } from '../../design-system/svelte.js';
import CrossfaderBoard from './CrossfaderBoard.svelte';

export const meta = { title: 'Crossfader', layer: 'primitive' };

export default function render() {
  return host(CrossfaderBoard);
}
