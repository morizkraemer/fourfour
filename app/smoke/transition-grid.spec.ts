import type { Page } from '@playwright/test';
import { deckField, deckOf, expect, loadByDoubleClick, rowByTitle, test, type Smoke } from './app.ts';
import type { SmokeWindow } from './tauri-mock.ts';

const TRACK_A = 'Smoke Track 03';
const TRACK_B = 'Smoke Track 05';
const ID_A = 3;
const ID_B = 5;
const BPM_B = 132;
const SHOTS = process.env.SHOTS_DIR;

type Id = 'a' | 'b';
type Beat = { time_ms: number; bar_position: number };

const tools = (page: Page, id: Id) => deckOf(page, id).locator('[data-grid-tools]');
const tool = (page: Page, id: Id, name: string) => tools(page, id).getByRole('button', { name, exact: true });
const field = (page: Page, id: Id) => tools(page, id).getByRole('textbox');
const openGrid = (page: Page, id: Id) => deckOf(page, id).getByRole('button', { name: 'Grid', exact: true }).click();

async function pause(page: Page, id: Id) {
  const button = deckOf(page, id).locator('.ff-dside__play');
  if ((await button.getAttribute('aria-label'))?.startsWith('Pause')) await button.click();
  await expect(button).toHaveAttribute('aria-label', `Play deck ${id.toUpperCase()}`);
}

/** Track A on deck A, track B on deck B, loaded the way a user does; both paused. */
async function openWithBoth(page: Page) {
  await loadByDoubleClick(page, TRACK_A);
  await page.locator('.ff-player-compact__expand-btn').click();
  await deckOf(page, 'b').getByRole('button', { name: /^Hotswap/ }).click();
  await rowByTitle(page, TRACK_B).dblclick();
  await expect(deckOf(page, 'b').locator('.ff-dside__title')).toHaveText(TRACK_B);
  await deckOf(page, 'b').getByRole('button', { name: /^Hotswap/ }).click();
  await pause(page, 'a');
  await pause(page, 'b');
}

const last = async (smoke: Smoke, cmd: string) => (await smoke.invokes(cmd)).at(-1);
const enginesGrid = async (smoke: Smoke, deck: Id): Promise<Beat[] | undefined> =>
  (await smoke.invokes('deck_set_grid')).filter((call) => call.deck === deck).at(-1)?.beats;
const gridsSentTo = async (smoke: Smoke, deck: Id) => (await smoke.invokes('deck_set_grid')).filter((call) => call.deck === deck).length;
const spacingMs = (beats: Beat[] | undefined) => (beats ? (beats.at(-1)!.time_ms - beats[0].time_ms) / (beats.length - 1) : NaN);
const analysisLands = (page: Page, trackId: number) =>
  page.evaluate((track_id) => (window as unknown as SmokeWindow).__smokeEmit('analysis-progress', { current: 1, total: 1, message: '', track_id }), trackId);

