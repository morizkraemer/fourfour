import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, sidebarPlaylist, test } from './app.ts';
import { SMOKE_STICKS_KEY } from './tauri-mock.ts';

const SHOTS = process.env.FF_SHOTS_DIR ?? resolve(homedir(), '.cache/b10-shots');
mkdirSync(SHOTS, { recursive: true });

const SANDISK = '/Volumes/SanDisk 32GB';
const BACKUP = '/Volumes/BACKUP 32GB';
const PANORAMA = '/Volumes/PANORAMA 8GB';

const stickRow = (page: Page, path: string) => page.locator(`[data-drop-stick-path="${path}"][data-drop-surface="row"]`);
const view = (page: Page) => page.locator('.ff-browse__slot--table [data-stick-view]');
const inspector = (page: Page) => page.locator('[data-stick-inspector]');
const stickStatus = (page: Page, path: string) => stickRow(page, path).locator('[data-stick-status]');
const problem = (page: Page) => page.locator('[data-stick-problem]');
const trackRows = (page: Page) => view(page).locator('[data-stick-track]');
const trackTitles = (page: Page) => trackRows(page).locator('.ff-stickview__t').allTextContents();
const strip = (page: Page) => page.locator('[data-put-strip]');
const listRow = (page: Page, name: string) => view(page).locator('.ff-stickview__row').filter({ hasText: name });
const keepBox = (scope: Locator) => scope.getByRole('checkbox', { name: 'Keep updated' });
const keepLabel = (scope: Locator) => scope.locator('[data-keep-updated]');

async function withSticks(page: Page, width = 1440, height = 900) {
  await page.setViewportSize({ width, height });
  await page.evaluate((key) => {
    localStorage.setItem(key, '1');
    localStorage.setItem('fourfour.organize.expanded', 'false');
  }, SMOKE_STICKS_KEY);
  await page.goto('/?exp=stick-layout:0');
  await page.locator('[data-track-row]').first().waitFor();
  await expect(stickRow(page, SANDISK)).toBeVisible();
}

async function openStick(page: Page, path: string) {
  await stickRow(page, path).locator('.ff-sbrow__label').click();
  await expect(view(page)).toHaveAttribute('data-stick-view', path);
}

async function drag(page: Page, from: Locator, to: () => Locator, during?: () => Promise<void>) {
  const a = (await from.boundingBox())!;
  await page.mouse.move(a.x + 20, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 40, a.y + a.height / 2 + 10, { steps: 4 });
  const b = (await to().boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await during?.();
  await page.mouse.up();
}

async function shot(page: Page, name: string, target?: Locator) {
  await (target ?? page).screenshot({ path: `${SHOTS}/${name}.png` });
}

test('stick on the left: info in the inspector, playlists with the Keep updated box, stick-only group', async ({ smoke: { page } }) => {
  await withSticks(page);
  await openStick(page, SANDISK);
  await expect(page.locator('[data-stick-header]')).toHaveCount(0);
  await expect(inspector(page)).toHaveCount(1);
  await expect(inspector(page)).toContainText('SanDisk 32GB');
  await expect(inspector(page).locator('[data-fig="free"]')).toContainText('22.2 GB');
  await expect(inspector(page).locator('[data-stick-capacity]')).toContainText('7.6 GB used of 29.8 GB');
  await expect(inspector(page).locator('[data-stick-status]')).toHaveAttribute('data-stick-status', 'pending');
  await expect(inspector(page).locator('[data-stick-detail]')).toHaveText('2 to remove. Written on the next sync.');
  await expect(keepBox(listRow(page, 'Peak Time'))).toBeChecked();
  await expect(page.locator('[data-only-on-stick]')).toBeVisible();
  await expect(view(page).locator('[data-stick-row="foreign"]')).toHaveCount(2);
  await expect(strip(page)).toHaveCount(0);
  await shot(page, '01-stick-left-full');
  await page.setViewportSize({ width: 390 * 2, height: 844 });
  await shot(page, '01b-stick-left-half-width');
});

test('panel closed: a playlist goes on the stick through the Put on stick strip', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  await openStick(page, SANDISK);
  await drag(page, sidebarPlaylist(page, 'Warmup'), () => strip(page), async () => {
    await expect(strip(page)).toContainText('Put on SanDisk 32GB · Keep updated');
    await shot(page, '02-put-strip-hover');
  });
  expect(await smoke.invokes('stick_add_playlists')).toEqual([{ path: SANDISK, playlistIds: [2] }]);
  await expect(keepBox(listRow(page, 'Warmup'))).toBeChecked();
  await expect(strip(page)).toHaveCount(0);
});

