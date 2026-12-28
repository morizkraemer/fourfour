import type { Page } from '@playwright/test';
import { deckField, deckOf, expect, loadByDoubleClick, rowByTitle, test, type Smoke } from './app.ts';

const TRACK_A = 'Smoke Track 03';
const TRACK_B = 'Smoke Track 05';
const SHOTS = process.env.SHOTS_DIR;

const big = (page: Page) => page.locator('.ff-tp');
const title = (page: Page, id: 'a' | 'b') => deckOf(page, id).locator('.ff-dtitle__name');
const play = (page: Page, id: 'a' | 'b') => deckOf(page, id).locator('.ff-dside__play');
const toggle = (page: Page, id: 'a' | 'b', name: string) => deckOf(page, id).getByRole('button', { name, exact: true });
const fader = (page: Page) => page.getByRole('slider', { name: 'Crossfader' });
const knob = (page: Page, id: 'a' | 'b') => page.getByRole('slider', { name: `Filter deck ${id.toUpperCase()}` });
const playing = (page: Page, id: 'a' | 'b', on: boolean) =>
  expect(play(page, id)).toHaveAttribute('aria-label', `${on ? 'Pause' : 'Play'} deck ${id.toUpperCase()}`);

async function openBig(page: Page) {
  await loadByDoubleClick(page, TRACK_A);
  await page.locator('.ff-player-compact__expand-btn').click();
  await expect(big(page)).toBeVisible();
}

/** Loads deck B the way a user does: hotswap, then a double-click on a track. */
async function loadB(page: Page) {
  await deckOf(page, 'b').getByRole('button', { name: /^Hotswap/ }).click();
  await rowByTitle(page, TRACK_B).dblclick();
  await expect(title(page, 'b')).toHaveText(TRACK_B);
}

async function openWithBoth(page: Page) {
  await openBig(page);
  await loadB(page);
}

const last = async (smoke: Smoke, cmd: string) => (await smoke.invokes(cmd)).at(-1);

test('one deck: deck B is low, says so and offers only hotswap; its lane runs on deck A', async ({ smoke: { page } }) => {
  await openBig(page);
  const b = deckOf(page, 'b');
  await expect(title(page, 'b')).toHaveText('Drop a track');
  expect((await b.boundingBox())!.height).toBe(76);
  expect((await deckOf(page, 'a').boundingBox())!.height).toBe(116);
  await expect(play(page, 'b')).toBeDisabled();
  await expect(b.locator('.ff-dside__cue')).toBeDisabled();
  await expect(toggle(page, 'b', 'MASTER')).toBeDisabled();
  await expect(toggle(page, 'b', 'SYNC')).toBeDisabled();
  await expect(b.getByRole('button', { name: /^Hotswap/ })).toBeEnabled();
  await expect(b.locator('[data-wave="zoom"] .waveform-display__zoom')).toBeVisible();
  await expect(b.locator('[data-wave-slider]')).toHaveCount(0);
  await expect(b.locator('[data-cue-tools]')).toHaveCount(0);
  await expect(page.locator('.ff-player-module [role="separator"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Swap filters' })).toBeDisabled();
});

