import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import type { LoadedState, TrackInfo } from '../src/services/tauri.svelte.ts';
import { mockAnalysisData } from '../src/mocks/analysis.ts';
import { installTauriMock, type SmokeStick, type SmokeWindow } from './tauri-mock.ts';

const OUT = process.env.FF_STICK_SHOTS;

const TRACKS: [string, string, string, string, number, string][] = [
  ['Glue', 'Bicep', 'Bicep', 'Breakbeat', 130, '8A'],
  ['Opal (Four Tet Remix)', 'Bicep', 'Opal', 'Breakbeat', 128, '5A'],
  ['Kid Cudi (Baby)', 'Solomun', 'Nobody Is Not Loved', 'Melodic House', 122, '4A'],
  ['Home', 'Solomun', 'Nobody Is Not Loved', 'Melodic House', 120, '9A'],
  ['Breathe', 'Ben Böhmer', 'Breathing', 'Melodic House', 122, '6A'],
  ['Beyond Beliefs', 'Ben Böhmer', 'Begin Again', 'Melodic House', 124, '11B'],
  ['Baby', 'Four Tet', 'Sixteen Oceans', 'House', 127, '10A'],
  ['Teenage Birdsong', 'Four Tet', 'Sixteen Oceans', 'House', 125, '2B'],
  ['Gosh', 'Jamie xx', 'In Colour', 'UK Bass', 124, '1A'],
  ['Loud Places', 'Jamie xx', 'In Colour', 'UK Bass', 119, '7B'],
  ['Marea (We Lost Dancing)', 'Fred again..', 'Actual Life 2', 'House', 126, '3A'],
  ['Turn On The Lights again..', 'Fred again..', 'Turn On The Lights again..', 'House', 132, '12A'],
  ['Pick Up', 'DJ Koze', 'Knock Knock', 'House', 123, '4B'],
  ['Seeing Aliens', 'DJ Koze', 'Knock Knock', 'House', 118, '9B'],
  ['Inspector Norse', 'Todd Terje', "It's Album Time", 'Disco', 120, '8B'],
  ['Strandbar', 'Todd Terje', "It's Album Time", 'Disco', 122, '6B'],
  ['Cola', 'CamelPhat, Elderbrook', 'Dark Matter', 'Tech House', 124, '5B'],
  ['Panic Room', 'CamelPhat, Au/Ra', 'Dark Matter', 'Tech House', 124, '2A'],
  ['Renaissance', 'Tale Of Us', 'Endless', 'Melodic Techno', 123, '10B'],
  ['Monument', 'Tale Of Us', 'Afterlife Voyage', 'Melodic Techno', 124, '1B'],
  ['Ghost Voices', 'Virtual Self', 'Virtual Self', 'Trance', 134, '11A'],
  ['Xtal', 'Aphex Twin', 'Selected Ambient Works 85-92', 'Ambient Techno', 115, '3B'],
  ['Silhouettes', 'Floating Points', 'Elaenia', 'Electronica', 121, '7A'],
  ['LesAlpx', 'Floating Points', 'Crush', 'Breakbeat', 131, '12B'],
  ['Atlas', 'Bicep', 'Isles', 'Breakbeat', 132, '4A'],
  ['Sundown', 'Overmono', 'Good Lies', 'UK Bass', 134, '9A'],
  ['Is U', 'Overmono', 'Good Lies', 'UK Bass', 133, '2B'],
];

const NOT_ANALYSED_FROM = 24;

function track(i: number): TrackInfo {
  const [title, artist, album, genre, bpm, key] = TRACKS[i];
  return {
    id: i + 1,
    source_path: `/Music/${artist}/${album}/${title}.flac`,
    title,
    artist,
    album,
    genre,
    tempo: bpm * 100,
    key,
    duration_secs: 290 + ((i * 37) % 170),
    bitrate: 320,
    file_size: 11_400_000 + ((i * 2_713_000) % 9_000_000),
    has_artwork: false,
    has_cues: true,
    has_analysis: i < NOT_ANALYSED_FROM,
    analysis_pending: false,
  };
}

const STATE: LoadedState = {
  tracks: TRACKS.map((_, i) => track(i)),
  playlists: [
    { id: 1, name: 'Warmup', track_ids: [3, 4, 5, 13, 14, 23], parent_id: 0, is_folder: false },
    { id: 2, name: 'Peak Time', track_ids: [1, 2, 11, 12, 17, 18, 19, 24], parent_id: 0, is_folder: false },
    { id: 3, name: 'Closing', track_ids: [10, 15, 16, 22], parent_id: 0, is_folder: false },
    { id: 4, name: 'Pudel, Friday', track_ids: [7, 8, 9, 20, 21], parent_id: 0, is_folder: false },
    { id: 5, name: 'New this week', track_ids: [6, 25, 26, 27], parent_id: 0, is_folder: false },
  ],
};

