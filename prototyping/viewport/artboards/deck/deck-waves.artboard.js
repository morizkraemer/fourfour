import { host } from '../../design-system/svelte.js';
import DeckWavesBoard from './DeckWavesBoard.svelte';

export const meta = { title: 'Deck waves, letter and row mark', layer: 'module' };

export default function render() {
  return host(DeckWavesBoard);
}