test('loading deck B unlocks the crossfader and moves it to the middle', async ({ smoke }) => {
  const { page } = smoke;
  await openBig(page);
  await expect(fader(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(fader(page)).toHaveAttribute('aria-valuenow', '-100');
  await loadB(page);
  await expect(fader(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(fader(page)).toHaveAttribute('aria-valuenow', '0');
  expect((await deckOf(page, 'b').boundingBox())!.height).toBe(115);
  const lanes = await Promise.all((['a', 'b'] as const).map((id) => deckOf(page, id).locator('[data-wave="zoom"]').boundingBox()));
  expect(lanes[0]!.height).toBe(lanes[1]!.height);
  expect(lanes[1]!.y - lanes[0]!.y - lanes[0]!.height, 'the two lanes touch').toBeLessThanOrEqual(1);
});

test('A S K L work the two decks, Space plays the Master', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBoth(page);
  if ((await play(page, 'a').getAttribute('aria-label')) === 'Pause deck A') await page.keyboard.press('s');
  if ((await play(page, 'b').getAttribute('aria-label')) === 'Pause deck B') await page.keyboard.press('l');
  await playing(page, 'a', false);
  await playing(page, 'b', false);

  await page.keyboard.press('s');
  await playing(page, 'a', true);
  await playing(page, 'b', false);
  await page.keyboard.press('l');
  await playing(page, 'b', true);
  await page.keyboard.press('a');
  await playing(page, 'a', false);
  await playing(page, 'b', true);
  await page.keyboard.press('k');
  await playing(page, 'b', false);

  await expect(toggle(page, 'a', 'MASTER')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Space');
  await playing(page, 'a', true);
  await playing(page, 'b', false);
  await page.keyboard.press('Space');
  await playing(page, 'a', false);

  await toggle(page, 'b', 'MASTER').click();
  await expect(toggle(page, 'b', 'MASTER')).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle(page, 'a', 'MASTER')).toHaveAttribute('aria-pressed', 'false');
  expect(await last(smoke, 'mixer_set_master')).toMatchObject({ deck: 'b' });
  await page.keyboard.press('Space');
  await playing(page, 'b', true);
  await playing(page, 'a', false);
});

test('SYNC is off on the Master, and syncing the Master hands the lead to the other deck', async ({ smoke: { page } }) => {
  await openWithBoth(page);
  await expect(toggle(page, 'a', 'SYNC')).toHaveAttribute('aria-pressed', 'false');
  await expect(toggle(page, 'b', 'SYNC')).toHaveAttribute('aria-pressed', 'true');
  await toggle(page, 'b', 'SYNC').click();
  await expect(toggle(page, 'b', 'SYNC')).toHaveAttribute('aria-pressed', 'false');
  await toggle(page, 'b', 'SYNC').click();
  await toggle(page, 'a', 'SYNC').click();
  await expect(toggle(page, 'b', 'MASTER')).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle(page, 'a', 'SYNC')).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle(page, 'b', 'SYNC')).toHaveAttribute('aria-pressed', 'false');
});

test('a filter knob turns by dragging and F swaps the two filters', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBoth(page);
  const box = (await knob(page, 'a').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 40, { steps: 6 });
  await page.mouse.up();
  const turned = Number(await knob(page, 'a').getAttribute('aria-valuenow'));
  expect(turned).toBeLessThan(0);
  await expect.poll(() => last(smoke, 'mixer_set_filter')).toMatchObject({ deck: 'a' });

  await page.keyboard.press('f');
  await expect.poll(async () => (await smoke.invokes('mixer_swap_filters')).length).toBe(1);
  await expect(knob(page, 'b')).toHaveAttribute('aria-valuenow', String(turned));
  await expect(knob(page, 'a')).toHaveAttribute('aria-valuenow', '0');
  await page.getByRole('button', { name: 'Swap filters' }).click();
  await expect(knob(page, 'a')).toHaveAttribute('aria-valuenow', String(turned));
});

test('Space still plays with a knob focused', async ({ smoke: { page } }) => {
  await openBig(page);
  const before = await play(page, 'a').getAttribute('aria-label');
  await knob(page, 'a').focus();
  await page.keyboard.press('Space');
  await playing(page, 'a', before === 'Play deck A');
});