test('panel closed: dropping on the stick view itself does nothing', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  await openStick(page, SANDISK);
  await drag(page, sidebarPlaylist(page, 'Warmup'), () => view(page).locator('[data-only-on-stick]'), async () => {
    await expect(strip(page)).toBeVisible();
    await expect(strip(page)).toHaveText('Put on SanDisk 32GB');
  });
  expect(await smoke.invokes('stick_add_playlists')).toEqual([]);
});

test('copy a playlist to another stick: Keep updated stays on', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  await openStick(page, SANDISK);
  await drag(page, listRow(page, 'Peak Time'), () => stickRow(page, BACKUP), async () => {
    await expect(page.locator('.ff-stickdroptip')).toHaveText('Copy to BACKUP 32GB · Keep updated');
    await shot(page, '03-copy-to-other-stick');
  });
  expect(await smoke.invokes('stick_add_playlists')).toEqual([{ path: BACKUP, playlistIds: [1] }]);
  expect(await smoke.invokes('stick_set_keep_updated')).toEqual([]);
  await openStick(page, BACKUP);
  await expect(keepBox(listRow(page, 'Peak Time'))).toBeChecked();
  await expect(listRow(page, 'Peak Time')).not.toContainText('as of');
});

test('stick playlist: Keep updated box, off shows the date without moving the box', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  await openStick(page, SANDISK);
  await listRow(page, 'Peak Time').click();
  const head = page.locator('[data-stick-playlist-header]');
  await expect(head).toContainText('SanDisk 32GB');
  await expect(head).toContainText('Peak Time');
  const toggle = keepBox(head);
  await expect(toggle).toBeChecked();
  await expect(head.locator('[data-keep-note]')).not.toContainText('as of');
  const before = await head.locator('[data-keep-updated]').boundingBox();
  await shot(page, '04-stick-playlist-keep-updated-on');
  await keepLabel(head).click();
  await expect(toggle).not.toBeChecked();
  await expect(head.locator('[data-keep-note]')).toContainText('as of');
  expect(await smoke.invokes('stick_set_keep_updated')).toEqual([{ path: SANDISK, playlistId: 1, keepUpdated: false }]);
  const after = await head.locator('[data-keep-updated]').boundingBox();
  expect(after?.x).toBe(before?.x);
  await expect(stickStatus(page, SANDISK)).toHaveAttribute('data-stick-status', 'pending');
  await keepLabel(head).click();
  await expect(toggle).toBeChecked();
  await expect(stickStatus(page, SANDISK)).toHaveAttribute('data-stick-status', 'pending');
  await expect(head.locator('[data-keep-note]')).not.toContainText('as of');
  await shot(page, '05-stick-playlist-keep-updated-off');
  await keepLabel(head).click();
  await head.getByRole('button', { name: 'SanDisk 32GB' }).click();
  await expect(keepBox(listRow(page, 'Peak Time'))).not.toBeChecked();
  await expect(listRow(page, 'Peak Time')).toContainText('as of');
  await keepLabel(listRow(page, 'Peak Time')).click();
  await expect(keepBox(listRow(page, 'Peak Time'))).toBeChecked();
  await expect(view(page)).toHaveAttribute('data-stick-view', SANDISK);
  await expect(page.locator('[data-stick-playlist-header]')).toHaveCount(0);
});

test('engine without Keep updated: plain text instead of a box that cannot move', async ({ smoke }) => {
  const { page } = smoke;
  await page.evaluate(() => localStorage.setItem('smoke.sticks.oldEngine', '1'));
  await withSticks(page);
  await openStick(page, SANDISK);
  await listRow(page, 'Peak Time').click();
  const head = page.locator('[data-stick-playlist-header]');
  await expect(head.locator('[data-keep-updated]')).toHaveCount(0);
  await expect(head.locator('[data-keep-updated-fixed]')).toHaveText('Follows your library');
  await trackRows(page).first().click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Remove from playlist' })).toBeDisabled();
});

