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
  const side = deckOf(page, 'a').getByRole('button', { name: 'Add hot cue' });
  while ((await deckOf(page, 'a').locator('[data-pad]').count()) < 5) await side.click();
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