const GB = 1_000_000_000;
const INTENSO = '/Volumes/INTENSO';
const MK_BLACK = '/Volumes/MK_BLACK';
const SANDISK = '/Volumes/SANDISK 8GB';
const KINGSTON = '/Volumes/KINGSTON';
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

function intenso(): SmokeStick {
  return {
    total: 31.9 * GB,
    free: 29.2 * GB,
    contents: { stick_id: 'stick-intenso', track_ids: [6, 9], playlist_ids: [1, 2], kept_as_is: [] },
    written: [6, 9, 3, 4, 5, 13, 14, 23, 1, 2, 11, 12, 17, 18, 19, 24],
    foreign: 0,
    playlists: [
      { id: 1, name: 'Warmup', track_count: 6 },
      { id: 2, name: 'Peak Time', track_count: 8 },
      { id: 9, name: 'Hamburg Oct 2023', track_count: 4, track_ids: [901, 902, 903, 904] },
    ],
    foreignTracks: [
      { id: 901, title: 'Innerbloom (Edit)', artist: 'RÜFÜS DU SOL', key: '2A', bpm: 122, duration: 372, usb_path: '/Contents/RUFUS DU SOL/Innerbloom (Edit).mp3' },
      { id: 902, title: 'Sun Rising Up', artist: 'Bedouin', key: '9A', bpm: 120, duration: 418, usb_path: '/Contents/Bedouin/Sun Rising Up.mp3' },
      { id: 903, title: 'Drift', artist: 'Bicep', key: '5B', bpm: 128, duration: 415, usb_path: '/Contents/Bicep/Drift.mp3' },
      { id: 904, title: 'Cirrus', artist: 'Bonobo', key: '11A', bpm: 123, duration: 352, usb_path: '/Contents/Bonobo/Cirrus.mp3' },
    ],
    last_sync: minutesAgo(2),
  };
}

function intensoMixed(): SmokeStick {
  return {
    ...intenso(),
    contents: {
      stick_id: 'stick-intenso',
      track_ids: [6, 9],
      playlist_ids: [1, 2, 4, 3, 5],
      kept_as_is: [
        { playlist_id: 3, as_of: '2026-11-23T12:00:00Z', track_ids: [10, 15, 16, 22] },
        { playlist_id: 5, as_of: '2026-11-18T12:00:00Z', track_ids: [6] },
      ],
    },
    written: [6, 9, 3, 4, 5, 13, 14, 23, 1, 2, 11, 12, 17, 18, 19, 7, 8, 20, 21, 10, 15, 16, 22],
  };
}

function mkBlack(): SmokeStick {
  return {
    total: 62.5 * GB,
    free: 41.3 * GB,
    contents: { stick_id: 'stick-mk', track_ids: [22], playlist_ids: [2, 4], kept_as_is: [] },
    written: [22, 1, 2, 11, 12, 17, 18, 19],
    foreign: 0,
    playlists: [{ id: 2, name: 'Peak Time', track_count: 7 }],
    last_sync: minutesAgo(60 * 26),
  };
}

function sandisk(): SmokeStick {
  return {
    total: 7.8 * GB,
    free: 41_000_000,
    contents: { stick_id: 'stick-sd', track_ids: [], playlist_ids: [2, 3], kept_as_is: [] },
    written: [10, 15, 16, 22],
    foreign: 0,
    playlists: [{ id: 3, name: 'Closing', track_count: 4 }],
    last_sync: minutesAgo(60 * 24 * 12),
  };
}

function kingston(): SmokeStick {
  return {
    total: 15.6 * GB,
    free: 9.4 * GB,
    contents: { stick_id: 'stick-kg', track_ids: [], playlist_ids: [5], kept_as_is: [] },
    written: [6],
    foreign: 0,
    playlists: [{ id: 5, name: 'New this week', track_count: 1 }],
    last_sync: minutesAgo(60 * 5),
  };
}