test("every grid tool of deck B, one after the other; deck A's row never changes", async ({ smoke }) => {
  const { page } = smoke;
  await openWithBoth(page);
  const rowA = deckOf(page, 'a').locator('[data-cue-tools]');
  const before = await rowA.evaluate((el) => el.outerHTML);
  const boxBefore = await rowA.boundingBox();
  const gridsBefore = await gridsSentTo(smoke, 'a');
  const unchanged = async () => {
    expect(await rowA.evaluate((el) => el.outerHTML)).toBe(before);
    expect(await rowA.boundingBox()).toEqual(boxBefore);
    await expect(tools(page, 'a')).toHaveCount(0);
  };
  await openGrid(page, 'b');
  await expect(field(page, 'b')).toHaveValue('132.00');
  await unchanged();

  await tool(page, 'b', 'Nudge grid later').click();
  await expect.poll(async () => (await last(smoke, 'set_beat_grid'))?.trackId).toBe(ID_B);
  const nudged = (await last(smoke, 'set_beat_grid'))!;
  expect(nudged.anchorMs).toBeGreaterThan(0);
  expect(nudged.anchorMs).toBeLessThanOrEqual(10);
  expect((await enginesGrid(smoke, 'b'))![0].time_ms).toBeCloseTo(nudged.anchorMs, 6);

  const saves = (await smoke.invokes('set_beat_grid')).length;
  await tool(page, 'b', 'Set downbeat to playhead').click();
  await expect.poll(async () => (await smoke.invokes('set_beat_grid')).length).toBe(saves + 1);
  await unchanged();

  await field(page, 'b').fill('128');
  await field(page, 'b').press('Enter');
  await expect(field(page, 'b')).toHaveValue('128.00');
  await expect.poll(() => last(smoke, 'rescale_beat_grid')).toEqual({ trackId: ID_B, bpm: 128 });
  expect(spacingMs(await enginesGrid(smoke, 'b'))).toBeCloseTo(60_000 / 128, 0);

  await tool(page, 'b', 'Halve track BPM').click();
  await expect(field(page, 'b')).toHaveValue('64.00');
  await expect.poll(() => last(smoke, 'rescale_beat_grid')).toEqual({ trackId: ID_B, bpm: 64 });
  expect(spacingMs(await enginesGrid(smoke, 'b'))).toBeCloseTo(60_000 / 64, 0);
  await tool(page, 'b', 'Double track BPM').click();
  await expect(field(page, 'b')).toHaveValue('128.00');
  await expect(tool(page, 'b', 'Double track BPM')).toBeDisabled();
  await unchanged();

  for (let i = 0; i < 5; i++) {
    await tool(page, 'b', 'Tap').click();
    if (i < 3) await expect(field(page, 'b')).toHaveValue('128.00');
    await page.waitForTimeout(400);
  }
  await expect(field(page, 'b')).not.toHaveValue('128.00');
  const tapped = Number(await field(page, 'b').inputValue());
  expect(tapped).toBeGreaterThan(90);
  expect(tapped).toBeLessThanOrEqual(150);
  await expect.poll(async () => (await last(smoke, 'rescale_beat_grid'))?.bpm).toBe(tapped);
  await unchanged();

  await tool(page, 'b', 'Shift grid one beat later').click();
  const written = (await smoke.invokes('set_beat_grid')).length;
  await tool(page, 'b', 'Reset').click();
  await expect.poll(() => smoke.invokes('release_user_field')).toEqual([{ trackId: ID_B, field: 'bpm' }]);
  await expect.poll(() => last(smoke, 'analyze_track_ids')).toEqual({ ids: [ID_B] });
  await page.waitForTimeout(600);
  expect((await smoke.invokes('set_beat_grid')).length, 'the shift was still waiting and is dropped').toBe(written);
  await expect(tool(page, 'b', 'Reset')).toBeDisabled();
  await analysisLands(page, ID_B);
  await expect(field(page, 'b')).toHaveValue('132.00');
  await expect(tool(page, 'b', 'Reset')).toBeEnabled();
  expect(spacingMs(await enginesGrid(smoke, 'b'))).toBeCloseTo(60_000 / BPM_B, 0);

  await tool(page, 'b', 'Done').click();
  await expect(deckOf(page, 'b').locator('[data-cue-tools]')).toBeVisible();
  await openGrid(page, 'b');
  await page.keyboard.press('Escape');
  await expect(tools(page, 'b')).toHaveCount(0);
  await expect(page.locator('.ff-tp')).toBeVisible();
  await unchanged();
  expect(await gridsSentTo(smoke, 'a')).toBe(gridsBefore);
  for (const cmd of ['set_beat_grid', 'rescale_beat_grid']) expect((await smoke.invokes(cmd)).filter((call) => call.trackId === ID_A)).toEqual([]);
});

test('typing a BPM: Esc takes it back and keeps the tools open, nonsense stays marked, leaving the field sets it', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBoth(page);
  await openGrid(page, 'b');
  const bpm = field(page, 'b');
  await bpm.fill('99');
  await bpm.press('Escape');
  await expect(bpm).toHaveValue('132.00');
  await expect(bpm).not.toBeFocused();
  await expect(tools(page, 'b')).toBeVisible();

  await bpm.fill('900');
  await bpm.press('Enter');
  await expect(bpm).toHaveAttribute('aria-invalid', 'true');
  await expect(bpm).toBeFocused();
  await bpm.fill('sl');
  await tool(page, 'b', 'Set downbeat to playhead').focus();
  await expect(bpm).toHaveValue('132.00');
  await expect(deckOf(page, 'b').locator('.ff-dside__play')).toHaveAttribute('aria-label', 'Play deck B');
  await page.waitForTimeout(500);
  expect(await smoke.invokes('rescale_beat_grid')).toEqual([]);

  await bpm.fill('130,5');
  await tool(page, 'b', 'Done').click();
  await expect.poll(() => last(smoke, 'rescale_beat_grid')).toEqual({ trackId: ID_B, bpm: 130.5 });
});

test('tapping along to a synced deck finds the BPM of the track, not the one being played', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBoth(page);
  await openGrid(page, 'b');
  await field(page, 'b').fill('66');
  await field(page, 'b').press('Enter');
  await expect.poll(() => last(smoke, 'rescale_beat_grid')).toEqual({ trackId: ID_B, bpm: 66 });
  await page.keyboard.press('s');
  await page.keyboard.press('l');
  await expect(deckField(page, 'b', 'BPM')).toHaveAttribute('aria-valuetext', /^(63|126)\.\d+$/);
  const played = Number(await deckField(page, 'b', 'BPM').getAttribute('aria-valuetext'));
  const ratio = played / 66;

  const times = await page.evaluate(async () => {
    const button = [...document.querySelectorAll<HTMLButtonElement>('[data-drop-deck="b"] [data-grid-tools] button')].find((el) => el.textContent === 'Tap')!;
    const at: number[] = [];
    for (let i = 0; i < 4; i++) {
      at.push(performance.now());
      button.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }));
      if (i < 3) await new Promise((done) => setTimeout(done, 700));
    }
    return at;
  });
  const heard = 60_000 / ((times[3] - times[0]) / 3);
  await expect(field(page, 'b')).not.toHaveValue('66.00');
  const found = Number(await field(page, 'b').inputValue());
  expect(Math.abs(found - heard / ratio)).toBeLessThan(1.5);
  expect(Math.abs(found - heard)).toBeGreaterThan(2);
});

