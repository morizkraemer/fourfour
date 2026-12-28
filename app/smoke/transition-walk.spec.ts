import type { Page } from '@playwright/test';
import { deckOf, expect, loadByDoubleClick, rowByTitle, test, type Smoke } from './app.ts';

/** What the old big player could do for its one deck, on deck B, and the rules no other spec walks through. */

const TRACK_A = 'Smoke Track 03';
const TRACK_B = 'Smoke Track 05';
type Id = 'a' | 'b';

const play = (page: Page, id: Id) => deckOf(page, id).locator('.ff-dside__play');
const cue = (page: Page, id: Id) => deckOf(page, id).locator('.ff-dside__cue');
const strip = (page: Page) => page.locator('.ff-player-compact');
const slider = (page: Page, id: Id) => deckOf(page, id).locator('[data-wave-slider]');
const pads = (page: Page, id: Id) => deckOf(page, id).locator('[data-pad]');
const playing = (page: Page, id: Id, on: boolean) => expect(play(page, id)).toHaveAttribute('aria-label', `${on ? 'Pause' : 'Play'} deck ${id.toUpperCase()}`);
const callsOf = async (smoke: Smoke, cmd: string, deck: Id) => (await smoke.invokes(cmd)).filter((call) => call.deck === deck);
const callsFor = async (smoke: Smoke, cmd: string, trackId: number) => (await smoke.invokes(cmd)).filter((call) => call.trackId === trackId);

/** Both decks loaded and paused, deck A the Master. */
async function openWithBothPaused(page: Page) {
  await loadByDoubleClick(page, TRACK_A);
  await page.locator('.ff-player-compact__expand-btn').click();
  await deckOf(page, 'b').getByRole('button', { name: /^Hotswap/ }).click();
  await rowByTitle(page, TRACK_B).dblclick();
  await expect(deckOf(page, 'b').locator('.ff-dtitle__name')).toHaveText(TRACK_B);
  await deckOf(page, 'b').getByRole('button', { name: /^Hotswap/ }).click();
  for (const id of ['a', 'b'] as const) {
    await playing(page, id, true);
    await play(page, id).click();
    await playing(page, id, false);
  }
}

test('holding CUE plays from the cue point of its deck and letting go returns there', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBothPaused(page);
  for (const id of ['a', 'b'] as const) {
    const other = id === 'a' ? 'b' : 'a';
    // Away from the cue point the first press sets it.
    await cue(page, id).click();
    const at = await slider(page, id).getAttribute('aria-valuenow');
    await cue(page, id).hover();
    await page.mouse.down();
    await playing(page, id, true);
    await playing(page, other, false);
    await page.waitForTimeout(1_200);
    expect(await slider(page, id).getAttribute('aria-valuenow'), `deck ${id} moves on`).not.toBe(at);
    await page.mouse.up();
    await playing(page, id, false);
    await expect(slider(page, id)).toHaveAttribute('aria-valuenow', at!);
  }
});

test('the waveforms of deck B seek deck B: a click on the overview, a drag of the zoom lane and the arrow keys', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBothPaused(page);
  const seconds = async () => Number(await slider(page, 'b').getAttribute('aria-valuenow'));
  const onA = await slider(page, 'a').getAttribute('aria-valuenow');

  const overview = (await deckOf(page, 'b').locator('[data-wave="overview"]').boundingBox())!;
  await page.mouse.click(overview.x + overview.width / 2, overview.y + overview.height / 2);
  const max = Number(await slider(page, 'b').getAttribute('aria-valuemax'));
  await expect.poll(async () => Math.abs((await seconds()) - max / 2) / max).toBeLessThan(0.02);

  const middle = await seconds();
  const lane = (await deckOf(page, 'b').locator('[data-wave="zoom"]').boundingBox())!;
  await page.mouse.move(lane.x + lane.width / 2, lane.y + lane.height / 2);
  await page.mouse.down();
  await page.mouse.move(lane.x + lane.width / 2 - 300, lane.y + lane.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(seconds, { message: 'pulling the lane to the left goes on in the track' }).toBeGreaterThan(middle);

  const dragged = await seconds();
  await slider(page, 'b').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(seconds).toBeGreaterThan(dragged);
  await page.keyboard.press('Home');
  await expect.poll(seconds).toBe(0);
  expect(await slider(page, 'a').getAttribute('aria-valuenow')).toBe(onA);
});