test('status dots: none when in sync, amber when changes wait, red when it will not fit', async ({ smoke: { page } }) => {
  await withSticks(page);
  await expect(stickStatus(page, SANDISK)).toHaveAttribute('data-stick-status', 'pending');
  await expect(stickStatus(page, PANORAMA)).toHaveAttribute('data-stick-status', 'wont-fit');
  await expect(stickStatus(page, BACKUP)).toHaveAttribute('data-stick-status', 'idle');
  await expect(stickStatus(page, BACKUP).locator('[data-stick-dot]')).toHaveCount(0);
  await expect(stickStatus(page, SANDISK).locator('[data-stick-dot]')).toHaveAttribute('data-stick-dot', 'waiting');
  await expect(stickStatus(page, PANORAMA).locator('[data-stick-dot]')).toHaveAttribute('data-stick-dot', 'problem');
  await openStick(page, BACKUP);
  await expect(stickStatus(page, BACKUP).locator('[data-stick-dot]')).toHaveCount(0);
  await shot(page, '10-sidebar-status-dots', page.locator('.ff-sidebar__bottom'));
});

test('top bar pill shows only a stick that needs attention and opens its inspector', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  const chip = page.locator('[data-stick-chip]');
  await expect(chip).toHaveAttribute('data-stick-chip', 'wont-fit');
  await expect(chip).toContainText('PANORAMA 8GB');
  await expect(chip).not.toContainText('Too much');
  await expect(chip).toHaveAttribute('title', /Too much/);
  await chip.click();
  await expect(problem(page)).toHaveAttribute('data-stick-problem', 'wont-fit');
  await page.getByRole('button', { name: 'Show stick' }).click();
  await expect(problem(page)).toHaveCount(0);
  await expect(inspector(page)).toHaveAttribute('data-stick-inspector', PANORAMA);
  await inspector(page).locator('[data-stick-problem-open]').click();
  await expect(problem(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show stick' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await stickRow(page, PANORAMA).click({ button: 'right' });
  await smoke.answerDialogs(true);
  await page.getByRole('menuitem', { name: 'Eject' }).click();
  await expect(chip).toHaveAttribute('data-stick-chip', 'pending');
  await expect(chip).toContainText('SanDisk 32GB');
  await expect(chip).not.toContainText('waiting');
  await expect(chip).toHaveAttribute('title', /2 changes waiting/);
  await openStick(page, SANDISK);
  await inspector(page).getByRole('button', { name: 'Sync now' }).click();
  await page.getByRole('button', { name: 'Sync', exact: true }).last().click();
  await expect(inspector(page).locator('[data-stick-status]')).toHaveAttribute('data-stick-status', 'idle');
  await expect(chip).toHaveCount(0);
});

test('a stick problem is one warning symbol; clicking it says what is wrong and what to do', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  const warning = stickStatus(page, PANORAMA);
  await expect(warning).toHaveAttribute('data-stick-status', 'wont-fit');
  expect(await warning.evaluate((el) => el.tagName)).toBe('BUTTON');
  await warning.click();
  await expect(page.locator('[data-stick-view]')).toHaveCount(0);
  await expect(page.locator('[data-stick-problem-title]')).toHaveText('Too much for PANORAMA 8GB');
  await expect(problem(page)).toContainText('too much: the new tracks need');
  await expect(problem(page)).toContainText('Take a playlist off, or free up space.');
  await shot(page, '11-stick-problem-popover');
  await problem(page).locator('[data-stick-problem-playlist="1"]').getByRole('button', { name: 'Take off' }).click();
  expect(await smoke.invokes('stick_remove_playlists')).toEqual([{ path: PANORAMA, playlistIds: [1] }]);
  await expect(problem(page)).toHaveCount(0);
  await expect(stickStatus(page, PANORAMA)).toHaveAttribute('data-stick-status', 'pending');
});

