import type { Page } from '@playwright/test';
import { expect, rowByTitle, rows, test } from './app.ts';

const inspector = (page: Page) => page.locator('.ff-inspector');
const autoOpenSwitch = (page: Page) => page.getByRole('switch', { name: 'Open inspector when selecting a track' });

async function closeInspector(page: Page) {
  await rowByTitle(page, 'Smoke Track 01').click();
  await page.getByRole('button', { name: 'Close inspector' }).click();
  await expect(inspector(page)).toHaveCount(0);
}

async function openLibrarySettings(page: Page) {
  await page.keyboard.press('Control+,');
  await page.locator('.ff-settings-sheet__nav-item').filter({ hasText: 'Library' }).click();
}

test('selecting a track reopens a closed inspector', async ({ smoke: { page } }) => {
  await closeInspector(page);
  await rowByTitle(page, 'Smoke Track 02').click();
  await expect(inspector(page)).toBeVisible();
});

test('arrow key selection reopens a closed inspector', async ({ smoke: { page } }) => {
  await closeInspector(page);
  const list = page.getByRole('listbox', { name: 'Tracks' });
  for (let i = 0; i < 6 && !(await list.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press('F6');
  }
  await expect(list).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(rows(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(inspector(page)).toBeVisible();
});

test('with the setting off the inspector stays closed, and the setting survives a reload', async ({ smoke: { page } }) => {
  await closeInspector(page);
  await openLibrarySettings(page);
  await expect(autoOpenSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await autoOpenSwitch(page).click();
  await expect(autoOpenSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await expect(page.locator('.ff-settings-sheet__heading')).toHaveCount(0);

  await rowByTitle(page, 'Smoke Track 02').click();
  await expect(inspector(page)).toHaveCount(0);

  await page.reload();
  await rowByTitle(page, 'Smoke Track 03').click();
  await expect(inspector(page)).toHaveCount(0);
  await openLibrarySettings(page);
  await expect(autoOpenSwitch(page)).toHaveAttribute('aria-checked', 'false');
});

test('the inspector menu carries the same setting', async ({ smoke: { page } }) => {
  await rowByTitle(page, 'Smoke Track 01').click();
  await inspector(page).locator('.ff-inspector__fig-label').first().click({ button: 'right' });
  const toggle = page.getByRole('menuitemcheckbox', { name: 'Open when selecting a track' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await page.screenshot({ path: 'smoke/.results/inspector-menu.png' });
  await toggle.click();

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Close inspector' }).click();
  await rowByTitle(page, 'Smoke Track 02').click();
  await expect(inspector(page)).toHaveCount(0);
  await openLibrarySettings(page);
  await expect(autoOpenSwitch(page)).toHaveAttribute('aria-checked', 'false');
});

test('parts of the inspector with their own menu open only that one', async ({ smoke: { page } }) => {
  await rowByTitle(page, 'Smoke Track 01').click();
  await inspector(page).locator('button[title*="/"]').last().click({ button: 'right' });
  await expect(page.locator('.ff-menu')).toHaveCount(1);
  await expect(page.locator('.ff-menu')).not.toContainText('Open when selecting a track');
});

test.describe('as installed', () => {
  test.use({ inspectorFollows: false });

  test('picking and playing tracks leaves the inspector closed; the track menu and the shortcut open it', async ({ smoke: { page } }) => {
    await rowByTitle(page, 'Smoke Track 01').click();
    await rowByTitle(page, 'Smoke Track 02').dblclick();
    await expect(page.locator('.ff-player-compact__meta-title')).toHaveText('Smoke Track 02');
    await expect(inspector(page)).toHaveCount(0);

    await rowByTitle(page, 'Smoke Track 02').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Show inspector' }).click();
    await expect(inspector(page)).toBeVisible();
    await page.keyboard.press('Control+i');
    await expect(inspector(page)).toHaveCount(0);
    await page.keyboard.press('Control+i');
    await expect(inspector(page)).toBeVisible();
    await openLibrarySettings(page);
    await expect(autoOpenSwitch(page)).toHaveAttribute('aria-checked', 'false');
  });
});
