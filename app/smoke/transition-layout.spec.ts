import type { Page } from '@playwright/test';
import { deckOf, expect, loadByDoubleClick, rowByTitle, test, type Smoke } from './app.ts';

type Id = 'a' | 'b';

const track = (n: number) => `Smoke Track ${String(n).padStart(2, '0')}`;
const LONG_TITLE = 'Afterimage of a Slowly Dissolving Coastline (Extended Night Version) with the Northern Signal Orchestra';
const SHOTS = process.env.SHOTS_DIR;
/** Longer than the 120 ms a hotswap pick settles. */
const SETTLED_MS = 400;
/** Width left of the waves: only the slim "+", one column, a full column of four with the slim "+", two columns. */
const SIDE = [63, 134, 159, 202];
type Level = 0 | 1 | 2 | 3;

const pads = (page: Page, id: Id) => deckOf(page, id).locator('[data-pad]');
const addCue = (page: Page, id: Id) => deckOf(page, id).getByRole('button', { name: 'Add hot cue', exact: true });
const hotswap = (page: Page, id: Id) => deckOf(page, id).getByRole('button', { name: /^Hotswap/ });
const name = (page: Page, id: Id) => deckOf(page, id).locator('.ff-dtitle__name');
const box = async (page: Page, id: Id, selector: string) => (await deckOf(page, id).locator(selector).boundingBox())!;

