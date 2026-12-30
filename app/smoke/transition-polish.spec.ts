import type { Page } from '@playwright/test';
import { deckField, deckOf, expect, loadByDoubleClick, rowByTitle, test, type Smoke } from './app.ts';

/** The big player's controls after the first round on the real app: fields, toggles, hot cue "+", zoom, keys. */
type Id = 'a' | 'b';

const track = (n: number) => `Smoke Track ${String(n).padStart(2, '0')}`;
const RED = 'rgb(248, 113, 113)';
/** Width left of the waves: no hot cue block, one column, a full column of four with the slim "+", two columns. */
const SIDE = [63, 134, 159, 202];

const pads = (page: Page, id: Id) => deckOf(page, id).locator('[data-pad]');
const padLetters = (page: Page, id: Id) => pads(page, id).evaluateAll((all) => all.map((el) => (el as HTMLElement).dataset.pad));
const addCue = (page: Page, id: Id) => deckOf(page, id).getByRole('button', { name: 'Add hot cue', exact: true });
const hotswap = (page: Page, id: Id) => deckOf(page, id).getByRole('button', { name: /^Hotswap/ });
const play = (page: Page, id: Id) => deckOf(page, id).locator('.ff-dside__play');
const name = (page: Page, id: Id) => deckOf(page, id).locator('.ff-dtitle__name');
const box = async (page: Page, id: Id, selector: string) => (await deckOf(page, id).locator(selector).boundingBox())!;
const wavesLeft = async (page: Page, id: Id) => (await box(page, id, '.ff-dwaves')).x;
const valueOf = (page: Page, id: Id, field: 'BPM' | 'Key') => deckField(page, id, field).getAttribute('aria-valuetext');
/** The colour once its fade is over. */
const colourOf = (button: ReturnType<Page['locator']>) =>
  button.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations().map((animation) => animation.finished));
    return getComputedStyle(el).color;
  });

const storeCues = (page: Page, trackId: number, count: number) =>
  page.evaluate(
    ([trackId, count]) =>
      (window as any).__TAURI_INTERNALS__.invoke('set_cues', {
        trackId,
        cues: Array.from({ length: count }, (_, i) => ({ hot_cue_number: i + 1, time_ms: 1000 + i * 21_000, name: '' })),
      }),
    [trackId, count],
  );

/** Track 3 on deck A and track 5 on deck B with so many hot cues, both playing; A is Master, hotswap is off again. */
async function openWith(page: Page, onA = 0, onB = 0) {
  await storeCues(page, 3, onA);
  await storeCues(page, 5, onB);
  await loadByDoubleClick(page, track(3));
  await page.keyboard.press('Tab');
  await hotswap(page, 'b').click();
  await rowByTitle(page, track(5)).dblclick();
  await expect(name(page, 'b')).toHaveText(track(5));
  await hotswap(page, 'b').click();
  await expect(pads(page, 'a')).toHaveCount(onA);
  await expect(pads(page, 'b')).toHaveCount(onB);
  await page.mouse.move(700, 300);
}

/** Both decks paused, deck A in the middle of its track, so the box of its zoom on the overview is whole and stands still. */
async function holdStill(page: Page) {
  await page.keyboard.press('Space');
  await page.keyboard.press('Shift+Space');
  await expect(play(page, 'a')).toHaveAttribute('aria-label', 'Play deck A');
  await expect(play(page, 'b')).toHaveAttribute('aria-label', 'Play deck B');
  const overview = await box(page, 'a', '[data-wave="overview"]');
  await page.mouse.click(overview.x + overview.width * 0.4, overview.y + overview.height / 2);
  await page.mouse.move(700, 300);
  await page.waitForTimeout(300);
}

const TRANSPORT = ['deck_play', 'deck_pause', 'deck_stop', 'deck_set_position'];
const transportCalls = async (smoke: Smoke) => (await Promise.all(TRANSPORT.map(async (cmd) => (await smoke.invokes(cmd)).length))).join();

test('MT and Q are plain words: grey when off, MT red and Q blue when on, in the big player and the small strip', async ({ smoke: { page } }) => {
  await loadByDoubleClick(page, track(3));
  const check = async (root: ReturnType<Page['locator']>) => {
    const mt = root.getByRole('button', { name: 'MT', exact: true }).first();
    const q = root.getByRole('button', { name: 'Q', exact: true }).first();
    for (const button of [mt, q]) {
      const look = await button.evaluate((el) => {
        const style = getComputedStyle(el);
        return { border: style.borderTopWidth, background: style.backgroundColor };
      });
      expect(look).toEqual({ border: '0px', background: 'rgba(0, 0, 0, 0)' });
      if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
    }
    await page.mouse.move(700, 300);
    expect(await colourOf(mt)).toBe(RED);
    const blue = await colourOf(q);
    expect(blue).not.toBe(RED);
    await mt.click();
    await page.mouse.move(700, 300);
    await expect(mt).toHaveAttribute('aria-pressed', 'false');
    const grey = await colourOf(mt);
    expect([RED, blue]).not.toContain(grey);
    await mt.click();
  };
  await check(page.locator('.ff-player-compact'));
  await page.keyboard.press('Tab');
  await check(deckOf(page, 'a'));
  const mt = await box(page, 'a', 'button:text-is("MT")');
  const master = (await deckOf(page, 'a').getByRole('button', { name: 'Master', exact: true }).boundingBox())!;
  expect(mt.width * mt.height, 'MT is the small one').toBeLessThan((master.width * master.height) / 2);
});