test('a failed sync shows the warning with the error and a retry', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  await openStick(page, BACKUP);
  await drag(page, sidebarPlaylist(page, 'Warmup'), () => strip(page));
  await page.evaluate(() => ((window as unknown as { __smokeFailSync: string | null }).__smokeFailSync = 'Cannot open /Volumes/BACKUP 32GB: gone'));
  await inspector(page).getByRole('button', { name: 'Sync now' }).click();
  await expect(stickStatus(page, BACKUP)).toHaveAttribute('data-stick-status', 'error');
  await inspector(page).locator('[data-stick-problem-open]').click();
  await expect(problem(page)).toHaveAttribute('data-stick-problem', 'error');
  await expect(page.locator('[data-stick-problem-title]')).toHaveText('Sync to BACKUP 32GB failed');
  await page.evaluate(() => ((window as unknown as { __smokeFailSync: string | null }).__smokeFailSync = null));
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(problem(page)).toHaveCount(0);
  await expect(stickStatus(page, BACKUP)).toHaveAttribute('data-stick-status', 'idle');
  expect(await smoke.invokes('sync_usb_many')).toHaveLength(2);
});

test('All tracks on a stick: remove from stick and show in library from the row menu', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  await openStick(page, SANDISK);
  await view(page).locator('[data-stick-row="all"]').click();
  await expect(trackRows(page)).toHaveCount(2);
  await expect(view(page).locator('[data-stick-edit-hint]')).toContainText('It stays in your library');
  await trackRows(page).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove from stick' }).click();
  expect(await smoke.invokes('stick_remove_tracks')).toEqual([{ path: SANDISK, trackIds: [7] }]);
  await expect(trackRows(page)).toHaveCount(1);
  await trackRows(page).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Show in library' }).click();
  await expect(page.locator('[data-track-row]').first()).toBeVisible();
  await expect(page.locator('.ff-gheader__title')).toHaveText('All Tracks');
});

test('playlist on a stick: removing a track keeps the stick list apart from the library', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  await openStick(page, SANDISK);
  await listRow(page, 'Peak Time').click();
  expect(await trackTitles(page)).toEqual(['Smoke Track 01', 'Smoke Track 02', 'Smoke Track 03']);
  await trackRows(page).nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove from playlist' }).click();
  expect(await smoke.invokes('stick_set_playlist_tracks')).toEqual([{ path: SANDISK, playlistId: 1, trackIds: [1, 3] }]);
  expect(await trackTitles(page)).toEqual(['Smoke Track 01', 'Smoke Track 03']);
  await expect(page.locator('[data-stick-notice]')).toContainText('Your library did not change');
  const toggle = keepBox(page.locator('[data-stick-playlist-header]'));
  await expect(toggle).not.toBeChecked();
  await expect(sidebarPlaylist(page, 'Peak Time').locator('.ff-sbrow__count')).toHaveText('3');
  await inspector(page).getByRole('button', { name: 'Sync now' }).click();
  await page.getByRole('button', { name: 'Sync', exact: true }).last().click();
  const [call] = await smoke.invokes('sync_usb_many');
  expect(call.targets[0].selection.kept).toEqual([{ playlist_id: 1, track_ids: [1, 3] }]);
  await expect(stickStatus(page, SANDISK)).toHaveAttribute('data-stick-status', 'idle');
  await keepLabel(page.locator('[data-stick-playlist-header]')).click();
  await expect(toggle).toBeChecked();
  expect(await trackTitles(page)).toEqual(['Smoke Track 01', 'Smoke Track 02', 'Smoke Track 03']);
  await expect(stickStatus(page, SANDISK)).toHaveAttribute('data-stick-status', 'pending');
});

test('playlist on a stick: drag a track to reorder it on the stick only', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  await openStick(page, SANDISK);
  await listRow(page, 'Peak Time').click();
  const from = (await trackRows(page).nth(2).boundingBox())!;
  const to = (await trackRows(page).nth(0).boundingBox())!;
  await page.mouse.move(from.x + 120, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 126, from.y, { steps: 4 });
  await page.mouse.move(to.x + 126, to.y + 3, { steps: 8 });
  await expect(page.locator('[data-stick-dropline]')).toBeVisible();
  await expect(page.locator('[data-stick-reorder-ghost]')).toHaveText('Move 1 track');
  await page.mouse.up();
  expect(await smoke.invokes('stick_set_playlist_tracks')).toEqual([{ path: SANDISK, playlistId: 1, trackIds: [3, 1, 2] }]);
  expect(await trackTitles(page)).toEqual(['Smoke Track 03', 'Smoke Track 01', 'Smoke Track 02']);
  await expect(page.locator('[data-stick-dropline]')).toHaveCount(0);
});

