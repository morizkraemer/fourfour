import type { Page } from '@playwright/test';
import { deckOf, expect, loadByDoubleClick, rowByTitle, test } from './app.ts';
import type { SmokeWindow } from './tauri-mock.ts';

/** The two-deck player in every state of the approved mockup, for a look side by side. FF_SOAK_ARTWORK=1 gives the tracks covers. */
const DIR = process.env.SHOTS_DIR;

test.skip(!DIR, 'set SHOTS_DIR=<dir> to write the pictures');
test.use({ deviceScaleFactor: 2, viewport: { width: 1440, height: 900 } });

const A = 'Smoke Track 03';
const B = 'Smoke Track 05';

async function shot(page: Page, name: string, at?: { width: number; height: number }) {
  if (at) await page.setViewportSize(at);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${DIR}/${name}.png` });
  if (at) await page.setViewportSize({ width: 1440, height: 900 });
}

async function dropOnB(page: Page, release: boolean) {
  const row = (await rowByTitle(page, B).locator('.ff-trow__cell--title').boundingBox())!;
  const lane = (await deckOf(page, 'b').boundingBox())!;
  await page.mouse.move(row.x + 20, row.y + row.height / 2);
  await page.mouse.down();
  await page.mouse.move(row.x + 40, row.y + row.height / 2 + 14, { steps: 4 });
  await page.mouse.move(lane.x + lane.width * 0.45, lane.y + 8, { steps: 10 });
  if (release) await page.mouse.up();
}

test('every state of the mockup', async ({ smoke: { page } }) => {
  const small = { width: 1280, height: 800 };
  if (process.env.FF_SOAK_ARTWORK) await page.evaluate(() => ((window as unknown as SmokeWindow).__smokeArtwork = true));
  await loadByDoubleClick(page, A);
  const wave = (await page.locator('.ff-player-compact .waveform-display__zoom').boundingBox())!;
  await page.mouse.click(wave.x + wave.width * 0.42, wave.y + wave.height / 2);
  await rowByTitle(page, B).locator('.ff-trow__cell--title').click();
  await shot(page, '1-small');

  await page.keyboard.press('Tab');
  await expect(page.locator('.ff-tp')).toBeVisible();
  // The first hot cue has no "+" yet: its key sets it.
  for (let set = 1; set <= 5; set++) {
    await page.keyboard.press('n');
    await expect(deckOf(page, 'a').locator('[data-pad]')).toHaveCount(set);
  }
  await shot(page, '2-b-empty');
  await shot(page, '2-b-empty-1280', small);

  await dropOnB(page, false);
  await shot(page, '5-dragging');
  await page.mouse.up();
  await expect(deckOf(page, 'b').locator('.ff-dtitle__name')).toHaveText(B);

  await page.keyboard.press('l');
  await page.keyboard.press('h');
  const knob = (await page.getByRole('slider', { name: 'Filter deck B' }).boundingBox())!;
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
  await page.mouse.down();
  await page.mouse.move(knob.x + knob.width / 2, knob.y - 20, { steps: 5 });
  await page.mouse.up();
  await page.mouse.move(700, 300);
  await shot(page, '3-two-decks');
  await shot(page, '3-two-decks-1280', small);

  await deckOf(page, 'b').getByRole('button', { name: 'Grid', exact: true }).click();
  await page.getByRole('textbox', { name: /track bpm/i }).click();
  await shot(page, '4-editing-grid');
  await page.keyboard.press('Escape');
  await deckOf(page, 'b').getByRole('button', { name: 'Done', exact: true }).click();

  await page.getByRole('button', { name: 'Small player' }).click();
  await shot(page, '1b-small-deck-b-loaded');
});

const storeCues = (page: Page, trackId: number, count: number) =>
  page.evaluate(
    ([trackId, count]) =>
      (window as any).__TAURI_INTERNALS__.invoke('set_cues', {
        trackId,
        cues: Array.from({ length: count }, (_, i) => ({ hot_cue_number: i + 1, time_ms: 1000 + i * 21_000, name: i === 1 ? 'Drop' : '' })),
      }),
    [trackId, count],
  );

/** The player alone, at the pixel ratio of the run, and once more at twice the size for a close look. */
async function player(page: Page, name: string) {
  await page.waitForTimeout(500);
  await page.locator('.ff-tp').screenshot({ path: `${DIR}/${name}.png` });
}

for (const scale of [1, 2]) {
  test.describe(`${scale}x`, () => {
    test.use({ deviceScaleFactor: scale, viewport: { width: 1440, height: 900 } });

    for (const [onA, onB] of [[0, 0], [3, 0], [4, 0], [4, 3], [4, 4], [4, 5], [5, 3], [8, 8]] as const) {
      test(`hot cues ${onA} and ${onB}`, async ({ smoke: { page } }) => {
        await storeCues(page, 3, onA);
        await storeCues(page, 5, onB);
        await loadByDoubleClick(page, A);
        await page.keyboard.press('Tab');
        await player(page, `${scale}x-cues-${onA}-b-empty`);
        await deckOf(page, 'b').getByRole('button', { name: /^Hotswap/ }).click();
        await rowByTitle(page, B).dblclick();
        await expect(deckOf(page, 'b').locator('.ff-dtitle__name')).toHaveText(B);
        await deckOf(page, 'b').getByRole('button', { name: /^Hotswap/ }).click();
        await page.keyboard.press('Shift+Space');
        await expect(deckOf(page, 'b').getByRole('button', { name: 'Play deck B' })).toBeVisible();
        await page.mouse.move(700, 300);
        await player(page, `${scale}x-cues-${onA}-${onB}-a-playing-b-paused`);
      });
    }

    test('the time over a cue flag and a bar number, the menu of the wave', async ({ smoke: { page } }) => {
      await storeCues(page, 3, 3);
      await storeCues(page, 5, 0);
      await loadByDoubleClick(page, A);
      await page.keyboard.press('Tab');
      await deckOf(page, 'b').getByRole('button', { name: /^Hotswap/ }).click();
      await rowByTitle(page, B).dblclick();
      await expect(deckOf(page, 'b').locator('.ff-dtitle__name')).toHaveText(B);
      await deckOf(page, 'b').getByRole('button', { name: /^Hotswap/ }).click();
      await page.keyboard.press('Space');
      await page.keyboard.press('Shift+Space');
      await expect(deckOf(page, 'a').getByRole('button', { name: 'Play deck A' })).toBeVisible();
      const overview = (await deckOf(page, 'a').locator('[data-wave="overview"]').boundingBox())!;
      await page.mouse.click(overview.x + overview.width * 0.4, overview.y + overview.height / 2);
      for (let step = 0; step < 2; step++) await deckOf(page, 'a').getByRole('button', { name: 'Zoom out' }).click();
      const lane = (await deckOf(page, 'a').locator('[data-wave="zoom"]').boundingBox())!;
      await page.mouse.click(lane.x + lane.width - 70, lane.y + lane.height / 2, { button: 'right' });
      await page.locator('.ff-menu__item').first().click();
      await page.mouse.move(700, 300);
      await player(page, `${scale}x-time-over-flag`);
      await page.mouse.click(lane.x + lane.width * 0.6, lane.y + 20, { button: 'right' });
      await expect(page.locator('.ff-menu')).toBeVisible();
      await player(page, `${scale}x-wave-menu`);
    });

    test('grid tools, zoom buttons, key picker, narrow window', async ({ smoke: { page } }) => {
      await storeCues(page, 3, 3);
      await storeCues(page, 5, 5);
      await loadByDoubleClick(page, A);
      await page.keyboard.press('Tab');
      await deckOf(page, 'b').getByRole('button', { name: /^Hotswap/ }).click();
      await rowByTitle(page, B).dblclick();
      await expect(deckOf(page, 'b').locator('.ff-dtitle__name')).toHaveText(B);
      await deckOf(page, 'b').getByRole('button', { name: /^Hotswap/ }).click();

      await deckOf(page, 'a').getByRole('button', { name: 'Grid', exact: true }).click();
      await player(page, `${scale}x-grid-open`);
      await page.setViewportSize({ width: 1100, height: 760 });
      await player(page, `${scale}x-grid-open-1100`);
      await deckOf(page, 'a').getByRole('button', { name: 'Done', exact: true }).click();
      await player(page, `${scale}x-narrow-1100`);
      await page.setViewportSize({ width: 1440, height: 900 });

      await deckOf(page, 'a').getByRole('button', { name: 'Zoom in' }).hover();
      await player(page, `${scale}x-zoom-hover`);
      for (let i = 0; i < 3; i++) await deckOf(page, 'a').getByRole('button', { name: 'Zoom out' }).click();
      await page.mouse.move(700, 300);
      await player(page, `${scale}x-zoom-a-out`);

      await deckOf(page, 'b').getByRole('button', { name: 'MT', exact: true }).click();
      await deckOf(page, 'b').getByRole('button', { name: 'Q', exact: true }).click();
      await deckOf(page, 'b').getByRole('button', { name: /^Hotswap/ }).click();
      await deckOf(page, 'a').getByRole('button', { name: 'Add memory cue' }).click();
      await page.mouse.move(700, 300);
      await player(page, `${scale}x-toggles-mt-q-off-on-b-hotswap-on`);
      await deckOf(page, 'b').getByRole('button', { name: /^Hotswap/ }).click();
      await page.getByRole('button', { name: 'Small player' }).click();
      await page.locator('.ff-player-compact__deck').hover();
      await page.waitForTimeout(300);
      await page.locator('.ff-player-module').screenshot({ path: `${DIR}/${scale}x-small-strip-letter-hover.png` });
      await page.keyboard.press('Tab');
      await deckOf(page, 'a').getByRole('spinbutton', { name: 'BPM', exact: true }).hover();
      await player(page, `${scale}x-bpm-hover`);
      await deckOf(page, 'a').getByRole('spinbutton', { name: 'Key', exact: true }).click();
      await expect(page.getByRole('dialog', { name: 'Played key' })).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${DIR}/${scale}x-key-picker.png`, clip: { x: 1000, y: 520, width: 440, height: 380 } });
    });
  });
}