test('BPM and key have no - and +: a drag changes them, Shift makes it finer, a click types the BPM', async ({ smoke: { page } }) => {
  // A locked pointer reports no usable movement to a scripted mouse, so the drags run without the lock.
  await page.addInitScript(() => ((Element.prototype as any).requestPointerLock = undefined));
  await page.reload();
  await page.locator('[data-track-row]').first().waitFor();
  await openWith(page);
  for (const label of ['Lower BPM', 'Raise BPM', 'Lower Key', 'Raise Key']) await expect(page.locator('.ff-tp').getByRole('button', { name: label })).toHaveCount(0);
  const bpm = deckField(page, 'a', 'BPM');
  expect(await bpm.evaluate((el) => getComputedStyle(el).cursor)).toBe('ns-resize');
  await expect(bpm.locator('.ff-tfield__grip')).toBeVisible();
  await expect(bpm).toHaveAttribute('title', /Drag up or down to change, with Shift in finer steps, click to type/);

  const drag = async (field: ReturnType<Page['locator']>, upPx: number, shift = false) => {
    const at = (await field.boundingBox())!;
    const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
    await page.mouse.move(x, y);
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.down();
    for (let moved = 0; moved < Math.abs(upPx); moved += 3) await page.mouse.move(x, y - Math.sign(upPx) * (moved + 3));
    await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
    await page.mouse.move(700, 300);
  };
  const start = Number(await valueOf(page, 'a', 'BPM'));
  await drag(bpm, 30);
  const coarse = Number(await valueOf(page, 'a', 'BPM')) - start;
  expect(coarse).toBeGreaterThan(1);
  await expect(bpm.locator('input')).toHaveCount(0);
  const before = Number(await valueOf(page, 'a', 'BPM'));
  await drag(bpm, 30, true);
  const fine = Number(await valueOf(page, 'a', 'BPM')) - before;
  expect(fine).toBeGreaterThan(0);
  expect(fine).toBeLessThan(coarse / 5);
  await drag(bpm, -30);
  expect(Number(await valueOf(page, 'a', 'BPM'))).toBeLessThan(before + fine);

  await bpm.click();
  await bpm.locator('input').fill('128');
  await page.keyboard.press('Enter');
  await expect(bpm).toHaveAttribute('aria-valuetext', '128.00');
  await bpm.focus();
  await page.keyboard.press('ArrowUp');
  await expect(bpm).toHaveAttribute('aria-valuetext', '129.00');
  await bpm.dblclick();
  await expect(bpm).toHaveAttribute('aria-valuetext', start.toFixed(2));

  const key = deckField(page, 'a', 'Key');
  const own = await valueOf(page, 'a', 'Key');
  await drag(key, 20);
  expect(await valueOf(page, 'a', 'Key')).not.toBe(own);
  await key.dblclick();
  await expect(key).toHaveAttribute('aria-valuetext', own!);

  await page.getByRole('button', { name: 'Small player' }).click();
  await expect(page.locator('.ff-player-compact').getByRole('button', { name: 'Lower BPM' })).toBeVisible();
});

test('a click on the key opens the picker of the played key, coloured like keys elsewhere; a right-click still edits the stored key', async ({ smoke: { page } }) => {
  await openWith(page);
  const key = deckField(page, 'a', 'Key');
  const own = (await valueOf(page, 'a', 'Key'))!;
  await key.click();
  const picker = page.getByRole('dialog', { name: 'Played key' });
  await expect(picker).toBeVisible();
  const options = picker.getByRole('radio');
  await expect(options).toHaveCount(12);
  await expect(picker.getByRole('radio', { checked: true })).toHaveAttribute('data-key', own);
  await expect(picker.getByRole('radio', { checked: true })).toBeFocused();
  await expect(picker.getByRole('button', { name: 'Reset' })).toBeDisabled();
  const colours = await options.evaluateAll((all) => all.map((el) => getComputedStyle(el.querySelector('b')!).color));
  expect(new Set(colours).size).toBeGreaterThan(8);
  expect(colours[await options.evaluateAll((all) => all.findIndex((el) => el.getAttribute('aria-checked') === 'true'))]).toBe(await key.locator('.ff-tfield__text').evaluate((el) => getComputedStyle(el).color));

  const up2 = options.nth(4);
  const picked = (await up2.getAttribute('data-key'))!;
  await expect(up2).toHaveAttribute('aria-label', new RegExp(`^${picked}, \\+2 st$`));
  await up2.click();
  await expect(picker).toHaveCount(0);
  await expect(key).toHaveAttribute('aria-valuetext', picked);

  await key.click();
  await expect(picker.getByRole('radio', { checked: true })).toHaveAttribute('data-key', picked);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(picker).toHaveCount(0);
  expect(await valueOf(page, 'a', 'Key')).not.toBe(picked);
  await key.click();
  await picker.getByRole('button', { name: 'Reset' }).click();
  await expect(key).toHaveAttribute('aria-valuetext', own);
  await key.click();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(page.locator('.ff-tp')).toBeVisible();

  await key.click({ button: 'right' });
  await expect(page.getByRole('dialog', { name: 'Track key' })).toBeVisible();
  await expect(picker).toHaveCount(0);
});

