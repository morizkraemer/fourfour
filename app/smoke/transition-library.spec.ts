import type { Page } from '@playwright/test';
import { deckOf, dragTo, expect, loadByDoubleClick, rowByTitle, rows, sidebarPlaylist, test, type Smoke } from './app.ts';

const track = (n: number) => `Smoke Track ${String(n).padStart(2, '0')}`;
const pathOf = (n: number) => `/Music/smoke/${track(n)}.mp3`;
const SHOTS = process.env.FF_SHOTS_DIR;
/** Longer than the 120 ms a hotswap pick settles. */
const SETTLED_MS = 400;

const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

const mark = (page: Page, n: number) => rowByTitle(page, track(n)).locator('.ff-trow__deck');
const title = (page: Page, n: number) => rowByTitle(page, track(n)).locator('.ff-trow__cell--title');
const marks = (page: Page) =>
  rows(page).evaluateAll((all) =>
    all.flatMap((row) => {
      const letter = row.querySelector('.ff-trow__deck');
      if (!letter) return [];
      const name = row.querySelector('.ff-trow__cell--title')!.textContent!.trim();
      return [`${letter.textContent} ${name}${letter.classList.contains('ff-trow__deck--target') ? ' target' : ''}`];
    }),
  );

const bigPlayer = async (page: Page) => {
  await page.keyboard.press('Tab');
  await expect(page.locator('.ff-tp')).toBeVisible();
};

async function pickFromMenu(page: Page, n: number, label: string) {
  await title(page, n).click({ button: 'right' });
  await page.locator('.ff-menu').getByText(label, { exact: true }).click();
}

/** From the menu, which opens the big player; back to the small one after it. */
async function loadB(page: Page, n: number) {
  await pickFromMenu(page, n, 'Load to deck B');
  await expect(page.locator('.ff-tp')).toBeVisible();
  await expect(deckOf(page, 'b')).toContainText(track(n));
  await page.keyboard.press('Tab');
  await expect(page.locator('.ff-tp')).toHaveCount(0);
  await expect(mark(page, n)).toHaveText('B');
}

const playsOnB = async (smoke: Smoke) => (await smoke.invokes('deck_play')).filter((args) => args.deck === 'b');
const pathsOnB = async (smoke: Smoke) => (await playsOnB(smoke)).map((args) => args.path);

test('a loaded track carries its deck letter, white where the next load goes', async ({ smoke: { page } }) => {
  expect(await marks(page)).toEqual([]);
  await loadByDoubleClick(page, track(1));
  await expect.poll(() => marks(page)).toEqual([`A ${track(1)}`]);
  await loadB(page, 3);
  await expect.poll(() => marks(page)).toEqual([`A ${track(1)}`, `B ${track(3)} target`]);
  await expect(title(page, 3)).toHaveText(track(3));
  await loadB(page, 5);
  await expect.poll(() => marks(page)).toEqual([`A ${track(1)}`, `B ${track(5)} target`]);
  await expect(rowByTitle(page, track(3)).locator('.ff-trow__cell--index')).toHaveText('03');
});

test('the marks are in the number column, whatever its place', async ({ smoke: { page } }) => {
  await loadByDoubleClick(page, track(1));
  await loadB(page, 3);
  const inIndexCell = () => rows(page).locator('.ff-trow__cell--index .ff-trow__deck').count();
  expect(await inIndexCell()).toBe(2);

  const header = (key: string) => page.locator(`.ff-colh__cell[data-col-key="${key}"]`);
  const from = (await header('index').boundingBox())!;
  const to = (await header('artist').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width - 20, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await header('index').boundingBox())!.x).toBeGreaterThan(from.x + 100);
  expect(await inIndexCell()).toBe(2);
  const cell = (await header('index').boundingBox())!;
  const letter = (await mark(page, 3).boundingBox())!;
  expect(letter.x).toBeGreaterThanOrEqual(cell.x);
  expect(letter.x + letter.width).toBeLessThanOrEqual(cell.x + cell.width);
});