test('a hot cue of deck B is moved by dragging its flag, and its memory cues step, jump and go with Alt', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBothPaused(page);
  // Without quantize the cue is set right at the playhead, not on the nearest beat.
  await deckOf(page, 'b').getByRole('button', { name: 'Q', exact: true }).click();
  const overview = (await deckOf(page, 'b').locator('[data-wave="overview"]').boundingBox())!;
  await page.mouse.click(overview.x + overview.width * 0.4, overview.y + overview.height / 2);
  await deckOf(page, 'b').getByRole('button', { name: 'Add hot cue' }).click();
  const timeOf = async () => {
    const saved = (await callsFor(smoke, 'set_cues', 5)).at(-1);
    return saved?.cues.find((c: any) => c.hot_cue_number === 2)?.time_ms as number | undefined;
  };
  await expect.poll(timeOf).toBeGreaterThan(0);
  const before = (await timeOf())!;

  // The flag of the new cue stands at the playhead, in the middle of the lane.
  const lane = (await deckOf(page, 'b').locator('[data-wave="zoom"]').boundingBox())!;
  const x = lane.x + lane.width / 2;
  await page.waitForTimeout(600);
  await page.mouse.move(x + 6, lane.y + 6);
  await page.mouse.down();
  await page.mouse.move(x + 60, lane.y + 6, { steps: 5 });
  await page.mouse.move(x + 126, lane.y + 6, { steps: 5 });
  await page.mouse.up();
  await expect.poll(timeOf).toBeGreaterThan(before);
  await expect(pads(page, 'a')).toHaveCount(1);

  const memory = deckOf(page, 'b').locator('[data-memory-at]');
  const count = async () => Number(await memory.getAttribute('data-memory-count'));
  const start = await count();
  const add = deckOf(page, 'b').getByRole('button', { name: 'Add memory cue', exact: true });
  for (const part of [0.6, 0.8]) {
    await page.mouse.click(overview.x + overview.width * part, overview.y + overview.height / 2);
    await add.click();
  }
  await expect.poll(count).toBe(start + 2);
  await deckOf(page, 'b').getByRole('button', { name: 'Previous memory cue' }).click();
  await playing(page, 'b', true);
  await playing(page, 'a', false);
  await play(page, 'b').click();
  await memory.click({ modifiers: ['Alt'] });
  await expect.poll(count).toBe(start + 1);
});

test('the hot cue keys, and M work on the Master deck', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBothPaused(page);
  await deckOf(page, 'b').getByRole('button', { name: 'MASTER', exact: true }).click();
  const [onA, onB] = [await pads(page, 'a').count(), await pads(page, 'b').count()];
  await page.keyboard.press('Shift+C');
  await expect(pads(page, 'b')).toHaveCount(onB + 1);
  await deckOf(page, 'b').locator('[data-memory-at]').waitFor();
  const memory = async () => Number(await deckOf(page, 'b').locator('[data-memory-at]').getAttribute('data-memory-count'));
  const before = await memory();
  await page.keyboard.press('m');
  await expect.poll(memory).toBe(before + 1);
  await expect.poll(async () => (await smoke.invokes('set_cues')).length).toBeGreaterThan(0);
  expect((await smoke.invokes('set_cues')).every((call) => call.trackId === 5)).toBe(true);
  await page.keyboard.press('Shift+8');
  await expect(pads(page, 'b')).toHaveCount(onB + 2);
  await page.keyboard.press('Shift+8');
  await playing(page, 'b', true);
  await playing(page, 'a', false);
  await expect(pads(page, 'a')).toHaveCount(onA);
});

test('quantize is one setting, shown in both tool rows', async ({ smoke: { page } }) => {
  await openWithBothPaused(page);
  const q = (id: Id) => deckOf(page, id).getByRole('button', { name: 'Q', exact: true });
  for (const id of ['a', 'b'] as const) await expect(q(id)).toHaveAttribute('aria-pressed', 'true');
  await q('b').click();
  for (const id of ['a', 'b'] as const) await expect(q(id)).toHaveAttribute('aria-pressed', 'false');
  await q('a').click();
  for (const id of ['a', 'b'] as const) await expect(q(id)).toHaveAttribute('aria-pressed', 'true');
});

test('closing with both decks playing changes nothing you hear; the small player drives the Master and has no deck keys', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBothPaused(page);
  await play(page, 'a').click();
  await play(page, 'b').click();
  await page.keyboard.press('h');
  const hotswap = deckOf(page, 'b').getByRole('button', { name: /^Hotswap/ });
  await expect(hotswap).toHaveAttribute('aria-pressed', 'true');
  const engine = async () => {
    const calls = await Promise.all(['deck_play', 'deck_pause', 'deck_seek', 'deck_stop', 'deck_set_tempo', 'mixer_set_crossfader', 'mixer_set_master', 'mixer_swap_filters'].map((cmd) => smoke.invokes(cmd)));
    return calls.map((of) => of.length);
  };
  const before = await engine();
  await page.keyboard.press('Escape');
  await expect(strip(page)).toBeVisible();
  for (const key of ['a', 's', 'k', 'l', 'h', 'f']) await page.keyboard.press(key);
  await page.waitForTimeout(400);
  expect(await engine()).toEqual(before);

  const pausedB = (await callsOf(smoke, 'deck_pause', 'b')).length;
  await page.keyboard.press('Space');
  await expect(strip(page).getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  expect((await callsOf(smoke, 'deck_pause', 'b')).length).toBe(pausedB);

  await page.keyboard.press('Tab');
  await expect(page.locator('.ff-tp')).toBeVisible();
  await playing(page, 'a', false);
  await playing(page, 'b', true);
  await expect(hotswap).toHaveAttribute('aria-pressed', 'false');
});

test('Escape closes a popup first, then the open grid tools, then the big player', async ({ smoke: { page } }) => {
  await openWithBothPaused(page);
  const tools = deckOf(page, 'b').locator('[data-grid-tools]');
  await deckOf(page, 'b').getByRole('button', { name: 'Grid', exact: true }).click();
  await deckOf(page, 'b').getByRole('spinbutton', { name: 'Key', exact: true }).click({ button: 'right' });
  const popup = page.getByRole('dialog', { name: 'Track key' });
  await expect(popup).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(tools).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tools).toHaveCount(0);
  await expect(page.locator('.ff-tp')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.ff-tp')).toHaveCount(0);
});
