import { test, expect, type Page } from '@playwright/test';
import { fixtureAnalysis, largeFixtureState } from './fixture.ts';
import { installTauriMock } from './tauri-mock.ts';

async function openNarrow(page: Page) {
  await page.setViewportSize({ width: 900, height: 700 });
  await page.exposeFunction('__smokeAnalysis', (trackId: number) => fixtureAnalysis(trackId));
  await page.addInitScript(installTauriMock, largeFixtureState(60));
  await page.goto('/');
  await page.locator('[data-track-row]').first().waitFor();
}

test('a list scrolled sideways paints every column: rows and header are as wide as the columns', async ({ page }) => {
  await openNarrow(page);
  const scroller = page.locator('.ff-table__scroll').first();
  await scroller.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(20);

  const edges = await scroller.evaluate((el) => {
    const right = (n: Element) => n.getBoundingClientRect().right;
    const row = el.querySelector('[data-track-row]')!;
    const cells = row.querySelectorAll('.ff-trow__cell');
    const last = cells[cells.length - 1];
    const box = last.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return {
      row: right(row),
      lastCell: right(last),
      header: right(el.querySelector('.ff-colh')!),
      view: el.getBoundingClientRect().left + el.clientWidth,
      painted: !!hit && row.contains(hit),
    };
  });
  expect(edges.row).toBeGreaterThanOrEqual(edges.lastCell);
  expect(edges.row).toBeGreaterThanOrEqual(edges.view - 1);
  expect(edges.header).toBeCloseTo(edges.row, 0);
  expect(edges.painted, 'the last cell is painted, not clipped').toBe(true);
  await page.screenshot({ path: 'smoke/.results/sideways-scroll.png' });
});

test('a list that fits has no sideways scroll', async ({ page }) => {
  await openNarrow(page);
  await page.setViewportSize({ width: 2200, height: 700 });
  const spare = await page.locator('.ff-table__scroll').first().evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(spare).toBe(0);
});