test('the row menu always loads either deck', async ({ smoke: { page } }) => {
  const loadEntries = async (n: number) => {
    await title(page, n).click({ button: 'right' });
    const labels = (await page.locator('.ff-menu').allInnerTexts()).join('\n').match(/Load to deck [AB]/g);
    if (n === 4) await shot(page, 'menu');
    await page.keyboard.press('Escape');
    return labels;
  };
  await loadByDoubleClick(page, track(1));
  expect(await loadEntries(2)).toEqual(['Load to deck A', 'Load to deck B']);
  await loadB(page, 3);
  expect(await loadEntries(4)).toEqual(['Load to deck A', 'Load to deck B']);
  await pickFromMenu(page, 4, 'Load to deck A');
  await expect.poll(() => marks(page)).toEqual([`B ${track(3)} target`, `A ${track(4)}`].sort((x, y) => x.slice(2).localeCompare(y.slice(2))));

  await title(page, 5).click();
  await title(page, 6).click({ modifiers: ['Shift'] });
  expect(await loadEntries(6)).toBeNull();
});

test('"Load to deck A" leaves the small player as it is', async ({ smoke: { page } }) => {
  await pickFromMenu(page, 2, 'Load to deck A');
  await expect(mark(page, 2)).toHaveText('A');
  await expect(page.locator('.ff-tp')).toHaveCount(0);
});

test('a drop on a deck of the big player loads that deck', async ({ smoke: { page } }) => {
  await loadByDoubleClick(page, track(1));
  await bigPlayer(page);
  await dragTo(page, rowByTitle(page, track(2)), deckOf(page, 'b'), page.locator('.ff-tp__deck--b.ff-tp__deck--over'));
  await expect.poll(() => marks(page)).toEqual([`A ${track(1)}`, `B ${track(2)} target`]);
  await dragTo(page, rowByTitle(page, track(4)), deckOf(page, 'a'), page.locator('.ff-tp__deck--a.ff-tp__deck--over'));
  await expect.poll(async () => (await marks(page)).sort()).toEqual([`A ${track(4)}`, `B ${track(2)}`].map((m) => expect.stringContaining(m)));
});

test('a drop on the small player goes where a double-click would', async ({ smoke: { page } }) => {
  await loadByDoubleClick(page, track(1));
  await loadB(page, 2);
  await dragTo(page, rowByTitle(page, track(5)), page.locator('[data-drop-player]'), page.locator('.ff-player-module--drop'));
  await expect.poll(() => marks(page)).toEqual([`A ${track(1)}`, `B ${track(5)} target`]);
});

test('hotswap follows plain clicks and arrow keys onto deck B', async ({ smoke }) => {
  const { page } = smoke;
  await loadByDoubleClick(page, track(1));
  await bigPlayer(page);
  await page.keyboard.press('h');
  await title(page, 3).click();
  await expect.poll(() => pathsOnB(smoke)).toEqual([pathOf(3)]);
  const [first] = await playsOnB(smoke);
  expect(first).toMatchObject({ align: 'bar', fresh: false });
  expect(first.positionMs).toBeGreaterThan(0);
  await expect.poll(() => marks(page)).toEqual([`A ${track(1)}`, `B ${track(3)} target`]);
  await shot(page, 'marks-hotswap');

  await page.keyboard.press('ArrowDown');
  await expect.poll(() => pathsOnB(smoke)).toEqual([pathOf(3), pathOf(4)]);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => pathsOnB(smoke), 'only the row the keys stop on').toEqual([pathOf(3), pathOf(4), pathOf(7)]);
  await expect.poll(() => marks(page)).toEqual([`A ${track(1)}`, `B ${track(7)} target`]);
});

test('the arrow keys go on from a clicked row, and Tab still opens the big player', async ({ smoke: { page } }) => {
  await loadByDoubleClick(page, track(1));
  await title(page, 3).click();
  await page.keyboard.press('ArrowDown');
  await expect(rowByTitle(page, track(4))).toHaveAttribute('aria-selected', 'true');
  await bigPlayer(page);
});

test('hotswap leaves every other selection alone', async ({ smoke }) => {
  const { page } = smoke;
  await loadByDoubleClick(page, track(1));
  await bigPlayer(page);
  await title(page, 3).click();
  await page.keyboard.press('h');
  await page.keyboard.press('Shift+ArrowDown');
  await title(page, 6).click({ modifiers: ['ControlOrMeta'] });
  await title(page, 8).click({ modifiers: ['Shift'] });
  await title(page, 9).click({ button: 'right' });
  await page.keyboard.press('Escape');
  await page.locator('[data-track-drop-body]').first().press('ControlOrMeta+a');
  await page.waitForTimeout(SETTLED_MS);
  expect(await pathsOnB(smoke)).toEqual([]);

  await title(page, 5).evaluate((cell) => {
    cell.click();
    const list = cell.closest('[data-track-drop-body]')!;
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true }));
  });
  await page.waitForTimeout(SETTLED_MS);
  expect(await pathsOnB(smoke), 'a range started before the pick settled').toEqual([]);

  await dragTo(page, rowByTitle(page, track(6)), sidebarPlaylist(page, 'Warmup'), page.locator('.ff-drag-ghost'));
  await page.waitForTimeout(SETTLED_MS);
  expect(await pathsOnB(smoke), 'the click that ends a drag').toEqual([]);
});