test('a click on the greyed Tap does nothing while Reset has the track analysed again', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBoth(page);
  await openGrid(page, 'b');
  await tool(page, 'b', 'Reset').click();
  const tapButton = tool(page, 'b', 'Tap');
  await expect(tapButton).toBeDisabled();
  const box = (await tapButton.boundingBox())!;
  for (let i = 0; i < 5; i++) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(400);
  }
  await expect(field(page, 'b')).toHaveValue('');
  await page.waitForTimeout(600);
  expect(await smoke.invokes('rescale_beat_grid')).toEqual([]);
  await analysisLands(page, ID_B);
  await expect(field(page, 'b')).toHaveValue('132.00');
});

test('a jump of the playing deck between two taps starts the taps over', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBoth(page);
  await openGrid(page, 'b');
  await field(page, 'b').fill('200');
  await field(page, 'b').press('Enter');
  await deckOf(page, 'b').locator('.ff-dside__play').click();
  await expect(deckOf(page, 'b').locator('.ff-dside__play')).toHaveAttribute('aria-label', 'Pause deck B');
  const tapAlong = async (count: number) => {
    for (let i = 0; i < count; i++) {
      await page.waitForTimeout(400);
      await tool(page, 'b', 'Tap').click();
    }
  };
  await tapAlong(3);
  // Four beats, up to 1.2 s at 200 BPM: shorter than the pause that ends a series.
  const wave = deckOf(page, 'b').locator('[data-wave-slider]');
  await wave.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await smoke.invokes('deck_seek')).length).toBe(4);
  await tapAlong(3);
  await expect(field(page, 'b')).toHaveValue('200.00');
  await tapAlong(1);
  await expect(field(page, 'b')).not.toHaveValue('200.00');
});

test('the grid and track BPM commands work on the Master deck, whichever that is', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBoth(page);
  const run = async (command: string) => {
    await page.keyboard.press('Control+k');
    await page.keyboard.type(command);
    await page.keyboard.press('Enter');
  };
  await openGrid(page, 'a');
  await openGrid(page, 'b');
  await run('Halve track BPM');
  await expect(field(page, 'a')).toHaveValue('63.00');
  await expect(field(page, 'b')).toHaveValue('132.00');
  await deckOf(page, 'b').getByRole('button', { name: 'MASTER', exact: true }).click();
  await run('Halve track BPM');
  await expect(field(page, 'b')).toHaveValue('66.00');
  await expect(field(page, 'a')).toHaveValue('63.00');
  await expect.poll(async () => (await smoke.invokes('rescale_beat_grid')).map((call) => call.trackId)).toEqual([ID_A, ID_B]);
});

test('the same track on both decks: an edit on one shows on the other', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBoth(page);
  await deckOf(page, 'b').getByRole('button', { name: /^Hotswap/ }).click();
  await rowByTitle(page, TRACK_A).dblclick();
  await expect(deckOf(page, 'b').locator('.ff-dside__title')).toHaveText(TRACK_A);
  await openGrid(page, 'a');
  await openGrid(page, 'b');
  await field(page, 'b').fill('125');
  await field(page, 'b').press('Enter');
  await expect(field(page, 'a')).toHaveValue('125.00');
  await expect.poll(async () => [spacingMs(await enginesGrid(smoke, 'a')), spacingMs(await enginesGrid(smoke, 'b'))].map(Math.round)).toEqual([480, 480]);
  await expect.poll(async () => (await smoke.invokes('rescale_beat_grid')).length).toBe(1);
});

test.describe('shots', () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 1440, height: 900 } });
  test('the grid row beside the approved picture', async ({ smoke: { page } }) => {
    test.skip(!SHOTS, 'set SHOTS_DIR=<dir>');
    await openWithBoth(page);
    await openGrid(page, 'b');
    await page.screenshot({ path: `${SHOTS}/grid.png` });
    const row = async (name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, clip: (await tools(page, 'b').boundingBox())! });
    await row('row');
    await field(page, 'b').click();
    await row('row-focus');
    await field(page, 'b').fill('900');
    await field(page, 'b').press('Enter');
    await row('row-invalid');
    await field(page, 'b').press('Escape');
    await tool(page, 'b', 'Reset').click();
    await expect(tool(page, 'b', 'Reset')).toBeDisabled();
    await row('row-analyzing');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.screenshot({ path: `${SHOTS}/grid-1280.png` });
  });
});
