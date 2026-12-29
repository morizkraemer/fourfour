import type { Page } from '@playwright/test';
import { deckOf, expect, loadByDoubleClick, test } from './app.ts';

const TRACK = 'Smoke Track 03';
const BEAT_MS = 60000 / 126;
const HOT_CUE_A_MS = 97000;
const SHOTS = process.env.SHOTS_DIR;

const beatAt = (n: number) => Math.round(n * BEAT_MS);
const exactStep = (ms: number) => {
  let n = Math.floor(ms / BEAT_MS);
  if (beatAt(n) > ms) n--;
  if (beatAt(n + 1) <= ms) n++;
  const step = (beatAt(n + 1) - beatAt(n)) / 4;
  return beatAt(n) + Math.ceil((ms - beatAt(n)) / step - 0.5) * step;
};
const distanceToStep = (ms: number) => Math.abs(ms - exactStep(ms));
const nearestStep = (ms: number) => Math.round(exactStep(ms));

const quantizeButton = (page: Page) => page.locator('.ff-tp, .ff-player-compact').getByRole('button', { name: 'Q', exact: true }).first();
const masterTempoButton = (page: Page) => page.locator('.ff-tp, .ff-player-compact').getByRole('button', { name: 'MT', exact: true }).first();

async function expandWithTrack(page: Page) {
  await loadByDoubleClick(page, TRACK);
  await page.locator('.ff-player-compact__expand-btn').click();
  await expect(page.locator('.ff-tp')).toBeVisible();
}

async function quantizeOff(page: Page) {
  const q = quantizeButton(page);
  await expect(q).toHaveAttribute('aria-pressed', 'true');
  await q.click();
  await expect(q).toHaveAttribute('aria-pressed', 'false');
}

async function parkOnHotCueA(page: Page) {
  await page.locator('[data-drop-deck="a"] [data-pad="A"]').click();
  await expect(page.locator('[data-drop-deck="a"] .ff-dside__play')).toHaveAttribute('aria-label', 'Pause deck A');
  await page.keyboard.press('Space');
  await expect(page.locator('[data-drop-deck="a"] .ff-dside__play')).toHaveAttribute('aria-label', 'Play deck A');
}

async function cueATime(smoke: { invokes(cmd: string): Promise<Record<string, any>[]> }, previousSaves: number) {
  await expect.poll(async () => (await smoke.invokes('set_cues')).length).toBeGreaterThan(previousSaves);
  const saves = await smoke.invokes('set_cues');
  return saves[saves.length - 1].cues.find((c: { hot_cue_number: number }) => c.hot_cue_number === 1).time_ms as number;
}

async function cueAFlag(page: Page) {
  let previous = await readCueAFlag(page);
  for (let attempt = 0; attempt < 20; attempt++) {
    await page.waitForTimeout(100);
    const current = await readCueAFlag(page);
    if (current && previous && current.x === previous.x) {
      previous = current;
      break;
    }
    previous = current;
  }
  expect(previous, 'hot cue A flag on the zoom view').not.toBeNull();
  return { x: previous!.x + 6, y: previous!.y };
}

async function readCueAFlag(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-drop-deck="a"] [data-wave="zoom"] .waveform-display__zoom') as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / rect.width;
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = 12 * Math.ceil(scale);
    const reader = copy.getContext('2d', { willReadFrequently: true })!;
    reader.drawImage(canvas, 0, 0);
    const row = reader.getImageData(0, Math.round(6 * scale), canvas.width, 1).data;
    for (let x = 0; x < canvas.width; x++) {
      if (row[x * 4] === 31 && row[x * 4 + 1] === 211 && row[x * 4 + 2] === 90) return { x: rect.left + x / scale, y: rect.top + 6 };
    }
    return null;
  });
}

async function dragCueA(page: Page, dx: number, alt: boolean) {
  const flag = await cueAFlag(page);
  await page.mouse.move(flag.x, flag.y);
  await page.mouse.down();
  if (alt) await page.keyboard.down('Alt');
  await page.mouse.move(flag.x + dx / 2, flag.y, { steps: 4 });
  await page.mouse.move(flag.x + dx, flag.y, { steps: 4 });
  await page.mouse.up();
  if (alt) await page.keyboard.up('Alt');
}