test('hotswap ignores a marquee and reordering with Alt+arrow', async ({ smoke }) => {
  const { page } = smoke;
  await loadByDoubleClick(page, track(5));
  await page.setViewportSize({ width: 1600, height: 1200 });
  await sidebarPlaylist(page, 'Peak Time').click();
  await expect(rows(page)).toHaveCount(3);
  await title(page, 2).click();
  await bigPlayer(page);
  await page.keyboard.press('h');

  await page.keyboard.press('Alt+ArrowDown');
  await expect(rows(page).nth(2)).toContainText(track(2));

  const last = (await rows(page).nth(2).boundingBox())!;
  await page.mouse.move(last.x + 300, last.y + last.height + 40);
  await page.mouse.down();
  await page.mouse.move(last.x + 400, last.y + last.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(rows(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-track-row][aria-selected="true"]')).toHaveCount(1);
  await page.waitForTimeout(SETTLED_MS);
  expect(await pathsOnB(smoke)).toEqual([]);
});

test('a double-click while hotswap is armed swaps once, at the landing point', async ({ smoke }) => {
  const { page } = smoke;
  await loadByDoubleClick(page, track(1));
  await bigPlayer(page);
  await page.keyboard.press('h');
  await title(page, 4).dblclick();
  await page.waitForTimeout(SETTLED_MS);
  expect(await playsOnB(smoke)).toEqual([expect.objectContaining({ path: pathOf(4), align: 'bar', fresh: false })]);
  expect(await marks(page)).toEqual([`A ${track(1)}`, `B ${track(4)} target`]);

  await title(page, 1).dblclick();
  await expect.poll(() => pathsOnB(smoke), 'also the track the other deck is playing').toEqual([pathOf(4), pathOf(1)]);
  expect(await smoke.invokes('playback_play')).toHaveLength(1);
});

test('a double-click with both decks loaded plays on the deck that is not Master', async ({ smoke }) => {
  const { page } = smoke;
  await loadByDoubleClick(page, track(1));
  await loadB(page, 2);
  await title(page, 5).dblclick();
  await expect.poll(() => playsOnB(smoke)).toEqual([expect.objectContaining({ path: pathOf(5), align: 'bar', fresh: true })]);
  await expect.poll(() => marks(page)).toEqual([`A ${track(1)}`, `B ${track(5)} target`]);

  await title(page, 5).dblclick();
  await expect.poll(() => pathsOnB(smoke), 'again: from its start').toEqual([pathOf(5), pathOf(5)]);
  await title(page, 1).dblclick();
  await expect.poll(() => pathsOnB(smoke), 'the Master plays on').toEqual([pathOf(5), pathOf(5), pathOf(1)]);
  expect(await smoke.invokes('playback_play')).toHaveLength(1);
});

test('a click on the mini waveform seeks the deck that holds the track', async ({ smoke }) => {
  const { page } = smoke;
  await loadByDoubleClick(page, track(1));
  await loadB(page, 2);
  const click = async (n: number, fraction: number) => {
    const wave = rowByTitle(page, track(n)).locator('[data-wave-seek] canvas');
    const box = (await wave.boundingBox())!;
    await page.mouse.click(box.x + box.width * fraction, box.y + box.height / 2);
  };
  const movesOfB = async () => (await smoke.invokes('deck_set_position')).filter((args) => args.deck === 'b').map((args) => args.positionMs);
  await click(2, 0.5);
  await expect.poll(async () => (await movesOfB()).length).toBe(1);
  const half = (187_000 * 1) / 2;
  expect(Math.abs((await movesOfB())[0] - half)).toBeLessThan(3_000);
  expect(await smoke.invokes('playback_seek')).toEqual([]);

  await bigPlayer(page);
  await page.keyboard.press('h');
  await click(2, 0.25);
  await expect.poll(async () => (await movesOfB()).length).toBe(2);
  await click(1, 0.25);
  await expect.poll(async () => (await smoke.invokes('playback_seek')).length).toBe(1);
  await page.waitForTimeout(SETTLED_MS);
  expect(await pathsOnB(smoke), 'a seek is no hotswap pick').toEqual([]);
});
