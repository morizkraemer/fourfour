import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const singleDeckMocks = fileURLToPath(new URL('./src/services/playback-single-deck-mocks.env.ts', import.meta.url));

/** The deck stores reach the playback service through `playback-single-deck-mocks.env.ts`, see there. */
const playbackForDeckStores = {
  name: 'playback-for-deck-stores',
  enforce: 'pre' as const,
  resolveId(source: string, importer: string | undefined) {
    const fromDeckStore = /\/stores\/(deck|mixer|tempo|transport)\.svelte\.ts$/.test(importer ?? '');
    return fromDeckStore && source === '../services/playback.svelte.ts' ? singleDeckMocks : undefined;
  },
};

export default defineConfig({
  plugins: [playbackForDeckStores, svelte()],
  define: { __FF_BUILD__: JSON.stringify({ number: 'test', commit: '' }) },
  test: {
    environment: './src/stores/client-runtime.env.ts',
    include: ['src/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