test('sync asks when tracks come off the stick', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  await openStick(page, SANDISK);
  await inspector(page).getByRole('button', { name: 'Sync now' }).click();
  const plan = page.locator('[data-stick-plan]');
  await expect(plan.locator('[data-plan-remove]')).toContainText('2 tracks come off the stick');
  await expect(plan.locator('[data-plan-foreign]')).toContainText('2 tracks put there by other apps');
  await shot(page, '06-removal-ask');
  expect(await smoke.invokes('sync_usb_many')).toEqual([]);
  await page.getByRole('button', { name: 'Sync', exact: true }).last().click();
  await expect(inspector(page).locator('[data-stick-status]')).toContainText('Safe to eject');
  expect(await smoke.invokes('sync_usb_many')).toHaveLength(1);
});

test("sync stops when it won't fit", async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  await openStick(page, PANORAMA);
  await expect(inspector(page).locator('[data-stick-problem-open]')).toContainText('Too much for this stick');
  await inspector(page).getByRole('button', { name: 'Sync now' }).click();
  await expect(page.locator('[data-plan-wontfit]')).toContainText('Nothing was written');
  await expect(page.getByText("Won't fit on PANORAMA 8GB")).toBeVisible();
  await shot(page, '07-wont-fit');
  await page.getByRole('button', { name: 'OK' }).click();
  expect(await smoke.invokes('sync_usb_many')).toEqual([]);
});

test('stick in the side panel: a plain list with no info header, drop label on the board', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page, 1280, 800);
  await stickRow(page, BACKUP).hover();
  await stickRow(page, BACKUP).locator('.ff-sbrow__action').click();
  const board = page.locator('[data-stick-board]');
  await expect(board.locator('[data-stick-list]')).toBeVisible();
  await expect(board.locator('[data-stick-row="all"]')).toContainText('All tracks');
  await expect(board.getByRole('button', { name: /Sync|Eject/ })).toHaveCount(0);
  await expect(board.locator('[data-stick-panel-status]')).toHaveText('In sync');
  await expect(board).not.toContainText('GB');
  await shot(page, '08-panel-stick-1280', page.locator('.ff-organize--expanded'));
  await drag(page, sidebarPlaylist(page, 'Peak Time'), () => board, async () => {
    await expect(board.locator('[data-drop-label]')).toHaveText('Put on BACKUP 32GB · Keep updated');
    await shot(page, '09-panel-drop-label');
  });
  expect(await smoke.invokes('stick_add_playlists')).toEqual([{ path: BACKUP, playlistIds: [1] }]);
});

test('a track in the stick view plays from its file on the stick, or from the library when the stick has no copy', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  await openStick(page, SANDISK);
  await view(page).locator('[data-stick-row="all"]').click();
  const track = (id: number) => view(page).locator(`[data-stick-track="${id}"]`);
  await track(7).dblclick();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect(page.locator('.ff-player-compact__meta-title')).toHaveText('Smoke Track 07');
  await expect.poll(async () => (await smoke.invokes('playback_play')).at(-1)?.path).toBe(`${SANDISK}/Contents/Four Tet/Smoke Track 07.mp3`);
  await page.evaluate((path) => (window as any).__smokeSticks[path].written.splice(0), SANDISK);
  await track(8).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.ff-player-compact__meta-title')).toHaveText('Smoke Track 08');
  await expect.poll(async () => (await smoke.invokes('playback_play')).at(-1)?.path).toBe('/Music/smoke/Smoke Track 08.mp3');
});

test('stick tracks drag into a library playlist and into the library; stick-only tracks are copied in', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  await openStick(page, SANDISK);
  await listRow(page, 'Peak Time').click();
  const first = trackRows(page).first();
  const target = sidebarPlaylist(page, 'Warmup');
  const countBefore = Number(await target.locator('.ff-sbrow__count').textContent());
  await dragTo(page, first, target);
  await expect(page.locator('[data-stick-notice]')).toContainText('Added 1 track to Warmup');
  await expect(sidebarPlaylist(page, 'Warmup').locator('.ff-sbrow__count')).toHaveText(String(countBefore + 1));
  await dragTo(page, first, page.locator('[data-drop-library]'));
  await expect(page.locator('[data-stick-notice]')).toContainText('Already in your library');
  expect(await smoke.invokes('import_stick_tracks')).toEqual([]);

  await page.locator('[data-stick-playlist-header]').getByRole('button', { name: 'SanDisk 32GB' }).click();
  await listRow(page, 'RB Warmup Edits').click();
  expect(await trackTitles(page)).toEqual(['Innerbloom (Edit)', 'Sun Rising Up', 'Drift']);
  await trackRows(page).nth(0).click();
  await trackRows(page).nth(2).click({ modifiers: ['Shift'] });
  await dragTo(page, trackRows(page).nth(1), sidebarPlaylist(page, 'Peak Time'));
  expect(await smoke.invokes('import_stick_tracks')).toEqual([
    {
      path: SANDISK,
      usbPaths: ['/Contents/RUFUS DU SOL/Innerbloom (Edit).mp3', '/Contents/Bedouin/Sun Rising Up.mp3', '/Contents/Bicep/Drift.mp3'],
      playlistId: 1,
    },
  ]);
  await expect(page.locator('[data-stick-notice]')).toHaveText('2 tracks copied into your library · 1 already in your library · 3 added to Peak Time.');
});