test('grid tools: the first one is the icon that sets the 1, nudge and beat are named pairs of arrows beside it', async ({ smoke: { page } }) => {
  await openWith(page);
  await deckOf(page, 'a').getByRole('button', { name: 'Grid', exact: true }).click();
  const tools = deckOf(page, 'a').locator('[data-grid-tools]');
  const set = tools.getByRole('button', { name: 'Set downbeat to playhead' });
  await expect(set).toHaveText('');
  expect(await set.locator('.ff-dgrid__one').evaluate((el) => getComputedStyle(el).fill)).toBe(RED);
  await expect(set).toHaveAttribute('title', /Set the first beat of the bar/);
  expect(await tools.getByRole('button').first().getAttribute('aria-label')).toBe('Set downbeat to playhead');
  const nudge = tools.getByRole('group', { name: 'Nudge the grid' });
  const beat = tools.getByRole('group', { name: 'Move the 1 by a beat' });
  await expect(nudge).toHaveText(/Nudge/);
  await expect(beat).toHaveText(/Beat/);
  await expect(nudge.getByRole('button')).toHaveCount(2);
  await expect(beat.getByRole('button')).toHaveCount(2);
  const order = await Promise.all([set, nudge, beat].map(async (el) => (await el.boundingBox())!.x));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  for (const label of ['Nudge grid earlier', 'Nudge grid later', 'Shift grid one beat earlier', 'Shift grid one beat later', 'Halve track BPM', 'Double track BPM', 'Tap', 'Reset', 'Done'])
    await expect(tools.getByRole('button', { name: label, exact: true })).toBeVisible();

  if (process.env.FF_SHOT) await deckOf(page, 'a').screenshot({ path: process.env.FF_SHOT });
  await page.setViewportSize({ width: 1100, height: 760 });
  await expect(tools.locator('.ff-dgrid__more')).toBeHidden();
  const line = await box(page, 'a', '.ff-dwaves__line');
  const done = (await tools.getByRole('button', { name: 'Done', exact: true }).boundingBox())!;
  expect(done.x + done.width).toBeLessThanOrEqual(line.x + line.width);
  await expect(name(page, 'a')).toBeVisible();
});

test('big player keys: plain for the Master deck, Shift for the other one; the tooltips say so', async ({ smoke: { page } }) => {
  await openWith(page);
  await expect(play(page, 'a')).toHaveAttribute('aria-label', 'Pause deck A');
  await expect(play(page, 'b')).toHaveAttribute('aria-label', 'Pause deck B');
  await page.keyboard.press('Shift+Space');
  await expect(play(page, 'b')).toHaveAttribute('aria-label', 'Play deck B');
  await expect(play(page, 'a')).toHaveAttribute('aria-label', 'Pause deck A');
  await page.keyboard.press('Shift+Space');
  await expect(play(page, 'b')).toHaveAttribute('aria-label', 'Pause deck B');
  await page.keyboard.press('Space');
  await expect(play(page, 'a')).toHaveAttribute('aria-label', 'Play deck A');
  await expect(play(page, 'b')).toHaveAttribute('aria-label', 'Pause deck B');

  await page.keyboard.press('1');
  await page.keyboard.press('3');
  await page.keyboard.press('Shift+2');
  expect(await padLetters(page, 'a')).toEqual(['A', 'C']);
  expect(await padLetters(page, 'b')).toEqual(['B']);
  await page.keyboard.press('n');
  await page.keyboard.press('Shift+N');
  expect(await padLetters(page, 'a')).toEqual(['A', 'B', 'C']);
  expect(await padLetters(page, 'b')).toEqual(['A', 'B']);
  await page.keyboard.press('Alt+3');
  await page.keyboard.press('Alt+Shift+1');
  expect(await padLetters(page, 'a')).toEqual(['A', 'B']);
  expect(await padLetters(page, 'b')).toEqual(['B']);
  await page.keyboard.press('Shift+M');
  await expect(deckOf(page, 'b').locator('[data-memory-count="1"]')).toBeVisible();
  await expect(deckOf(page, 'a').locator('[data-memory-count="0"]')).toBeVisible();
  await page.keyboard.press('m');
  await expect(deckOf(page, 'a').locator('[data-memory-count="1"]')).toBeVisible();

  const titles = async () => ({
    playA: await play(page, 'a').getAttribute('title'),
    playB: await play(page, 'b').getAttribute('title'),
    padA: await pads(page, 'a').first().getAttribute('title'),
    padB: await pads(page, 'b').first().getAttribute('title'),
    addA: await addCue(page, 'a').getAttribute('title'),
    addB: await addCue(page, 'b').getAttribute('title'),
    cueB: await deckOf(page, 'b').locator('.ff-dside__cue').getAttribute('title'),
  });
  expect(await titles()).toEqual({
    playA: 'Play deck A (S, Space)',
    playB: 'Pause deck B (L, Shift+Space)',
    padA: expect.stringMatching(/^A \d:\d\d: jump and play, .* \(1\)$/),
    padB: expect.stringMatching(/^B \d:\d\d: jump and play, .* \(Shift\+2\)$/),
    addA: 'Hot cue C: set it at the playhead (N)',
    addB: 'Hot cue A: set it at the playhead (Shift+N)',
    cueB: 'Cue deck B, hold to preview (K, Shift+C)',
  });
  await deckOf(page, 'b').getByRole('button', { name: 'Master', exact: true }).click();
  await expect(play(page, 'b')).toHaveAttribute('title', 'Pause deck B (L, Space)');
  await expect(play(page, 'a')).toHaveAttribute('title', 'Play deck A (S, Shift+Space)');
  await page.keyboard.press('Shift+4');
  expect(await padLetters(page, 'a')).toEqual(['A', 'B', 'D']);
});