const shot = async (page: Page, file: string) => {
  if (!SHOTS) return;
  await page.mouse.move(700, 300);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/${file}.png` });
};

/** The backend's hot cues of a track, before the app reads it. */
const storeCues = (page: Page, trackId: number, count: number) =>
  page.evaluate(
    ([trackId, count]) =>
      (window as any).__TAURI_INTERNALS__.invoke('set_cues', {
        trackId,
        cues: Array.from({ length: count }, (_, i) => ({ hot_cue_number: i + 1, time_ms: 1000 + i * 21_000, name: i === 1 ? 'Drop' : '' })),
      }),
    [trackId, count],
  );

/** Track 3 on deck A and track 5 on deck B with so many hot cues, both playing. */
async function openWith(page: Page, onA: number, onB: number) {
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
}

async function expectSide(page: Page, columns: Level) {
  await expect.poll(async () => (await box(page, 'a', '.ff-dwaves')).x).toBe(SIDE[columns]);
  const [a, b] = [await box(page, 'a', '[data-wave="zoom"]'), await box(page, 'b', '[data-wave="zoom"]')];
  expect({ x: b.x, width: b.width }).toEqual({ x: a.x, width: a.width });
}

for (const [onA, onB, columns] of [[0, 0, 0], [3, 0, 1], [0, 4, 2], [3, 4, 2], [5, 3, 3], [4, 5, 3], [0, 8, 3], [8, 8, 3]] as const) {
  test(`${onA} and ${onB} hot cues: ${SIDE[columns]} px beside the waves, both waves start at one place`, async ({ smoke: { page } }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openWith(page, onA, onB);
    await expectSide(page, columns);
    for (const [id, count] of [['a', onA], ['b', onB]] as const) {
      const cells = await pads(page, id).evaluateAll((all) =>
        all.map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return { letter: (el as HTMLElement).dataset.pad!, x, y, width, height };
        }),
      );
      // Up to four stand in one column over the width there is, four leave 25 px of it to the slim "+".
      const wide = count > 4 ? 63 : [0, 63, 88, 131][columns] - (count === 4 ? 25 : 0);
      expect(cells.every((cell) => cell.width === wide && cell.height === 21), JSON.stringify(cells)).toBe(true);
      expect(new Set(cells.map((cell) => cell.x)).size).toBe(count === 0 ? 0 : count > 4 ? 2 : 1);
      for (const cell of cells) expect(cell.y, `${cell.letter} stands in its row`).toBe(cells['ABCDEFGH'.indexOf(cell.letter) % 4].y);
      const deck = (await deckOf(page, id).boundingBox())!;
      if (count) expect(cells[0].y - deck.y).toBe(8);
      await expect(deckOf(page, id).getByText('No hotcues')).toHaveCount(0);
      // A deck without a hot cue has no "+".
      if (count === 8 || count === 0) await expect(addCue(page, id)).toHaveCount(0);
      else await expect(addCue(page, id)).toBeEnabled();
    }
    await expect(deckOf(page, 'b').getByText('Drop', { exact: true })).toHaveCount(columns === 3 && onB === 3 ? 1 : 0);
    await shot(page, `cues-${onA}-${onB}`);
  });
}

interface Watched {
  /** Where the waves of A and B start, once per change. */
  lefts: [number, number][];
  /** The four waves in each frame that shows them at another width. */
  resized: { stale: number; blank: number; headless: number }[];
  /** Times deck A showed. */
  times: string[];
}

/**
 * Watches the waves until `stopWatching`. The size observer runs after the app's own (made earlier) and right before the
 * frame is shown, so it sees what the eye gets: `stale` waves are painted for another width, `blank` ones have no
 * wave, `headless` zoom lanes no playhead in their centre.
 */
const watchWaves = (page: Page) =>
  page.evaluate(() => {
    const seen: Watched = { lefts: [], resized: [], times: [] };
    const decks = ['a', 'b'].map((id) => document.querySelector(`[data-drop-deck="${id}"]`)!);
    const canvases = decks.flatMap((deck) => [...deck.querySelectorAll<HTMLCanvasElement>('[data-wave] .waveform-display__zoom')]);
    const copy = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    let first = true;
    const observer = new ResizeObserver(() => {
      if (first) return void (first = false);
      const frame = { stale: 0, blank: 0, headless: 0 };
      for (const canvas of canvases) {
        if (canvas.width !== Math.round(canvas.getBoundingClientRect().width * devicePixelRatio)) frame.stale += 1;
        copy.canvas.width = canvas.width;
        copy.canvas.height = canvas.height;
        copy.drawImage(canvas, 0, 0);
        const pixels = copy.getImageData(0, 0, canvas.width, canvas.height).data;
        let coloured = 0;
        for (let p = 0; p < pixels.length; p += 4 * 7) if (Math.max(pixels[p], pixels[p + 1], pixels[p + 2]) > 60) coloured += 1;
        if (coloured < 50) frame.blank += 1;
        const centre = Math.round(canvas.width / 2);
        const lit = (x: number) => pixels[(x + canvas.width * 6) * 4 + 1] > 150;
        if (canvas.closest('[data-wave="zoom"]') && ![centre - 1, centre].some(lit)) frame.headless += 1;
      }
      seen.resized.push(frame);
    });
    for (const canvas of canvases) observer.observe(canvas);
    const loop = () => {
      if ((window as any).__watched !== seen) return observer.disconnect();
      const [a, b] = decks.map((deck) => deck.querySelector('.ff-dwaves')!.getBoundingClientRect().left);
      const last = seen.lefts.at(-1);
      if (last?.[0] !== a || last?.[1] !== b) seen.lefts.push([a, b]);
      const time = decks[0].querySelector('.ff-dwaves__time b')!.textContent!;
      if (seen.times.at(-1) !== time) seen.times.push(time);
      requestAnimationFrame(loop);
    };
    (window as any).__watched = seen;
    requestAnimationFrame(loop);
  });
const stopWatching = (page: Page) =>
  page.evaluate(() => {
    const seen = (window as any).__watched as Watched;
    (window as any).__watched = null;
    return seen;
  });

const TRANSPORT = ['deck_play', 'deck_pause', 'deck_stop', 'deck_set_position'];
const transportCalls = async (smoke: Smoke) => (await Promise.all(TRANSPORT.map(async (cmd) => (await smoke.invokes(cmd)).length))).join();

for (const [border, before] of [['0 to 1', 0], ['3 to 4', 3]] as const) {
  test(`setting and deleting a hot cue across ${border} while playing moves both waves once, without a stale or blank frame`, async ({ smoke }) => {
    const { page } = smoke;
    await openWith(page, before, 0);
    const narrow = before ? 1 : 0;
    await expectSide(page, narrow);
    await expect(deckOf(page, 'a').getByRole('button', { name: 'Pause deck A' })).toBeVisible();
    await page.waitForTimeout(500);
    const calls = await transportCalls(smoke);
    for (const act of ['set', 'delete'] as const) {
      const from = act === 'set' ? narrow : narrow + 1;
      const to = act === 'set' ? narrow + 1 : narrow;
      await watchWaves(page);
      await page.waitForTimeout(200);
      // The first hot cue has no "+" to click: its key sets it.
      if (act === 'set') await (before ? addCue(page, 'a').click() : page.keyboard.press('n'));
      else await pads(page, 'a').last().click({ modifiers: ['Alt'] });
      await page.waitForTimeout(500);
      const { lefts, resized, times } = await stopWatching(page);
      expect(lefts, 'both decks move together and once').toEqual([[SIDE[from], SIDE[from]], [SIDE[to], SIDE[to]]]);
      expect(resized, 'one frame moves them, painted whole').toEqual([{ stale: 0, blank: 0, headless: 0 }]);
      expect(times.length, 'the deck plays on').toBeGreaterThan(2);
      await expectSide(page, to as Level);
    }
    expect(await transportCalls(smoke)).toBe(calls);
    await expect(deckOf(page, 'a').getByRole('button', { name: 'Pause deck A' })).toBeVisible();
  });
}

test('while hotswap tries tracks the waves only ever make room, and go back when it is switched off', async ({ smoke: { page } }) => {
  await storeCues(page, 6, 5);
  await storeCues(page, 7, 0);
  await storeCues(page, 8, 2);
  await openWith(page, 0, 0);
  await hotswap(page, 'b').click();
  await expectSide(page, 0);
  for (const [n, cues, columns] of [[6, 5, 3], [7, 0, 3], [8, 2, 3]] as const) {
    await rowByTitle(page, track(n)).locator('.ff-trow__cell--title').click();
    await page.waitForTimeout(SETTLED_MS);
    await expect(name(page, 'b')).toHaveText(track(n));
    await expect(pads(page, 'b')).toHaveCount(cues);
    await expectSide(page, columns);
  }
  await hotswap(page, 'b').click();
  await expectSide(page, 1);
});

test('the empty deck B is low and grey: two ovals, a lane with the playhead, letter, hotswap and what to do', async ({ smoke: { page } }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await storeCues(page, 3, 3);
  await loadByDoubleClick(page, track(3));
  await page.keyboard.press('Tab');
  await expect(pads(page, 'a')).toHaveCount(3);
  const b = (await deckOf(page, 'b').boundingBox())!;
  expect(b.height).toBe(76);
  for (const part of ['.ff-dside__cue', '.ff-dside__play']) {
    const oval = await box(page, 'b', part);
    expect(oval.width).toBe(SIDE[1] - 16);
    expect(oval.height).toBe(28);
  }
  await expect(deckOf(page, 'b').locator('[data-wave="overview"]')).toHaveCount(0);
  await expect(deckOf(page, 'b').getByText('No hotcues')).toHaveCount(0);
  await expect(name(page, 'b')).toHaveText('Drop a track');
  await expect(hotswap(page, 'b')).toBeEnabled();
  const mixer = page.locator('.ff-mixer');
  const bottomOf = async (selector: string) => {
    const at = (await mixer.locator(selector).last().boundingBox())!;
    return at.y + at.height;
  };
  expect(Math.abs((await bottomOf('.ff-mixer__half')) - (await bottomOf('.ff-xfade'))), 'knobs and crossfader end on one line').toBeLessThanOrEqual(1);
  const rail = (await mixer.boundingBox())!;
  expect(rail.y + rail.height - (await bottomOf('.ff-xfade'))).toBe(20);
  await shot(page, 'b-empty');
});

async function dragOver(page: Page, id: Id) {
  const row = (await rowByTitle(page, track(6)).locator('.ff-trow__cell--title').boundingBox())!;
  const deck = (await deckOf(page, id).boundingBox())!;
  await page.mouse.move(row.x + 20, row.y + row.height / 2);
  await page.mouse.down();
  await page.mouse.move(row.x + 40, row.y + row.height / 2 + 14, { steps: 4 });
  await page.mouse.move(deck.x + deck.width * 0.45, deck.y + 30, { steps: 10 });
}

test('a dragged track closes one outline around the deck, says what a drop does and dims the waves', async ({ smoke: { page } }) => {
  await loadByDoubleClick(page, track(3));
  await page.keyboard.press('Tab');
  const outline = (id: Id) =>
    deckOf(page, id).evaluate((el) => {
      const style = getComputedStyle(el, '::after');
      return { drawn: style.content !== 'none', width: parseFloat(style.width) + 2, height: parseFloat(style.height) + 2 };
    });
  const sizeOf = async (id: Id) => {
    const { width, height } = (await deckOf(page, id).boundingBox())!;
    return { width, height };
  };
  const dimmed = (id: Id) => deckOf(page, id).locator('.ff-dwaves__view').evaluate((el) => Number(getComputedStyle(el).opacity) < 1);

  await dragOver(page, 'b');
  await expect(name(page, 'b')).toHaveText('Release to load');
  expect((await outline('a')).drawn).toBe(false);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/drag-empty.png` });
  expect(await dimmed('b')).toBe(false);
  await page.mouse.up();
  await expect(name(page, 'b')).toHaveText(track(6));

  for (const id of ['a', 'b'] as const) {
    await dragOver(page, id);
    await expect(deckOf(page, id).getByText('Release to replace')).toBeVisible();
    await expect(name(page, id)).toHaveText(id === 'a' ? track(3) : track(6));
    const seen = await outline(id);
    const size = await sizeOf(id);
    expect(seen.drawn).toBe(true);
    expect(Math.abs(seen.width - size.width) + Math.abs(seen.height - size.height)).toBeLessThanOrEqual(4);
    expect(await dimmed(id)).toBe(true);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/drag-loaded-${id}.png` });
    await page.mouse.move(700, 12, { steps: 3 });
    await expect(deckOf(page, id).getByText('Release to replace')).toHaveCount(0);
    await page.mouse.up();
  }
});

for (const width of [1280, 1440]) {
  test(`long titles at ${width}: cut with dots, tools whole and in place, with the grid tools too`, async ({ smoke: { page } }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 900 });
    await openWith(page, 8, 8);
    await page.evaluate((text) => {
      for (const el of document.querySelectorAll('.ff-dtitle__name, .ff-dtitle__artist')) el.textContent = text;
    }, LONG_TITLE);
    const parts = (id: Id) =>
      deckOf(page, id)
        .locator('.ff-dwaves__line')
        .evaluate((line) => {
          const edge = line.getBoundingClientRect();
          const boxes = [...line.querySelectorAll('.ff-dtitle > *, .ff-tl > *')].filter((el) => getComputedStyle(el).display !== 'none').map((el) => el.getBoundingClientRect());
          return {
            inside: boxes.every((box) => box.left >= edge.left && box.right <= edge.right && box.width > 0),
            apart: boxes.every((box, i) => i === 0 || box.left >= boxes[i - 1].right),
          };
        });
    for (const id of ['a', 'b'] as const) expect(await parts(id)).toEqual({ inside: true, apart: true });
    const grid = await deckOf(page, 'b').getByRole('button', { name: 'Grid', exact: true }).boundingBox();
    await shot(page, `long-${width}`);
    await deckOf(page, 'b').getByRole('button', { name: 'Grid', exact: true }).click();
    const done = deckOf(page, 'b').getByRole('button', { name: 'Done', exact: true });
    expect(await done.boundingBox(), 'Done stands where Grid was').toEqual(grid);
    expect(await parts('b')).toEqual({ inside: true, apart: true });
    await expect(deckOf(page, 'b').locator('.ff-dtitle__artist'), 'beside the grid tools only the title, where both do not fit').toBeVisible({ visible: width > 1280 });
    await shot(page, `long-grid-${width}`);
    await done.click();
    await expect(deckOf(page, 'b').getByRole('button', { name: 'Grid', exact: true })).toBeVisible();
  });
}