async function dragTo(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 4);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  await expect(to).toHaveClass(/drag-over/);
  await page.mouse.up();
}

async function withConcept(page: Page, letter: 'a' | 'b' | 'c') {
  await withSticks(page);
  await page.goto(`/?exp=stick-keep:${letter}`);
  await page.locator('[data-track-row]').first().waitFor();
  await openStick(page, SANDISK);
}

const menuItem = (page: Page, label: string) => page.locator('.ff-menu__item').filter({ hasText: label });
const section = (page: Page, key: 'kept' | 'copied') => view(page).locator(`[data-keep-section="${key}"]`);

test('concept A: two sections, a playlist moves by row menu and by drag, nothing leaves the stick', async ({ smoke }) => {
  const { page } = smoke;
  await withConcept(page, 'a');
  await expect(view(page).locator('[data-keep-updated]')).toHaveCount(0);
  const kept = section(page, 'kept').locator('[data-stick-row="playlist"]');
  const copied = section(page, 'copied').locator('[data-stick-row="playlist"]');
  const total = await kept.count();
  await expect(copied).toHaveCount(0);
  await kept.filter({ hasText: 'Peak Time' }).click({ button: 'right' });
  await menuItem(page, 'Move to Copied once').click();
  await expect(copied).toHaveCount(1);
  await expect(copied.first()).toContainText('Peak Time');
  await expect(copied.first()).toContainText('as of');
  await expect(kept).toHaveCount(total - 1);
  expect(await smoke.invokes('stick_set_keep_updated')).toEqual([{ path: SANDISK, playlistId: 1, keepUpdated: false }]);
  await drag(page, copied.first(), () => section(page, 'kept').locator('.ff-stickview__group'));
  await expect(copied).toHaveCount(0);
  await expect(kept).toHaveCount(total);
  expect((await smoke.invokes('stick_set_keep_updated')).at(-1)).toEqual({ path: SANDISK, playlistId: 1, keepUpdated: true });
  expect(await smoke.invokes('stick_remove_playlists')).toEqual([]);
  await expect(page.locator('[data-stick-playlist-header]')).toHaveCount(0);
});

test('concept B: Auto-update switch on the row, off shows the date, the x still takes it off', async ({ smoke }) => {
  const { page } = smoke;
  await withConcept(page, 'b');
  const row = listRow(page, 'Peak Time');
  const auto = row.getByRole('switch', { name: 'Auto-update' });
  await expect(auto).toHaveAttribute('aria-checked', 'true');
  await auto.click();
  await expect(auto).toHaveAttribute('aria-checked', 'false');
  await expect(row).toContainText('as of');
  expect(await smoke.invokes('stick_set_keep_updated')).toEqual([{ path: SANDISK, playlistId: 1, keepUpdated: false }]);
  expect(await smoke.invokes('stick_remove_playlists')).toEqual([]);
  await expect(page.locator('[data-stick-playlist-header]')).toHaveCount(0);
  await row.hover();
  await row.getByRole('button', { name: 'Take Peak Time off this stick' }).click();
  await expect(listRow(page, 'Peak Time')).toHaveCount(0);
});