test('beside the small strip the digits stay favourites and Shift+digit the hot cue; Preferences names the player of a key', async ({ smoke }) => {
  const { page } = smoke;
  await storeCues(page, 3, 0);
  await loadByDoubleClick(page, track(3));
  await page.keyboard.press('1');
  await page.keyboard.press('Shift+Space');
  await page.keyboard.press('Shift+2');
  await page.keyboard.press('Tab');
  await expect(page.locator('.ff-tp')).toBeVisible();
  expect(await padLetters(page, 'a')).toEqual(['B']);
  await expect(play(page, 'a')).toHaveAttribute('aria-label', /deck A/);
  await page.keyboard.press('Tab');

  await page.keyboard.press('Control+,');
  const sheet = page.getByRole('dialog', { name: 'Preferences' });
  await sheet.getByText('Keyboard', { exact: true }).first().click();
  const row = (id: string) => sheet.locator(`[data-shortcut-id="${id}"]`);
  await expect(row('favorites.toggle1').locator('.ff-shortcuts__scope')).toHaveText('Small player');
  await expect(row('cues.hot1').locator('.ff-shortcuts__scope')).toHaveText('Small player');
  await expect(row('deck.master.hot1')).toContainText('Master deck: hot cue A');
  await expect(row('deck.master.hot1').getByRole('button').last()).toHaveText('1');
  await expect(row('deck.other.play').getByRole('button').last()).toHaveText('Shift+Space');
  await expect(row('cues.hot.add').getByRole('button').last()).toHaveText('N');

  const rebind = async (id: string, keys: string) => {
    await row(id).getByRole('button').last().click();
    await page.keyboard.press(keys);
  };
  await rebind('deck.master.hot2', 'Shift+2');
  await expect(row('deck.master.hot2').getByRole('alert')).toContainText('Other deck: hot cue B');
  await row('deck.master.hot2').getByRole('button', { name: 'Cancel' }).click();
  await rebind('favorites.toggle2', 'Shift+3');
  await expect(row('favorites.toggle2').getByRole('alert')).toContainText('Hot cue C: set at playhead or jump');
  await row('favorites.toggle2').getByRole('button', { name: 'Cancel' }).click();
  await rebind('deck.master.hot2', 'Shift+F');
  await expect(row('deck.master.hot2').getByRole('alert')).toHaveCount(0);
  await expect(row('deck.master.hot2').getByRole('button').last()).toHaveText('Shift+F');
});

test('"+" for a hot cue stands with the hot cues: none on a deck without any, then the next cell, gone at eight', async ({ smoke: { page } }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openWith(page);
  for (const id of ['a', 'b'] as const) {
    await expect(deckOf(page, id).getByRole('button', { name: 'Add hot cue' })).toHaveCount(0);
    expect(await wavesLeft(page, id), 'the waves start right after CUE and play').toBe(SIDE[0]);
  }
  await page.keyboard.press('n');
  await expect(pads(page, 'a')).toHaveCount(1);
  for (let count = 2; count <= 8; count++) {
    const where = (await addCue(page, 'a').boundingBox())!;
    await addCue(page, 'a').click();
    await expect(pads(page, 'a')).toHaveCount(count);
    const newest = (await pads(page, 'a').last().boundingBox())!;
    expect({ x: newest.x, y: newest.y }, `hot cue ${count} lands where "+" was`).toEqual({ x: where.x, y: where.y });
    if (count === 8) break;
    const add = (await addCue(page, 'a').boundingBox())!;
    // Four hot cues stay in one column: "+" is slim beside them, and the second column starts with the fifth.
    expect({ width: add.width, height: add.height }).toEqual({ width: count === 4 ? 20 : 63, height: 21 });
    const first = (await pads(page, 'a').first().boundingBox())!;
    expect(new Set(await pads(page, 'a').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().x))).size).toBe(count > 4 ? 2 : 1);
    expect(add.x - first.x).toBe(count >= 4 ? 68 : 0);
    expect(add.y - (await box(page, 'a', '.ff-dside__cue')).y).toBe((count % 4) * 26);
    expect(await wavesLeft(page, 'a')).toBe(SIDE[count < 4 ? 1 : count === 4 ? 2 : 3]);
    await expect(addCue(page, 'b'), 'deck B has no hot cue, so no "+" either').toHaveCount(0);
    await expect(deckOf(page, 'b').getByText('No hotcues')).toHaveCount(0);
  }
  await expect(addCue(page, 'a')).toHaveCount(0);
  expect(await wavesLeft(page, 'b')).toBe(SIDE[3]);
});