test('eject empties deck B; closing with two decks shows the Master in the small player, and reopening finds both', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBoth(page);
  await toggle(page, 'b', 'MASTER').click();
  await page.getByRole('button', { name: 'Small player' }).click();
  await expect(big(page)).toHaveCount(0);
  const strip = page.locator('.ff-player-compact');
  await expect(strip.locator('.ff-player-compact__meta-title')).toHaveText(TRACK_B);
  await expect(strip.getByText('B', { exact: true })).toBeVisible();
  await page.locator('.ff-player-compact__expand-btn').click();
  await expect(title(page, 'a')).toHaveText(TRACK_A);
  await expect(title(page, 'b')).toHaveText(TRACK_B);

  await expect(page.getByRole('button', { name: 'Eject deck A' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Eject deck B' }).click();
  await expect(title(page, 'b')).toHaveText('Drop a track');
  await expect(toggle(page, 'a', 'MASTER')).toHaveAttribute('aria-pressed', 'true');
  await expect(fader(page)).toHaveAttribute('aria-disabled', 'true');
  await page.getByRole('button', { name: 'Small player' }).click();
  await expect(strip.locator('.ff-player-compact__meta-title')).toHaveText(TRACK_A);
  await expect(strip.getByText('A', { exact: true })).toHaveCount(0);
});

test('a right-click on a hot cue of deck B renames and deletes that cue only', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBoth(page);
  const chips = deckOf(page, 'b').locator('[data-pad]');
  const onA = await deckOf(page, 'a').locator('[data-pad]').count();
  const before = await chips.count();
  await deckOf(page, 'b').getByRole('button', { name: 'Add hot cue' }).click();
  await expect(chips).toHaveCount(before + 1);

  await chips.last().click({ button: 'right' });
  const editor = page.locator('.ff-cue-editor');
  await expect(editor).toBeVisible();
  const box = (await editor.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  await page.locator('.ff-cue-editor__name').fill('Drop');
  await page.keyboard.press('Enter');
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => JSON.stringify(await last(smoke, 'set_cues'))).toContain('Drop');

  await chips.last().click({ button: 'right' });
  await editor.getByRole('button', { name: /delete/i }).click();
  await expect(chips).toHaveCount(before);
  await expect(deckOf(page, 'a').locator('[data-pad]')).toHaveCount(onA);
});

test("deck B's grid tools replace its own cue tools and change its own grid", async ({ smoke }) => {
  const { page } = smoke;
  await openWithBoth(page);
  const a = deckOf(page, 'a');
  const b = deckOf(page, 'b');
  const rowA = await a.locator('[data-cue-tools]').boundingBox();
  await b.getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(b.locator('[data-grid-tools]')).toBeVisible();
  await expect(b.locator('[data-cue-tools]')).toHaveCount(0);
  await expect(a.locator('[data-grid-tools]')).toHaveCount(0);
  expect(await a.locator('[data-cue-tools]').boundingBox()).toEqual(rowA);

  for (const name of ['Shift grid one beat earlier', 'Nudge grid earlier', 'Set downbeat to playhead', 'Nudge grid later', 'Shift grid one beat later'])
    await expect(b.getByRole('button', { name, exact: true })).toBeEnabled();
  await b.getByRole('button', { name: 'Shift grid one beat later', exact: true }).click();
  await expect.poll(async () => ((await last(smoke, 'set_beat_grid')) ?? {}).trackId).toBe(5);

  await b.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(b.locator('[data-cue-tools]')).toBeVisible();
});

test('the BPM and key popups open on each deck, one at a time, for that deck', async ({ smoke }) => {
  const { page } = smoke;
  await openWithBoth(page);
  const bpm = page.getByRole('dialog', { name: 'Track BPM' });
  const key = page.getByRole('dialog', { name: 'Track key' });
  for (const id of ['a', 'b'] as const) {
    await deckField(page, id, 'BPM').click({ button: 'right' });
    await expect(bpm).toHaveCount(1);
    const card = (await bpm.boundingBox())!;
    const field = (await deckField(page, id, 'BPM').boundingBox())!;
    const gap = Math.max(field.y - card.y - card.height, card.y - field.y - field.height);
    expect(gap, `deck ${id}: the popup sits at its field`).toBeGreaterThanOrEqual(0);
    expect(gap, `deck ${id}: the popup sits at its field`).toBeLessThan(16);
    await deckField(page, id, 'Key').click({ button: 'right' });
    await expect(bpm).toHaveCount(0);
    await expect(key).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(key).toHaveCount(0);
  }
  await deckField(page, 'b', 'BPM').click({ button: 'right' });
  await page.keyboard.type('131');
  await page.keyboard.press('Enter');
  await expect(bpm).toHaveCount(0);
  await expect.poll(async () => (await smoke.invokes('rescale_beat_grid')).map((call) => call.trackId)).toEqual([5]);
});

const viewportWidth = (page: Page, id: 'a' | 'b') =>
  deckOf(page, id)
    .locator('[data-wave="overview"] .waveform-display__viewport')
    .evaluate((el) => el.getBoundingClientRect().width);

async function wheelOver(page: Page, id: 'a' | 'b', deltaY: number) {
  const lane = (await deckOf(page, id).locator('[data-wave="zoom"]').boundingBox())!;
  await page.mouse.move(lane.x + lane.width / 2, lane.y + lane.height / 2);
  await page.mouse.wheel(0, deltaY);
}

test('the wheel over either lane zooms both, also over the empty one', async ({ smoke: { page } }) => {
  await openBig(page);
  const alone = await viewportWidth(page, 'a');
  await wheelOver(page, 'b', 600);
  await expect.poll(() => viewportWidth(page, 'a')).toBeGreaterThan(alone);

  await loadB(page);
  const before = [await viewportWidth(page, 'a'), await viewportWidth(page, 'b')];
  await wheelOver(page, 'b', 600);
  await expect.poll(() => viewportWidth(page, 'a')).toBeGreaterThan(before[0]);
  await expect.poll(() => viewportWidth(page, 'b')).toBeGreaterThan(before[1]);
});

test('deck A empty beside a loaded deck B keeps its height and places, greyed, and the zoom command still works', async ({ smoke: { page } }) => {
  await page.locator('.ff-player-compact__expand-btn').click();
  await expect(big(page)).toBeVisible();
  await page.keyboard.press('h');
  await rowByTitle(page, TRACK_B).dblclick();
  await expect(title(page, 'b')).toHaveText(TRACK_B);
  await expect(title(page, 'a')).toHaveText('Drop a track');
  expect((await deckOf(page, 'a').boundingBox())!.height).toBe(116);
  for (const name of ['Cue deck A', 'Play deck A', 'Add hot cue', 'Add memory cue', 'Grid', 'MASTER', 'SYNC', 'MT'])
    await expect(toggle(page, 'a', name)).toBeDisabled();
  await expect(fader(page)).toHaveAttribute('aria-valuenow', '100');
  const before = await viewportWidth(page, 'b');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Zoom waveform out');
  await page.keyboard.press('Enter');
  await expect.poll(() => viewportWidth(page, 'b')).toBeGreaterThan(before);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/a-empty.png` });
});

for (const size of [{ width: 1280, height: 800 }, { width: 1440, height: 900 }]) {
  test(`nothing overflows or is cut at ${size.width}x${size.height}, also with all hot cues set`, async ({ smoke: { page } }) => {
    await page.setViewportSize(size);
    await openWithBoth(page);
    const add = deckOf(page, 'a').getByRole('button', { name: 'Add hot cue' });
    while (await add.isEnabled()) await add.click();
    await expect(deckOf(page, 'a').locator('[data-pad]')).toHaveCount(8);
    await deckOf(page, 'b').getByRole('button', { name: 'Grid', exact: true }).click();
    const cut = await page.evaluate(() => {
      const found: string[] = [];
      if (document.documentElement.scrollWidth > window.innerWidth) found.push('page');
      const root = document.querySelector('.ff-tp')!;
      if (root.getBoundingClientRect().right > window.innerWidth) found.push('player');
      for (const el of root.querySelectorAll<HTMLElement>('.ff-dside, .ff-hcues, .ff-hcues *, .ff-dwaves__line, .ff-dtitle, .ff-dtitle__name, .ff-dtitle__artist, .ff-dstats, .ff-dstats *, .ff-tl, .ff-tl *, .ff-mixer, .ff-mixer *'))
        // The small toggle's press area reaches past its box on purpose.
        if (!el.matches('.ff-tbox--small') && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) found.push(`${el.className}: ${el.scrollWidth} in ${el.clientWidth}`);
      return found;
    });
    expect(cut).toEqual([]);
  });
}