const test = base.extend<{ sticks: Record<string, SmokeStick>; query: string }>({
  sticks: [{}, { option: true }],
  query: ['', { option: true }],
  page: async ({ page, sticks, query }, use) => {
    await page.exposeFunction('__smokeAnalysis', (trackId: number) => {
      const t = STATE.tracks.find((x) => x.id === trackId)!;
      return mockAnalysisData(t.id, t.duration_secs, t.tempo, t.key);
    });
    await page.addInitScript(installTauriMock, STATE);
    await page.addInitScript((seed) => {
      (window as unknown as SmokeWindow).__smokeSticks = seed;
      if (!sessionStorage.getItem('shots.seeded')) {
        localStorage.setItem('fourfour.organize.expanded', 'false');
        sessionStorage.setItem('shots.seeded', '1');
      }
    }, sticks);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${query}`);
    await page.locator('[data-track-row]').first().waitFor();
    await use(page);
  },
});

test.use({ deviceScaleFactor: 2 });
test.skip(!OUT, 'set FF_STICK_SHOTS=<dir>');

const stickRow = (page: Page, path: string) => page.locator(`[data-drop-stick-path="${path}"][data-drop-surface="row"]`);
const sidebarSticks = (page: Page) => page.locator('.ff-sidebar__bottom');
const inspector = (page: Page) => page.locator('[data-stick-inspector]');
const topRight = (page: Page) => page.locator('.ff-gheader__right');
const view = (page: Page) => page.locator('.ff-browse__slot--table [data-stick-view]');

async function shot(target: Page | Locator, name: string) {
  mkdirSync(OUT!, { recursive: true });
  await target.screenshot({ path: join(OUT!, `${name}.png`) });
}

async function openStick(page: Page, path: string) {
  await stickRow(page, path).locator('.ff-sbrow__label').click();
  await expect(view(page)).toHaveAttribute('data-stick-view', path);
  await expect(inspector(page)).toBeVisible();
  await page.mouse.move(700, 600);
}

async function settled(page: Page, path: string, kind: string) {
  await expect(stickRow(page, path).locator('[data-stick-status]')).toHaveAttribute('data-stick-status', kind);
}

test.describe('calm: one stick, in sync', () => {
  test.use({ sticks: { [INTENSO]: intenso() } });

  test('top bar and sidebar stay quiet, inspector says in sync', async ({ page }) => {
    await settled(page, INTENSO, 'idle');
    await page.waitForTimeout(1200);
    await expect(page.locator('[data-stick-chip]')).toHaveCount(0);
    await shot(topRight(page), 'topbar-no-problem');
    await shot(sidebarSticks(page), 'sidebar-idle');
    await openStick(page, INTENSO);
    await shot(page, 'full-stick-in-sync');
    await shot(inspector(page), 'inspector-in-sync');
  });

  test('side panel is a plain list; stick left plus panel has one header', async ({ page }) => {
    await stickRow(page, INTENSO).hover();
    await stickRow(page, INTENSO).locator('.ff-sbrow__action').click();
    const panel = page.locator('.ff-organize--expanded');
    await expect(panel.locator('[data-stick-board]')).toBeVisible();
    await page.mouse.move(700, 600);
    await shot(page, 'full-library-plus-stick-panel');
    await shot(panel, 'panel-plain-list');
    await panel.locator('[data-stick-row="playlist"]').first().click();
    await expect(panel.locator('[data-stick-tracks]')).toBeVisible();
    await page.mouse.move(700, 600);
    await shot(panel, 'panel-playlist-tracks');
    await stickRow(page, INTENSO).locator('.ff-sbrow__label').click();
    await page.mouse.move(700, 600);
    await shot(page, 'full-stick-left-plus-panel');
  });

  test('keep updated boxes, picker cards, stick-only playlist rows, drag to library', async ({ page }) => {
    await openStick(page, INTENSO);
    await shot(view(page), 'list-keep-updated-boxes');
    await view(page).locator('[data-stick-row="playlist"]').first().click();
    const head = page.locator('[data-stick-playlist-header]');
    await expect(head).toBeVisible();
    await page.mouse.move(700, 600);
    await shot(head, 'header-keep-updated-on');
    await head.locator('[data-keep-updated]').click();
    await expect(head.locator('[data-keep-note]')).toContainText('as of');
    await page.mouse.move(700, 600);
    await shot(head, 'header-keep-updated-off');
    await head.getByRole('button', { name: 'INTENSO' }).click();
    await expect(view(page).locator('[data-row-note]').first()).toContainText('as of');
    await page.mouse.move(700, 600);
    await shot(view(page), 'list-keep-updated-mixed');
    await view(page).locator('[data-stick-row="playlist"]').first().locator('[data-keep-updated]').click();
    await expect(view(page).locator('[data-row-note]').first()).not.toContainText('as of');
    await view(page).locator('[data-stick-row="foreign"]').first().click();
    await expect(view(page).locator('[data-stick-track]')).toHaveCount(4);
    await page.mouse.move(700, 600);
    await shot(page, 'full-stick-only-playlist');
    const row = view(page).locator('[data-stick-track]').nth(1);
    const a = (await row.boundingBox())!;
    const target = page.locator('[data-drop-library]');
    const b = (await target.boundingBox())!;
    await page.mouse.move(a.x + 120, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + 130, a.y + a.height / 2 + 6);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 });
    await expect(target).toHaveClass(/drag-over/);
    await shot(page, 'full-stick-drag-to-library');
    await page.mouse.up();
    await expect(page.locator('[data-stick-notice]')).toBeVisible();
    await page.mouse.move(700, 600);
    await shot(view(page), 'after-import-notice');
    await stickRow(page, INTENSO).hover();
    await stickRow(page, INTENSO).locator('.ff-sbrow__action').click();
    const panel = page.locator('.ff-organize--expanded');
    await expect(panel.locator('[data-stick-board]')).toBeVisible();
    await page.mouse.move(700, 600);
    await shot(panel, 'panel-with-status-line');
    await panel.getByTitle('Back to destinations (Esc)').click();
    await expect(panel.locator('.ff-picker__sticks')).toBeVisible();
    await page.mouse.move(700, 600);
    await shot(panel.locator('.ff-picker__sticks'), 'picker-stick-cards');
  });

  test('narrow docked panel keeps one header line', async ({ page }) => {
    await page.evaluate(() => localStorage.setItem('fourfour.organize.width', '260'));
    await page.reload();
    await page.locator('[data-track-row]').first().waitFor();
    await stickRow(page, INTENSO).hover();
    await stickRow(page, INTENSO).locator('.ff-sbrow__action').click();
    const panel = page.locator('.ff-organize--expanded');
    await expect(panel.locator('[data-stick-board]')).toBeVisible();
    await page.mouse.move(700, 600);
    await shot(panel, 'panel-narrow');
    await shot(page, 'full-library-plus-narrow-panel');
  });

  test('stick playlist: row hover, context menu, reorder', async ({ page }) => {
    await openStick(page, INTENSO);
    await view(page).locator('[data-stick-row="playlist"]').filter({ hasText: 'Peak Time' }).click();
    const rows = view(page).locator('[data-stick-track]');
    await expect(rows).toHaveCount(8);
    await rows.nth(2).hover();
    await shot(page, 'full-stick-playlist-hover');
    await rows.nth(2).click({ button: 'right' });
    await expect(page.locator('.ff-menu, [role="menu"]').first()).toBeVisible();
    await shot(page, 'full-stick-track-menu');
    await page.keyboard.press('Escape');
    const from = (await rows.nth(5).boundingBox())!;
    const to = (await rows.nth(1).boundingBox())!;
    await page.mouse.move(from.x + 200, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 210, from.y - 10, { steps: 4 });
    await page.mouse.move(to.x + 220, to.y + 3, { steps: 10 });
    await expect(page.locator('[data-stick-dropline]')).toBeVisible();
    await shot(page, 'full-stick-reorder-drag');
    await page.mouse.up();
    await expect(page.locator('[data-stick-notice]')).toBeVisible();
    await expect(rows.nth(1)).toContainText('Panic Room');
    await page.mouse.move(700, 700);
    await shot(page, 'full-stick-after-reorder');
  });
});

const CONCEPTS = [
  ['a', 'sections'],
  ['b', 'switch'],
  ['c', 'menu'],
] as const;

for (const [letter, variant] of CONCEPTS) {
  test.describe(`round 5 concept ${letter}`, () => {
    test.use({ sticks: { [INTENSO]: intensoMixed() }, query: `?exp=stick-keep:${letter}` });

    async function dockPanel(page: Page, width: number) {
      await page.evaluate((w) => localStorage.setItem('fourfour.organize.width', String(w)), width);
      await page.reload();
      await page.locator('[data-track-row]').first().waitFor();
      await stickRow(page, INTENSO).hover();
      await stickRow(page, INTENSO).locator('.ff-sbrow__action').click();
      const panel = page.locator('.ff-organize--expanded');
      await expect(panel.locator(`[data-keep-variant="${variant}"]`)).toBeVisible();
      await expect(panel.locator('[data-stick-panel-status="pending"]')).toBeVisible();
      await page.mouse.move(700, 860);
      return panel;
    }

    test('stick page, docked panel, narrow panel', async ({ page }) => {
      await settled(page, INTENSO, 'pending');
      await openStick(page, INTENSO);
      await expect(view(page).locator(`[data-keep-variant="${variant}"]`)).toBeVisible();
      await expect(view(page).locator('[data-row-note]').filter({ hasText: 'waiting to sync' })).toHaveCount(1);
      await page.mouse.move(700, 860);
      await shot(page, `${letter}-page`);
      await shot(view(page).locator('[data-stick-list]'), `${letter}-list`);

      const panel = await dockPanel(page, 420);
      await shot(page, `${letter}-panel-page`);
      await shot(panel, `${letter}-panel`);

      const narrow = await dockPanel(page, 260);
      await shot(page, `${letter}-narrow-page`);
      await shot(narrow, `${letter}-narrow`);
    });

    test('changing a playlist', async ({ page }) => {
      await settled(page, INTENSO, 'pending');
      await openStick(page, INTENSO);
      const row = view(page).locator('[data-stick-row="playlist"]').filter({ hasText: 'Pudel, Friday' });
      if (variant === 'sections') {
        await row.click({ button: 'right' });
        await expect(page.getByRole('menuitem', { name: 'Move to Copied once' })).toBeVisible();
      } else if (variant === 'menu') {
        await row.locator('[data-keep-mode]').click();
        await expect(page.locator('.ff-menu__item').filter({ hasText: 'Copied once' })).toBeVisible();
      } else {
        await row.hover();
      }
      await shot(page, `${letter}-change`);
      await page.keyboard.press('Escape');
      await view(page).locator('[data-stick-row="playlist"]').filter({ hasText: 'Closing' }).click();
      await expect(page.locator('[data-stick-playlist-header]')).toBeVisible();
      await page.mouse.move(700, 860);
      await shot(page.locator('[data-stick-playlist-header]'), `${letter}-opened-header`);
    });
  });
}

function intensoLowSpace(): SmokeStick {
  return { ...intensoMixed(), total: 7.8 * GB, free: 0.6 * GB };
}

for (const layout of [1, 2] as const) {
  test.describe(`round 6 layout ${layout}`, () => {
    test.use({ sticks: { [INTENSO]: intensoLowSpace() }, query: `?exp=stick-layout:${layout}` });

    async function dockPanel(page: Page, width: number) {
      await page.evaluate((w) => localStorage.setItem('fourfour.organize.width', String(w)), width);
      await page.reload();
      await page.locator('[data-track-row]').first().waitFor();
      await stickRow(page, INTENSO).hover();
      await stickRow(page, INTENSO).locator('.ff-sbrow__action').click();
      const panel = page.locator('.ff-organize--expanded');
      await expect(panel.locator(`[data-stick-layout="${layout}"]`)).toBeVisible();
      await expect(panel.locator('[data-stick-panel-status="pending"]')).toBeVisible();
      await page.mouse.move(700, 860);
      return panel;
    }

    test('stick page, docked panel, narrow panel, menu', async ({ page }) => {
      await settled(page, INTENSO, 'pending');
      await stickRow(page, INTENSO).locator('.ff-sbrow__label').click();
      await expect(view(page).locator(`[data-stick-layout="${layout}"]`)).toBeVisible();
      await expect(view(page).locator('[data-row-note]').filter({ hasText: 'waiting to sync' })).toHaveCount(1);
      await expect(view(page).locator('[data-row-note]').filter({ hasText: 'paused' })).toHaveCount(2);
      await expect(inspector(page)).toHaveCount(layout === 1 ? 1 : 0);
      await page.mouse.move(700, 860);
      await shot(page, `l${layout}-page`);

      const row = view(page).locator('[data-stick-row="playlist"]').filter({ hasText: 'Closing' });
      await row.click({ button: 'right' });
      await expect(page.getByRole('menuitem', { name: 'Resume updates' })).toBeVisible();
      await shot(page, `l${layout}-menu`);
      await page.keyboard.press('Escape');
      await row.click();
      await expect(page.locator('[data-resume-updates]')).toBeVisible();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.mouse.move(700, 860);
      await shot(page, `l${layout}-paused-open`);

      const panel = await dockPanel(page, 420);
      await shot(page, `l${layout}-panel-page`);
      await shot(panel, `l${layout}-panel`);

      const narrow = await dockPanel(page, 260);
      await shot(page, `l${layout}-narrow-page`);
      await shot(narrow, `l${layout}-narrow`);

      await stickRow(page, INTENSO).locator('.ff-sbrow__label').click();
      await expect(view(page).locator(`[data-stick-layout="${layout}"]`)).toBeVisible();
      await page.mouse.move(700, 860);
      await shot(page, `l${layout}-page-plus-panel`);
    });
  });
}

const problem = (page: Page) => page.locator('[data-stick-problem]');

async function popoverShot(page: Page, name: string) {
  await expect(problem(page)).toBeVisible();
  await page.mouse.move(700, 500);
  await page.waitForTimeout(150);
  await shot(page, `full-${name}`);
  await shot(page.locator('.ff-popover'), `popover-${name}`);
}

test.describe('mixed: three sticks', () => {
  test.use({ sticks: { [INTENSO]: intenso(), [MK_BLACK]: mkBlack(), [SANDISK]: sandisk() } });

  test('changes waiting, too much, syncing, error', async ({ page }) => {
    await settled(page, INTENSO, 'idle');
    await settled(page, MK_BLACK, 'pending');
    await settled(page, SANDISK, 'wont-fit');
    await shot(sidebarSticks(page), 'sidebar-waiting-and-warning');
    await shot(topRight(page), 'topbar-problem');
    await shot(page, 'full-library-with-attention');

    await stickRow(page, SANDISK).locator('[data-stick-status]').click();
    await popoverShot(page, 'too-much-from-sidebar');
    await page.keyboard.press('Escape');
    await page.locator('[data-stick-chip]').click();
    await popoverShot(page, 'too-much-from-topbar');
    await page.keyboard.press('Escape');

    await openStick(page, SANDISK);
    await shot(inspector(page), 'inspector-too-much');
    await inspector(page).locator('[data-stick-problem-open]').click();
    await popoverShot(page, 'too-much-from-inspector');
    await page.keyboard.press('Escape');

    await openStick(page, MK_BLACK);
    await shot(inspector(page), 'inspector-changes-waiting');
    await stickRow(page, MK_BLACK).hover();
    await stickRow(page, MK_BLACK).locator('.ff-sbrow__action').click();
    const panel = page.locator('.ff-organize--expanded');
    await expect(panel.locator('[data-stick-panel-status="pending"]')).toBeVisible();
    await page.mouse.move(700, 600);
    await shot(panel, 'panel-changes-waiting');
    await shot(view(page), 'list-changes-waiting');
    await page.keyboard.press('Shift+Tab');
    await expect(panel).toHaveCount(0);

    await page.evaluate(() => ((window as unknown as SmokeWindow).__smokeHoldSync = true));
    await inspector(page).getByRole('button', { name: 'Sync now' }).click();
    await settled(page, MK_BLACK, 'syncing');
    await page.evaluate((volume) => {
      (window as unknown as SmokeWindow).__smokeEmit('usb-sync-progress', {
        volume,
        phase: 'copying',
        done: 3,
        total: 6,
        message: 'Copying Four Tet - Teenage Birdsong',
      });
    }, 'MK_BLACK');
    await expect(inspector(page).locator('[data-stick-detail]')).toContainText('Teenage Birdsong');
    await page.mouse.move(700, 600);
    await shot(inspector(page), 'inspector-syncing');
    await shot(sidebarSticks(page), 'sidebar-syncing');

    await page.evaluate(() => {
      const w = window as unknown as SmokeWindow;
      w.__smokeFailSync = 'Cannot open /Volumes/MK_BLACK: the stick was removed.';
      w.__smokeHoldSync = false;
      w.__smokeReleaseSync?.();
    });
    await settled(page, MK_BLACK, 'error');
    await page.mouse.move(700, 600);
    await shot(inspector(page), 'inspector-error');
    await shot(sidebarSticks(page), 'sidebar-error');
    await shot(topRight(page), 'topbar-error');
    await inspector(page).locator('[data-stick-problem-open]').click();
    await popoverShot(page, 'sync-failed');
  });
});

test.describe('tracks not analysed', () => {
  test.use({ sticks: { [INTENSO]: intenso(), [KINGSTON]: kingston() } });

  test('warning with the tracks and Analyze', async ({ page }) => {
    await settled(page, KINGSTON, 'unanalysed');
    await shot(sidebarSticks(page), 'sidebar-not-analysed');
    await shot(topRight(page), 'topbar-not-analysed');
    await page.locator('[data-stick-chip]').click();
    await popoverShot(page, 'not-analysed');
  });
});