test('deleting hot cues gives the room back at once, also while hotswap is on; only a change of track keeps it', async ({ smoke: { page } }) => {
  await storeCues(page, 6, 0);
  await openWith(page, 5, 0);
  await hotswap(page, 'b').click();
  expect(await wavesLeft(page, 'a')).toBe(SIDE[3]);
  await rowByTitle(page, track(6)).locator('.ff-trow__cell--title').click();
  await expect(name(page, 'b')).toHaveText(track(6));
  await page.waitForTimeout(400);
  expect(await wavesLeft(page, 'a')).toBe(SIDE[3]);

  for (const [left, columns] of [[4, 2], [3, 1], [2, 1], [1, 1], [0, 0]] as const) {
    await pads(page, 'a').last().click({ modifiers: ['Alt'] });
    await expect(pads(page, 'a')).toHaveCount(left);
    await expect.poll(() => wavesLeft(page, 'a')).toBe(SIDE[columns]);
    expect(await wavesLeft(page, 'b')).toBe(SIDE[columns]);
    const [a, b] = [await box(page, 'a', '[data-wave="zoom"]'), await box(page, 'b', '[data-wave="zoom"]')];
    expect({ x: b.x, width: b.width }).toEqual({ x: a.x, width: a.width });
  }
  await expect(hotswap(page, 'b')).toHaveAttribute('aria-pressed', 'true');
});

const viewportWidth = (page: Page, id: Id) =>
  deckOf(page, id)
    .locator('[data-wave="overview"] .waveform-display__viewport')
    .evaluate((el) => el.getBoundingClientRect().width);

test('one zoom for both decks: the wheel over a lane, the buttons of either deck and the zoom command change both', async ({ smoke: { page } }) => {
  await openWith(page);
  await holdStill(page);
  const widths = async () => [await viewportWidth(page, 'a'), await viewportWidth(page, 'b')];
  const bothWider = async (act: () => Promise<void>) => {
    const before = await widths();
    await act();
    await expect.poll(async () => (await widths()).every((w, i) => w > before[i] * 1.05)).toBe(true);
  };
  for (const id of ['a', 'b'] as const) await bothWider(() => deckOf(page, id).getByRole('button', { name: 'Zoom out' }).click());
  const wide = await widths();
  for (const id of ['a', 'b'] as const) await deckOf(page, id).getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(async () => (await widths()).every((w, i) => w < wide[i] / 2)).toBe(true);
  await bothWider(async () => {
    const lane = await box(page, 'b', '[data-wave="zoom"]');
    await page.mouse.move(lane.x + lane.width / 2, lane.y + lane.height / 2);
    await page.mouse.wheel(0, 600);
  });
  await bothWider(async () => {
    await page.keyboard.press('Control+k');
    await page.keyboard.type('Zoom waveform out');
    await page.keyboard.press('Enter');
  });
});

