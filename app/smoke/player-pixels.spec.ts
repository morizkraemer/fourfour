import { expect, loadByDoubleClick, rowByTitle, test } from './app.ts';

/**
 * Shots of the small player, the big player's waveform and a track row, always in the same state, for a pixel comparison of two builds:
 * run it on each with its own FF_PIXELS_DIR, then `perf/pixdiff.mjs <dirA> <dirB>` must report 0 differing pixels.
 */
const DIR = process.env.FF_PIXELS_DIR;

test.skip(!DIR, 'set FF_PIXELS_DIR to write the shots');

test('small player, big waveform and track rows, paused at a fixed position', async ({ smoke }) => {
  const { page } = smoke;
  await rowByTitle(page, 'Smoke Track 05').screenshot({ path: `${DIR}/row-rest.png` });

  await loadByDoubleClick(page, 'Smoke Track 03');
  await page.keyboard.press('Space');
  await expect(page.locator('.ff-player-compact__play-btn')).toHaveAttribute('aria-label', 'Play');
  const wave = (await page.locator('.ff-player-compact .waveform-display__zoom').boundingBox())!;
  await page.mouse.click(wave.x + Math.round(wave.width * 0.4), wave.y + wave.height / 2);
  if ((await page.locator('.ff-player-compact__play-btn').getAttribute('aria-label')) === 'Pause') {
    await page.keyboard.press('Space');
    await expect(page.locator('.ff-player-compact__play-btn')).toHaveAttribute('aria-label', 'Play');
  }
  await page.mouse.move(5, 5);
  await page.waitForTimeout(500);
  await page.locator('.ff-player-compact').screenshot({ path: `${DIR}/player-compact.png` });
  await rowByTitle(page, 'Smoke Track 03').screenshot({ path: `${DIR}/row-selected.png` });

  await page.locator('.ff-player-compact__expand-btn').click();
  await expect(page.locator('[data-drop-deck="a"] [data-wave="zoom"] .waveform-display__zoom')).toBeVisible();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(1500);
  await page.locator('[data-drop-deck="a"] [data-wave-slider]').screenshot({ path: `${DIR}/player-expanded-wave.png` });
});