test('with nothing loaded the player keeps its controls, greyed out, and nothing moves when a track without hot cues loads', async ({ smoke: { page } }) => {
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('set_cues', { trackId: 3, cues: [] }));
  const compact = page.locator('.ff-player-compact');
  await expect(compact.getByRole('button', { name: 'Play', exact: true })).toBeDisabled();
  await expect(compact.locator('.ff-player-compact__cue-btn')).toBeDisabled();
  await expect(compact.getByRole('button', { name: 'MT', exact: true })).toBeDisabled();
  await expect(compact.getByRole('button', { name: 'Q', exact: true })).toBeDisabled();
  await expect(compact.locator('[role="group"][aria-label="BPM"]')).toBeVisible();
  await expect(compact.locator('[role="group"][aria-label="Key"]')).toBeVisible();
  const compactBefore = await compact.boundingBox();
  const tempoBefore = await compact.locator('.ff-ptempo').boundingBox();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/empty-compact.png` });

  await page.locator('.ff-player-compact__expand-btn').click();
  await expect(page.locator('.ff-tp')).toBeVisible();
  const big = deckOf(page, 'a');
  for (const name of ['Cue deck A', 'Play deck A', 'Add hot cue', 'Add memory cue', 'Grid']) await expect(big.getByRole('button', { name, exact: true })).toBeDisabled();
  await expect(big.getByRole('button', { name: 'MT', exact: true })).toBeDisabled();
  await expect(big.getByRole('button', { name: 'Q', exact: true })).toBeDisabled();
  await expect(big.locator('[role="group"][aria-label="BPM"]')).toBeVisible();
  await expect(big.locator('[role="group"][aria-label="Key"]')).toBeVisible();
  const boxes = async () => ({
    player: await page.locator('.ff-player-module').boundingBox(),
    cue: await big.locator('.ff-dside__cue').boundingBox(),
    tools: await big.locator('[data-cue-tools]').boundingBox(),
    memory: await big.getByRole('group', { name: 'Memory cues' }).evaluate((el) => (el as HTMLElement).offsetTop),
    mt: await big.getByRole('button', { name: 'MT', exact: true }).boundingBox(),
    q: await big.getByRole('button', { name: 'Q', exact: true }).boundingBox(),
    bpm: await big.locator('[role="group"][aria-label="BPM"]').boundingBox(),
    key: await big.locator('[role="group"][aria-label="Key"]').boundingBox(),
    time: await big.locator('.ff-dstats__time').boundingBox(),
    wave: await big.locator('[data-wave="zoom"]').boundingBox(),
  });
  const emptyBig = await boxes();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/empty-expanded.png` });

  await page.locator('[data-track-row]').filter({ hasText: TRACK }).first().dblclick();
  await expect(big.locator('.ff-dtitle__name')).toHaveText(TRACK);
  await expect(big.locator('.ff-dside__play')).toBeEnabled();
  expect(await boxes()).toEqual(emptyBig);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/loaded-expanded.png` });

  await page.keyboard.press('Escape');
  await expect(compact).toBeVisible();
  expect(compactBefore).not.toBeNull();
  expect(tempoBefore).not.toBeNull();
});

test('Q is a text toggle next to MT (blue, MT red), stays readable on hover and press, and is remembered after a reload', async ({ smoke: { page } }) => {
  await loadByDoubleClick(page, TRACK);
  const q = quantizeButton(page);
  const mt = masterTempoButton(page);
  const colour = (button: typeof q) => button.evaluate((el) => getComputedStyle(el).color);
  const background = (button: typeof q) => button.evaluate((el) => getComputedStyle(el).backgroundColor);
  const blue = 'rgb(59, 130, 246)';
  /** Master Tempo is red while on. */
  const red = 'rgb(248, 113, 113)';

  await quantizeOff(page);
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
  const offColour = await colour(q);
  expect(offColour).not.toBe(blue);
  await q.hover();
  expect(await colour(q)).toBe(offColour);
  await q.click();
  await expect(q).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(0, 0);
  await expect.poll(() => colour(q)).toBe(blue);

  await q.hover();
  await expect.poll(() => background(q)).not.toBe('rgba(0, 0, 0, 0)');
  expect(await colour(q)).toBe(blue);
  await page.mouse.down();
  expect(await colour(q)).toBe(blue);
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await expect(q).toHaveAttribute('aria-pressed', 'true');
  if (SHOTS) {
    const header = page.locator('.ff-player-compact__right-toggles');
    await page.mouse.move(0, 0);
    await expect.poll(() => colour(q)).toBe(blue);
    await header.screenshot({ path: `${SHOTS}/toggles-q-on-mt-on.png` });
    await q.hover();
    await header.screenshot({ path: `${SHOTS}/toggles-q-on-hover.png` });
    await mt.click();
    await page.mouse.move(0, 0);
    await header.screenshot({ path: `${SHOTS}/toggles-mt-off-q-on.png` });
    await mt.hover();
    await header.screenshot({ path: `${SHOTS}/toggles-mt-off-hover.png` });
    await mt.click();
    await expect.poll(() => colour(mt)).toBe(red);
  }

  await mt.hover();
  expect(await colour(mt)).toBe(red);

  await page.reload();
  await page.locator('[data-track-row]').first().waitFor();
  await loadByDoubleClick(page, TRACK);
  await expect(quantizeButton(page)).toHaveAttribute('aria-pressed', 'true');
  await quantizeButton(page).click();
  await page.reload();
  await page.locator('[data-track-row]').first().waitFor();
  await loadByDoubleClick(page, TRACK);
  await expect(quantizeButton(page)).toHaveAttribute('aria-pressed', 'false');
});

test('a hot cue set at the playhead snaps to the grid only with Q on', async ({ smoke }) => {
  const { page } = smoke;
  await expandWithTrack(page);
  await quantizeOff(page);
  await parkOnHotCueA(page);
  await page.keyboard.press('n');
  await expect.poll(async () => (await smoke.invokes('set_cues')).length).toBeGreaterThan(0);
  const free = (await smoke.invokes('set_cues')).at(-1)!.cues.find((c: { hot_cue_number: number }) => c.hot_cue_number === 2).time_ms as number;
  expect(Math.abs(free - HOT_CUE_A_MS)).toBeLessThan(2000);
  expect(distanceToStep(free)).toBeGreaterThan(1);

  const lastSaveHasCueB = async () => {
    const last = (await smoke.invokes('set_cues')).at(-1);
    return !!last && last.cues.some((c: { hot_cue_number: number }) => c.hot_cue_number === 2);
  };
  await page.locator('[data-drop-deck="a"] [data-pad="B"]').click({ modifiers: ['Alt'] });
  await expect.poll(lastSaveHasCueB).toBe(false);
  await quantizeButton(page).click();
  await page.keyboard.press('n');
  await expect.poll(lastSaveHasCueB).toBe(true);
  const snapped = (await smoke.invokes('set_cues')).at(-1)!.cues.find((c: { hot_cue_number: number }) => c.hot_cue_number === 2).time_ms as number;
  expect(distanceToStep(snapped)).toBeLessThan(1);
  expect(snapped).toBe(nearestStep(free));
});

test('dragging a hot cue on the big waveform moves it, snapped to the grid with Q on; Alt places it freely', async ({ smoke }) => {
  const { page } = smoke;
  await expandWithTrack(page);
  await quantizeOff(page);
  await parkOnHotCueA(page);
  await quantizeButton(page).click();
  await expect(quantizeButton(page)).toHaveAttribute('aria-pressed', 'true');

  const saves = (await smoke.invokes('set_cues')).length;
  const flag = await cueAFlag(page);
  await page.mouse.click(flag.x, flag.y);
  await page.waitForTimeout(700);
  expect((await smoke.invokes('set_cues')).length).toBe(saves);

  await dragCueA(page, 61, false);
  const snapped = await cueATime(smoke, saves);
  expect(distanceToStep(snapped)).toBeLessThan(1);
  expect(snapped).toBeGreaterThan(HOT_CUE_A_MS);

  const afterSnap = (await smoke.invokes('set_cues')).length;
  await dragCueA(page, 29, true);
  const free = await cueATime(smoke, afterSnap);
  expect(Math.abs(free - snapped)).toBeGreaterThan(20);
  expect(distanceToStep(free)).toBeGreaterThan(1);
});

test('without Q a dragged hot cue lands where it is dropped', async ({ smoke }) => {
  const { page } = smoke;
  await expandWithTrack(page);
  await quantizeOff(page);
  await parkOnHotCueA(page);
  const saves = (await smoke.invokes('set_cues')).length;
  await dragCueA(page, 37, false);
  const moved = await cueATime(smoke, saves);
  expect(moved).toBeGreaterThan(HOT_CUE_A_MS + 20);
  expect(distanceToStep(moved)).toBeGreaterThan(1);
});

test('CUE starts from the nearest grid sixteenth with Q on, from the playhead with Q off', async ({ smoke }) => {
  const { page } = smoke;
  await expandWithTrack(page);
  await quantizeOff(page);
  await page.keyboard.press('Space');
  await expect(page.locator('[data-drop-deck="a"] .ff-dside__play')).toHaveAttribute('aria-label', 'Play deck A');
  const overview = (await page.locator('[data-drop-deck="a"] [data-wave="overview"] .waveform-display__zoom').boundingBox())!;
  await page.mouse.click(overview.x + overview.width * 0.3, overview.y + overview.height / 2);
  await expect.poll(async () => (await smoke.invokes('playback_seek')).length + (await smoke.invokes('playback_set_position')).length).toBeGreaterThan(0);
  const position = [...(await smoke.invokes('playback_seek')), ...(await smoke.invokes('playback_set_position'))].at(-1)!.positionMs as number;
  expect(distanceToStep(position)).toBeGreaterThan(5);

  const pressCue = async () => {
    const cue = page.locator('[data-drop-deck="a"] .ff-dside__cue');
    await cue.hover();
    await page.mouse.down();
    await page.waitForTimeout(150);
    await page.mouse.up();
    await expect(page.locator('[data-drop-deck="a"] .ff-dside__play')).toHaveAttribute('aria-label', 'Play deck A');
  };

  await pressCue();
  const plays = await smoke.invokes('playback_play');
  expect(Math.abs(plays.at(-1)!.positionMs - position)).toBeLessThan(2);

  await quantizeButton(page).click();
  await pressCue();
  const quantized = await smoke.invokes('playback_play');
  expect(quantized.length).toBeGreaterThan(plays.length);
  expect(quantized.at(-1)!.positionMs).toBe(nearestStep(position));
});

test('holding Alt shows a big x centred on a set inspector pad and keeps its letter', async ({ smoke: { page } }) => {
  await page.locator('[data-track-row]').filter({ hasText: TRACK }).first().click();
  const pad = page.locator('.ff-inspector__pad[data-pad="A"]');
  await expect(pad).toHaveClass(/ff-inspector__pad--set/);
  const after = (el: Element) => getComputedStyle(el, '::after').content;
  expect(await pad.evaluate(after)).toBe('none');
  await page.keyboard.down('Alt');
  await expect(pad).toHaveClass(/ff-inspector__pad--remove/);
  expect(await pad.evaluate(after)).toBe('"×"');
  await expect(pad.locator('.ff-inspector__pad-letter')).toHaveText('A');
  const mark = await pad.evaluate((el) => {
    const style = getComputedStyle(el, '::after');
    return { display: style.display, align: style.alignItems, justify: style.justifyContent, position: style.position, size: style.fontSize };
  });
  expect(mark).toEqual({ display: 'flex', align: 'center', justify: 'center', position: 'absolute', size: '32px' });
  if (SHOTS) await pad.locator('xpath=..').screenshot({ path: `${SHOTS}/inspector-pads-alt.png` });
  await page.keyboard.up('Alt');
  await expect(pad).not.toHaveClass(/ff-inspector__pad--remove/);
  if (SHOTS) await pad.locator('xpath=..').screenshot({ path: `${SHOTS}/inspector-pads.png` });
});