test('zoom buttons at the left edge of each lane: quiet, clear of playhead and flags, no seek, off at the limits', async ({ smoke }) => {
  const { page } = smoke;
  await openWith(page, 3, 3);
  for (const id of ['a', 'b'] as const) {
    const lane = await box(page, id, '[data-wave="zoom"]');
    const zooms = await box(page, id, '.ff-dwaves__zooms');
    expect(zooms.x - lane.x).toBe(4);
    expect(zooms.width).toBeLessThanOrEqual(16);
    expect(zooms.x + zooms.width, 'far from the playhead in the centre').toBeLessThan(lane.x + lane.width / 4);
    expect(zooms.y - lane.y, 'clear of the flags at the top').toBeGreaterThanOrEqual(14);
    expect(lane.y + lane.height - zooms.y - zooms.height, 'and of the times at the bottom').toBeGreaterThanOrEqual(14);
    expect(Number(await deckOf(page, id).locator('.ff-dwaves__zooms').evaluate((el) => getComputedStyle(el).opacity))).toBeLessThan(1);
  }
  await holdStill(page);
  const calls = await transportCalls(smoke);
  const before = { a: await viewportWidth(page, 'a') };
  const out = deckOf(page, 'a').getByRole('button', { name: 'Zoom out' });
  await out.click();
  await expect.poll(() => viewportWidth(page, 'a')).toBeGreaterThan(before.a);
  await expect.poll(() => deckOf(page, 'a').locator('.ff-dwaves__zooms').evaluate((el) => Number(getComputedStyle(el).opacity)), 'clear under the pointer').toBe(1);
  const zoomIn = deckOf(page, 'a').getByRole('button', { name: 'Zoom in' });
  await zoomIn.click();
  await expect.poll(async () => Math.abs((await viewportWidth(page, 'a')) - before.a)).toBeLessThan(0.5);
  const at = (await zoomIn.boundingBox())!;
  await page.mouse.move(at.x + 8, at.y + 7);
  await page.mouse.down();
  await page.mouse.move(at.x + 80, at.y + 7, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  expect(await transportCalls(smoke), 'neither a seek nor a drag of the wave').toBe(calls);

  for (let i = 0; i < 40 && (await out.isEnabled()); i++) await out.click();
  await expect(out).toBeDisabled();
  await expect(zoomIn).toBeEnabled();
  for (let i = 0; i < 60 && (await zoomIn.isEnabled()); i++) await zoomIn.click();
  await expect(zoomIn).toBeDisabled();
  await expect(out).toBeEnabled();
  await expect(deckOf(page, 'b').getByRole('button', { name: 'Zoom in' }), 'the other deck is at the limit too').toBeDisabled();
});

test('the empty deck B has no zoom buttons and no "+"', async ({ smoke: { page } }) => {
  await loadByDoubleClick(page, track(3));
  await page.keyboard.press('Tab');
  await expect(deckOf(page, 'a').locator('.ff-dwaves__zooms')).toBeVisible();
  await expect(deckOf(page, 'b').locator('.ff-dwaves__zooms')).toHaveCount(0);
  await expect(addCue(page, 'b')).toHaveCount(0);
  await expect(addCue(page, 'a')).toBeVisible();
});

test('play is filled while its deck plays', async ({ smoke: { page } }) => {
  await openWith(page);
  const fill = (id: Id) => play(page, id).evaluate((el) => Number(getComputedStyle(el).backgroundColor.match(/[\d.]+/g)?.[3] ?? 1));
  await expect(play(page, 'a')).toHaveAttribute('aria-label', 'Pause deck A');
  await page.keyboard.press('Shift+Space');
  await expect(play(page, 'b')).toHaveAttribute('aria-label', 'Play deck B');
  await page.waitForTimeout(250);
  expect(await fill('a')).toBeGreaterThan(0.2);
  expect(await play(page, 'b').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
});

test('small strip: the deck letter is a button that shows the other deck by making it Master, without touching the transport', async ({ smoke }) => {
  const { page } = smoke;
  await openWith(page);
  const played = async () => [await valueOf(page, 'a', 'BPM'), await valueOf(page, 'b', 'BPM')];
  const bpm = await played();
  await page.getByRole('button', { name: 'Small player' }).click();
  const strip = page.locator('.ff-player-compact');
  const letter = strip.locator('.ff-player-compact__deck');
  await expect(letter).toHaveText('A');
  await expect(letter).toHaveAttribute('title', 'Deck A. Click to show deck B (it becomes the Master deck)');
  await expect(strip.locator('.ff-player-compact__meta-title')).toHaveText(track(3));
  await page.waitForTimeout(300);
  const calls = await transportCalls(smoke);
  await letter.click();
  await expect(letter).toHaveText('B');
  await expect(strip.locator('.ff-player-compact__meta-title')).toHaveText(track(5));
  await letter.focus();
  await page.keyboard.press('Enter');
  await expect(letter).toHaveText('A');
  await expect(strip.locator('.ff-player-compact__meta-title')).toHaveText(track(3));
  await page.waitForTimeout(300);
  expect(await transportCalls(smoke), 'nothing is started, stopped or sought').toBe(calls);
  await page.keyboard.press('Tab');
  expect(await played(), 'both decks play at the tempo they had').toEqual(bpm);
});

test('the title line starts with the letter, hotswap directly right of it, then the title, also on the empty deck B', async ({ smoke: { page } }) => {
  await loadByDoubleClick(page, track(3));
  await page.keyboard.press('Tab');
  for (const id of ['a', 'b'] as const) {
    const line = await box(page, id, '.ff-dwaves__line');
    const letter = await box(page, id, '.ff-dtitle__letter');
    const title = await box(page, id, '.ff-dtitle__name');
    const swap = (await hotswap(page, id).boundingBox())!;
    expect(letter.x - line.x).toBeLessThanOrEqual(12);
    expect(swap.x - (letter.x + letter.width), 'hotswap follows the letter').toBeGreaterThanOrEqual(0);
    expect(swap.x - (letter.x + letter.width)).toBeLessThanOrEqual(8);
    expect(title.x - (swap.x + swap.width), 'the title follows hotswap').toBeGreaterThanOrEqual(0);
    expect(title.x - (swap.x + swap.width)).toBeLessThanOrEqual(10);
  }
  await hotswap(page, 'b').click();
  await expect(hotswap(page, 'b')).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(700, 300);
  await expect.poll(() => hotswap(page, 'b').evaluate((el) => getComputedStyle(el).backgroundColor), 'white while on').toBe('rgb(237, 237, 237)');
});

test('the numbers are one column of four cells like the hot cues: BPM, key, MASTER, SYNC; the empty deck B has MASTER and SYNC only', async ({ smoke: { page } }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadByDoubleClick(page, track(3));
  await page.keyboard.press('Tab');
  const stats = await box(page, 'a', '.ff-dstats');
  expect(stats.width).toBe(79);
  const cells = [
    await box(page, 'a', '[role="group"][aria-label="BPM"]'),
    await box(page, 'a', '[role="group"][aria-label="Key"]'),
    (await deckOf(page, 'a').getByRole('button', { name: 'Master', exact: true }).boundingBox())!,
    (await deckOf(page, 'a').getByRole('button', { name: 'Sync', exact: true }).boundingBox())!,
  ];
  cells.forEach((cell, i) => expect({ x: cell.x - stats.x, y: cell.y - stats.y, width: cell.width, height: cell.height }).toEqual({ x: 8, y: 8 + i * 26, width: 63, height: 21 }));
  await expect(deckOf(page, 'a').getByRole('button', { name: 'Master', exact: true })).toHaveText('MASTER');
  await expect(deckOf(page, 'a').getByRole('button', { name: 'Sync', exact: true })).toHaveText('SYNC');
  // The widest number and its two arrows fit: nothing is cut and they do not touch.
  const bpm = deckField(page, 'a', 'BPM');
  await expect(bpm).toHaveAttribute('aria-valuetext', /^\d{3}\.\d\d$/);
  const fit = await bpm.evaluate((el) => {
    const text = el.querySelector('.ff-tfield__text')!.getBoundingClientRect();
    const grip = el.querySelector('.ff-tfield__grip')!.getBoundingClientRect();
    const field = el.getBoundingClientRect();
    return { textLeft: text.left - field.left, gap: grip.left - text.right, gripRight: field.right - grip.right, cut: el.scrollWidth > el.clientWidth };
  });
  expect(fit.textLeft).toBeGreaterThanOrEqual(2);
  expect(fit.gap).toBeGreaterThanOrEqual(1);
  expect(fit.gripRight).toBeGreaterThanOrEqual(2);
  expect(fit.cut).toBe(false);

  const low = await box(page, 'b', '.ff-dstats');
  expect({ width: low.width, height: low.height }).toEqual({ width: 79, height: 76 });
  await expect(deckOf(page, 'b').locator('[role="group"][aria-label="BPM"], [role="group"][aria-label="Key"]')).toHaveCount(0);
  for (const [name, part] of [['Master', '.ff-dside__cue'], ['Sync', '.ff-dside__play']] as const) {
    const button = deckOf(page, 'b').getByRole('button', { name, exact: true });
    await expect(button).toBeDisabled();
    const [at, oval] = [(await button.boundingBox())!, await box(page, 'b', part)];
    expect({ y: at.y, height: at.height, width: at.width }).toEqual({ y: oval.y, height: oval.height, width: 63 });
  }
});

test('MT stands beside Q in the title line and makes way for the grid tools', async ({ smoke: { page } }) => {
  await openWith(page);
  for (const id of ['a', 'b'] as const) {
    const tools = deckOf(page, id).locator('[data-cue-tools]');
    const [mt, q] = [(await tools.getByRole('button', { name: 'MT', exact: true }).boundingBox())!, (await tools.getByRole('button', { name: 'Q', exact: true }).boundingBox())!];
    expect(q.x - (mt.x + mt.width)).toBeGreaterThanOrEqual(0);
    expect(q.x - (mt.x + mt.width)).toBeLessThanOrEqual(4);
    await expect(deckOf(page, id).locator('.ff-dstats').getByRole('button', { name: 'MT', exact: true })).toHaveCount(0);
  }
  await deckOf(page, 'a').getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(deckOf(page, 'a').getByRole('button', { name: 'MT', exact: true })).toHaveCount(0);
  await expect(deckOf(page, 'a').getByRole('button', { name: 'Q', exact: true })).toHaveCount(0);
  await expect(deckOf(page, 'b').getByRole('button', { name: 'MT', exact: true })).toBeVisible();
});

test('time and length lie over the top right of each zoom lane, let clicks through and do not repaint the wave; none on the empty deck B', async ({ smoke: { page } }) => {
  await loadByDoubleClick(page, track(3));
  await page.keyboard.press('Tab');
  await expect(deckOf(page, 'b').locator('[data-deck-time]')).toHaveCount(0);
  await expect(deckOf(page, 'a').locator('.ff-dstats')).not.toContainText(':');
  const lane = await box(page, 'a', '[data-wave="zoom"]');
  const time = await box(page, 'a', '[data-deck-time]');
  expect({ top: time.y - lane.y, right: lane.x + lane.width - (time.x + time.width) }).toEqual({ top: 0, right: 0 });
  await expect(deckOf(page, 'a').locator('[data-deck-time]')).toHaveText(/^\d+:\d\d\.\d\/ \d+:\d\d$/);
  const look = await deckOf(page, 'a').locator('[data-deck-time]').evaluate((el) => {
    const style = getComputedStyle(el);
    return { events: style.pointerEvents, border: style.borderTopWidth + style.borderLeftWidth, background: style.backgroundColor };
  });
  expect(look.events).toBe('none');
  expect(look.border).toBe('0px0px');
  expect(look.background).toMatch(/^rgba\(.*, 0\.\d+\)$/);
  const zooms = await box(page, 'a', '.ff-dwaves__zooms');
  expect(time.x, 'far from the zoom buttons').toBeGreaterThan(zooms.x + zooms.width + 100);

  // Paused, the wave stands still: the time may change by a seek on the overview, the lane's canvas is not drawn again for the text.
  await page.keyboard.press('Space');
  await expect(play(page, 'a')).toHaveAttribute('aria-label', 'Play deck A');
  await page.waitForTimeout(300);
  const draws = await deckOf(page, 'a').locator('[data-wave="zoom"]').evaluate(async (el) => {
    let count = 0;
    for (const canvas of el.querySelectorAll('canvas')) {
      const context = canvas.getContext('2d') as any;
      if (!context) continue;
      for (const method of ['drawImage', 'fillRect', 'clearRect', 'putImageData']) {
        const real = context[method];
        context[method] = function (...args: unknown[]) {
          count += 1;
          return real.apply(this, args);
        };
      }
    }
    const text = el.querySelector('[data-deck-time] small')!;
    const before = text.textContent;
    text.textContent = before === '.3' ? '.4' : '.3';
    await new Promise((done) => setTimeout(done, 400));
    text.textContent = before;
    return count;
  });
  expect(draws, 'a change of the text draws nothing on the wave').toBe(0);

  // A click through the overlay seeks: the pointer reaches the wave under it.
  const before = await deckOf(page, 'a').locator('[data-deck-time] b').textContent();
  await page.mouse.click(time.x + time.width / 2, time.y + time.height / 2);
  await expect.poll(() => deckOf(page, 'a').locator('[data-deck-time] b').textContent()).not.toBe(before);
});

test('a right-click on a zoom lane sets a hot cue or a memory cue at that place, on the grid with Q on; a hot cue flag keeps its own', async ({ smoke }) => {
  const { page } = smoke;
  await openWith(page);
  await holdStill(page);
  const savedCues = async (trackId: number) => ((await smoke.invokes('set_cues')) as any[]).filter((call) => call.trackId === trackId).at(-1)?.cues as any[] | undefined;
  // 5 s across the lane with the playhead in its middle: 70% of the width is 1 s later, 30% 1 s earlier.
  let lane = await box(page, 'a', '[data-wave="zoom"]');
  const menu = page.locator('.ff-menu');
  const at = { x: lane.x + lane.width * 0.7, y: lane.y + lane.height / 2 };

  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(menu).toBeVisible();
  const items = menu.locator('.ff-menu__item');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('Set hotcue A here');
  await expect(items.nth(0)).toContainText('1');
  await expect(items.nth(1)).toHaveText('Set memory cue here');
  await items.nth(0).click();
  await expect(menu).toBeHidden();
  await expect(pads(page, 'a')).toHaveCount(1);
  expect(await padLetters(page, 'a')).toEqual(['A']);
  const playhead = await deckOf(page, 'a').locator('[data-deck-time]').evaluate((el) => {
    const [, m, s, t] = el.textContent!.match(/^(\d+):(\d\d)\.(\d)/)!;
    return (Number(m) * 60 + Number(s)) * 1000 + Number(t) * 100;
  });
  const saved = async (isIt: (cue: any) => boolean) => ((await savedCues(3)) ?? []).find(isIt)?.time_ms as number | undefined;
  await expect.poll(() => saved((cue) => cue.hot_cue_number === 1)).toBeGreaterThan(0);
  const hot = (await saved((cue) => cue.hot_cue_number === 1))!;

  // With Q off the memory cue lands under the pointer, not on a beat; with Q on the hot cue did.
  await deckOf(page, 'a').getByRole('button', { name: 'Q', exact: true }).click();
  // The first hot cue made room for its block: the lane is narrower now.
  lane = await box(page, 'a', '[data-wave="zoom"]');
  await page.mouse.click(lane.x + lane.width * 0.3, at.y, { button: 'right' });
  await expect(items.nth(0)).toContainText('Set hotcue B here');
  await items.nth(1).click();
  await expect(deckOf(page, 'a').locator('[data-memory-count="1"]')).toBeVisible();
  await expect.poll(() => saved((cue) => cue.hot_cue_number !== 1)).toBeGreaterThan(0);
  const memory = (await saved((cue) => cue.hot_cue_number !== 1))!;
  expect(Math.abs(memory - (playhead - 1000)), `memory cue at ${memory}, playhead ${playhead}`).toBeLessThan(150);
  // The hot cue went to the beat nearest to 1 s after the playhead.
  expect(Math.abs(hot - (playhead + 1000))).toBeLessThan(400);

  // On the flag of the hot cue no menu opens; beside it one does, and Escape closes it.
  // The flag is where the lane itself draws it, so this also holds the menu's place against the wave's.
  const flagX = lane.x + lane.width * (0.5 + (hot - playhead) / 5000) + 4;
  await page.mouse.click(flagX, lane.y + 5, { button: 'right' });
  await expect(menu).toBeHidden();
  await page.mouse.click(flagX + 60, lane.y + 5, { button: 'right' });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});