test('concept C: the status opens a two-way choice, also in the opened playlist', async ({ smoke }) => {
  const { page } = smoke;
  await withConcept(page, 'c');
  const row = listRow(page, 'Peak Time');
  await row.locator('[data-keep-mode]').click();
  await menuItem(page, 'Copied once').click();
  await expect(row).toContainText('as of');
  expect(await smoke.invokes('stick_set_keep_updated')).toEqual([{ path: SANDISK, playlistId: 1, keepUpdated: false }]);
  expect(await smoke.invokes('stick_remove_playlists')).toEqual([]);
  await row.click();
  const head = page.locator('[data-stick-playlist-header]');
  await expect(head.locator('[data-keep-mode]')).toContainText('Copied once');
  await head.locator('[data-keep-mode]').click();
  await menuItem(page, 'Kept up to date').click();
  await expect(head.locator('[data-keep-mode]')).toContainText('Kept up to date');
  await expect(head.locator('[data-keep-note]')).not.toContainText('as of');
});

test('concepts in a narrow docked panel: the row-end x stays clickable', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  await page.evaluate(() => localStorage.setItem('fourfour.organize.width', '260'));
  for (const letter of ['a', 'b', 'c']) {
    await page.goto(`/?exp=stick-keep:${letter}`);
    await page.locator('[data-track-row]').first().waitFor();
    await stickRow(page, SANDISK).hover();
    await stickRow(page, SANDISK).locator('.ff-sbrow__action').click();
    const panel = page.locator('.ff-organize--expanded');
    const rows = panel.locator('[data-stick-row="playlist"]');
    await expect(rows.first()).toBeVisible();
    const before = await rows.count();
    expect(await panel.locator('[data-stick-list]').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await rows.first().hover();
    await rows.first().locator('.ff-stickview__x').click();
    await expect(rows).toHaveCount(before - 1);
    await page.keyboard.press('Shift+Tab');
  }
});

for (const layout of [1, 2]) {
  test(`stick layout ${layout}: flat list, pause and resume from the row menu, nothing leaves the stick`, async ({ smoke }) => {
    const { page } = smoke;
    await withSticks(page);
    await page.goto(`/?exp=stick-layout:${layout}`);
    await page.locator('[data-track-row]').first().waitFor();
    await openStick(page, SANDISK);
    const list = view(page).locator(`[data-stick-layout="${layout}"]`);
    await expect(list).toBeVisible();
    await expect(view(page).locator('[data-keep-updated]')).toHaveCount(0);
    await expect(inspector(page)).toHaveCount(layout === 1 ? 1 : 0);
    await expect(view(page).locator('[data-stick-summary]')).toHaveCount(layout === 1 ? 0 : 2);
    const row = list.locator('[data-stick-row="playlist"]').filter({ hasText: 'Peak Time' });
    const total = await list.locator('[data-stick-row="playlist"]').count();
    await row.click({ button: 'right' });
    await menuItem(page, 'Pause updates').click();
    await expect(row.locator('[data-row-note]')).toContainText('paused');
    expect(await smoke.invokes('stick_set_keep_updated')).toEqual([{ path: SANDISK, playlistId: 1, keepUpdated: false }]);
    await row.click({ button: 'right' });
    await menuItem(page, 'Resume updates').click();
    await expect(row.locator('[data-row-note]').filter({ hasText: 'paused' })).toHaveCount(0);
    await expect(list.locator('[data-stick-row="playlist"]')).toHaveCount(total);
    expect(await smoke.invokes('stick_remove_playlists')).toEqual([]);
  });
}

test('stick layouts in a narrow docked panel: summary shown, no sideways scroll, the row-end x works', async ({ smoke }) => {
  const { page } = smoke;
  await withSticks(page);
  await page.evaluate(() => localStorage.setItem('fourfour.organize.width', '260'));
  for (const layout of [1, 2]) {
    await page.goto(`/?exp=stick-layout:${layout}`);
    await page.locator('[data-track-row]').first().waitFor();
    await stickRow(page, SANDISK).hover();
    await stickRow(page, SANDISK).locator('.ff-sbrow__action').click();
    const panel = page.locator('.ff-organize--expanded');
    const rows = panel.locator('[data-stick-row="playlist"]');
    await expect(rows.first()).toBeVisible();
    await expect(panel.locator('[data-stick-capacity]')).toBeVisible();
    const before = await rows.count();
    expect(await panel.locator('[data-stick-list]').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await rows.first().hover();
    await rows.first().locator('.ff-stickview__x').click();
    await expect(rows).toHaveCount(before - 1);
    await page.keyboard.press('Shift+Tab');
  }
});
