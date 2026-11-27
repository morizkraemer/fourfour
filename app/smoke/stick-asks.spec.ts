import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import type { LoadedState, TrackInfo } from '../src/services/tauri.svelte.ts';
import { mockAnalysisData } from '../src/mocks/analysis.ts';
import { sidebarPlaylist } from './app.ts';
import { installTauriMock, type SmokeStick, type SmokeWindow } from './tauri-mock.ts';

const OUT = process.env.FF_STICK_SHOTS;
const ASKS_FILE_SIZE = 45_000_000;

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
    file_size: ASKS_FILE_SIZE,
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
    { id: 6, name: 'Sets', track_ids: [], parent_id: 0, is_folder: true },
    { id: 7, name: 'Early', track_ids: [3, 4, 5], parent_id: 6, is_folder: false },
    { id: 8, name: 'Late', track_ids: [13, 14, 23], parent_id: 6, is_folder: false },
    { id: 9, name: 'Everything', track_ids: Array.from({ length: 24 }, (_, i) => i + 1), parent_id: 0, is_folder: false },
  ],
};

const GB = 1_000_000_000;
const INTENSO = '/Volumes/INTENSO';
const MK_BLACK = '/Volumes/MK_BLACK';
const SANDISK = '/Volumes/SANDISK 8GB';
const KINGSTON = '/Volumes/KINGSTON';
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();


const MK_BLANK = '/Volumes/MK_BLANK';
const MK_KNOWN = '/Volumes/MK_BLACK';
const RB_STICK = '/Volumes/RB_STICK';

function stick(over: Partial<SmokeStick> & { stickId: string | null; playlistIds?: number[]; written?: number[] }): SmokeStick {
  const { stickId, playlistIds = [], written = [], ...rest } = over;
  return {
    total: 62.5 * GB,
    free: 41.3 * GB,
    contents: { stick_id: stickId, track_ids: [], playlist_ids: playlistIds, kept_as_is: [] },
    written,
    foreign: 0,
    playlists: [],
    last_sync: stickId ? minutesAgo(60 * 26) : null,
    ...rest,
  };
}

function rekordboxStick(): SmokeStick {
  return stick({
    stickId: null,
    free: 11.2 * GB,
    total: 31.9 * GB,
    foreign: 4,
    playlists: [{ id: 901, name: 'Hamburg Oct 2023', track_count: 4, track_ids: [901, 902, 903, 904] }],
    foreignTracks: [
      { id: 901, title: 'Innerbloom (Edit)', artist: 'RÜFÜS DU SOL', key: '2A', bpm: 122, duration: 372, usb_path: '/Contents/RUFUS DU SOL/Innerbloom (Edit).mp3' },
      { id: 902, title: 'Sun Rising Up', artist: 'Bedouin', key: '9A', bpm: 120, duration: 418, usb_path: '/Contents/Bedouin/Sun Rising Up.mp3' },
      { id: 903, title: 'Drift', artist: 'Bicep', key: '5B', bpm: 128, duration: 415, usb_path: '/Contents/Bicep/Drift.mp3' },
      { id: 904, title: 'Cirrus', artist: 'Bonobo', key: '11A', bpm: 123, duration: 352, usb_path: '/Contents/Bonobo/Cirrus.mp3' },
    ],
  });
}

const ALL_IDS = Array.from({ length: 30 }, (_, i) => i + 1);
const knownPrefs = (id: string, over: { auto?: boolean; acknowledged?: number[] } = {}) => ({
  [id]: { auto: over.auto ?? true, acknowledged: over.acknowledged ?? ALL_IDS, declined: [] },
});

const MANY_NAMES = ['Berlin', 'Hamburg', 'Lisbon', 'Leipzig', 'Open air', 'Afterhours', 'Radio', 'B2B', 'Vinyl rips', 'Edits'];

function manyPlaylists(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: 100 + i,
    name: `${MANY_NAMES[i % MANY_NAMES.length]} ${2019 + Math.floor(i / MANY_NAMES.length)}`,
    track_ids: Array.from({ length: 3 + (i % 9) }, (_, k) => ((i + k * 5) % 24) + 1),
    parent_id: 0,
    is_folder: false,
  }));
}

const test = base.extend<{ sticks: Record<string, SmokeStick>; prefs: Record<string, unknown>; extraPlaylists: number }>({
  sticks: [{}, { option: true }],
  prefs: [{}, { option: true }],
  extraPlaylists: [0, { option: true }],
  page: async ({ page, sticks, prefs, extraPlaylists }, use) => {
    await page.exposeFunction('__smokeAnalysis', (trackId: number) => {
      const t = STATE.tracks.find((x) => x.id === trackId)!;
      return mockAnalysisData(t.id, t.duration_secs, t.tempo, t.key);
    });
    await page.addInitScript(installTauriMock, { ...STATE, playlists: [...STATE.playlists, ...manyPlaylists(extraPlaylists)] });
    await page.addInitScript(
      (seed) => {
        (window as unknown as SmokeWindow).__smokeSticks = seed.sticks;
        if (!sessionStorage.getItem('asks.seeded')) {
          localStorage.setItem('fourfour.organize.expanded', 'false');
          localStorage.setItem('fourfour.sticks.asks', JSON.stringify(seed.prefs));
          sessionStorage.setItem('asks.seeded', '1');
        }
      },
      { sticks, prefs }
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.locator('[data-track-row]').first().waitFor();
    await use(page);
  },
});

test.use({ deviceScaleFactor: 2 });

const stickRow = (page: Page, path: string) => page.locator(`[data-drop-stick-path="${path}"][data-drop-surface="row"]`);
const setup = (page: Page) => page.locator('[data-stick-setup]');
const outcome = (page: Page) => page.locator('[data-setup-outcome]');
const invokes = (page: Page) =>
  page.evaluate(() => (window as unknown as SmokeWindow).__smokeInvokes.map((i) => i.cmd));

async function shot(target: Page | Locator, name: string) {
  if (!OUT) return;
  mkdirSync(OUT, { recursive: true });
  await target.screenshot({ path: join(OUT, `asks-${name}.png`) });
  if (name.startsWith('setup-') && 'locator' in target) await target.locator('.ff-dialog').screenshot({ path: join(OUT, `crop-${name}.png`) });
}

async function openStick(page: Page, path: string) {
  await stickRow(page, path).locator('.ff-sbrow__label').click();
  await expect(page.locator('.ff-browse__slot--table [data-stick-view]')).toHaveAttribute('data-stick-view', path);
  await page.mouse.move(700, 700);
}

test.describe('blank stick', () => {
  test.use({ sticks: { [MK_BLANK]: stick({ stickId: null, free: 62.4 * GB }) }, prefs: { ...knownPrefs('x') } });

  test('plug-in opens setup; nothing is written until the user confirms', async ({ page }) => {
    await expect(setup(page)).toBeVisible();
    await expect(outcome(page)).toHaveAttribute('data-setup-outcome', 'idle');
    await expect(outcome(page)).toHaveText('Nothing picked. 62.4 GB free.');
    await expect(setup(page).locator('[data-setup-foreign]')).toHaveCount(0);
    await expect(setup(page).getByRole('switch')).toHaveCount(0);
    await expect(setup(page).getByRole('searchbox')).toHaveCount(0);
    await expect(setup(page).locator('[aria-checked="true"][data-setup-playlist]')).toHaveCount(0);
    expect(await invokes(page)).not.toContain('sync_usb_many');
    expect(await invokes(page)).not.toContain('stick_add_playlists');
    await page.waitForTimeout(400);
    await shot(page, 'setup-blank');

    await page.locator('[data-setup-playlist="1"]').click();
    await page.locator('[data-setup-playlist="2"]').click();
    await expect(outcome(page)).toHaveText('Copies 14 tracks (630.0 MB). 62.4 GB free.');
    await shot(page, 'setup-blank-picked');

    await page.getByRole('button', { name: 'Set up and sync' }).click();
    await expect(setup(page)).toHaveCount(0);
    await expect.poll(() => invokes(page)).toContain('sync_usb_many');
    expect(await invokes(page)).toContain('stick_add_playlists');
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('fourfour.sticks.asks') ?? '{}'));
    expect(Object.values(prefs).filter((p) => (p as { auto: boolean }).auto === true).length).toBeGreaterThan(1);
  });

  test('Not now keeps the stick read-only and marks it not set up', async ({ page }) => {
    await expect(setup(page)).toBeVisible();
    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(setup(page)).toHaveCount(0);
    await expect(stickRow(page, MK_BLANK).locator('[data-stick-status]')).toHaveAttribute('data-stick-status', 'setup');
    await openStick(page, MK_BLANK);
    await expect(page.locator('[data-stick-setup-open]').first()).toBeVisible();
    await shot(page, 'not-set-up');
    await sidebarPlaylist(page, 'Closing').dragTo(stickRow(page, MK_BLANK));
    await expect(setup(page)).toBeVisible();
    expect(await invokes(page)).not.toContain('stick_add_playlists');
    expect(await invokes(page)).not.toContain('sync_usb_many');
  });
});

test.describe('stick from Rekordbox', () => {
  test.use({ sticks: { [RB_STICK]: rekordboxStick() }, prefs: {} });

  test('setup says the other content stays', async ({ page }) => {
    await expect(setup(page).locator('[data-setup-foreign]')).toHaveText('The 4 tracks already on it stay.');
    await page.locator('[data-setup-playlist="1"]').click();
    await expect(outcome(page)).toHaveText('Copies 6 tracks (270.0 MB). 11.2 GB free.');
    await page.mouse.move(40, 40);
    await shot(page, 'setup-rekordbox');
    expect(await invokes(page)).not.toContain('sync_usb_many');
  });
});

test.describe('setup: stick too small', () => {
  test.use({ sticks: { [MK_BLANK]: stick({ stickId: null, total: 7.8 * GB, free: 0.6 * GB }) }, prefs: {} });

  test('says it will not fit and blocks the main action', async ({ page }) => {
    await page.locator('[data-setup-playlist="1"]').click();
    await expect(outcome(page)).toHaveAttribute('data-setup-outcome', 'ready');
    await page.locator('[data-setup-playlist="9"]').click();
    await expect(outcome(page)).toHaveAttribute('data-setup-outcome', 'blocked');
    await expect(outcome(page)).toHaveText("Won't fit: 1.1 GB picked, 600 MB free.");
    await expect(page.getByRole('button', { name: 'Set up and sync' })).toBeDisabled();
    await page.mouse.move(40, 40);
    await shot(page, 'setup-wont-fit');
    await page.locator('[data-setup-playlist="9"]').click();
    await expect(page.getByRole('button', { name: 'Set up and sync' })).toBeEnabled();
  });
});

const SETUP_VARIANTS = [
  { flag: 'a', title: 'Link playlists to RB_STICK', action: 'Link and copy' },
  { flag: 'b', title: 'Export to RB_STICK', action: 'Export and keep updated' },
  { flag: 'c', title: 'Set up RB_STICK', action: 'Copy to stick' },
];

for (const variant of SETUP_VARIANTS) {
  test.describe(`setup copy version ${variant.flag}`, () => {
    test.use({ sticks: { [RB_STICK]: rekordboxStick() }, prefs: {} });

    test('explains the link and says the other content stays', async ({ page }) => {
      await page.goto(`/?exp=stick-setup:${variant.flag}`);
      await expect(page.locator('.ff-dialog__title')).toHaveText(variant.title);
      await expect(setup(page).locator('[data-setup-foreign]')).toContainText('4 tracks already on it');
      await page.locator('[data-setup-playlist="1"]').click();
      await page.locator('[data-setup-playlist="2"]').click();
      await expect(outcome(page)).toHaveAttribute('data-setup-outcome', 'ready');
      await expect(outcome(page)).toContainText('14 tracks');
      await expect(page.getByRole('button', { name: variant.action })).toBeEnabled();
      await page.mouse.move(40, 40);
      await shot(page, `setup-r3-${variant.flag}`);
      expect(await invokes(page)).not.toContain('sync_usb_many');
    });
  });

  test.describe(`setup copy version ${variant.flag}: stick too small`, () => {
    test.use({ sticks: { [MK_BLANK]: stick({ stickId: null, total: 7.8 * GB, free: 0.6 * GB }) }, prefs: {} });

    test('blocks a pick that will not fit', async ({ page }) => {
      await page.goto(`/?exp=stick-setup:${variant.flag}`);
      await page.locator('[data-setup-playlist="1"]').click();
      await page.locator('[data-setup-playlist="9"]').click();
      await expect(outcome(page)).toHaveText("Won't fit: 1.1 GB picked, 600 MB free.");
      await expect(page.getByRole('button', { name: variant.action })).toBeDisabled();
      await shot(page, `setup-r3-${variant.flag}-wont-fit`);
    });
  });
}

const SETUP_LAYOUTS = ['d', 'e', 'f'];

for (const flag of SETUP_LAYOUTS) {
  test.describe(`setup layout ${flag}`, () => {
    test.use({ sticks: { [RB_STICK]: rekordboxStick() }, prefs: {} });

    test('shows what the stick will hold and writes only on the button', async ({ page }) => {
      await page.goto(`/?exp=stick-setup:${flag}`);
      await expect(setup(page)).toHaveAttribute('data-setup-layout', /panes|hero|switches/);
      await expect(setup(page).locator('[data-setup-foreign]')).toContainText('4 tracks');
      await expect(setup(page).locator('[data-setup-follows]')).toHaveText(/synced at every plug-in/i);
      await expect(outcome(page)).toHaveAttribute('data-setup-outcome', 'idle');
      await page.locator('[data-setup-playlist="1"]').click();
      await page.locator('[data-setup-playlist="2"]').click();
      await expect(setup(page).locator(flag === 'f' ? '[data-setup-on="true"]' : '[data-setup-on-stick]')).toHaveCount(2);
      await expect(page.locator('[data-setup-adds]')).toHaveText('+14 tracks · 630.0 MB');
      await page.mouse.move(40, 40);
      await shot(page, `setup-r4-${flag}`);
      expect(await invokes(page)).not.toContain('sync_usb_many');
      await page.getByRole('button', { name: 'Put on stick' }).click();
      await expect(setup(page)).toHaveCount(0);
      await expect.poll(() => invokes(page)).toContain('stick_add_playlists');
    });
  });

  test.describe(`setup layout ${flag}: stick too small`, () => {
    test.use({ sticks: { [MK_BLANK]: stick({ stickId: null, total: 7.8 * GB, free: 0.6 * GB }) }, prefs: {} });

    test('turns the bar amber and blocks the button', async ({ page }) => {
      await page.goto(`/?exp=stick-setup:${flag}`);
      await page.locator('[data-setup-playlist="1"]').click();
      await page.locator('[data-setup-playlist="9"]').click();
      await expect(outcome(page)).toHaveAttribute('data-setup-outcome', 'blocked');
      await expect(page.locator('[data-setup-adds]')).toHaveText("Won't fit · 1.1 GB");
      await expect(page.getByRole('button', { name: 'Put on stick' })).toBeDisabled();
      await page.mouse.move(40, 40);
      await shot(page, `setup-r4-${flag}-wont-fit`);
    });
  });
}

const SETUP_FOLLOW_LAYOUTS = [
  { flag: 'g', adds: '+14 tracks · 630.0 MB' },
  { flag: 'h', adds: '+14 tracks · 630.0 MB' },
  { flag: 'i', adds: '+630.0 MB' },
];

for (const { flag, adds } of SETUP_FOLLOW_LAYOUTS) {
  test.describe(`setup layout ${flag}`, () => {
    test.use({ sticks: { [RB_STICK]: rekordboxStick() }, prefs: {} });

    test('switches say what the stick follows and write only on the button', async ({ page }) => {
      await page.goto(`/?exp=stick-setup:${flag}`);
      await expect(page.locator('.ff-dialog__title')).toHaveText('Set up RB_STICK');
      await expect(setup(page)).not.toContainText(/plug-in/i);
      await expect(setup(page).locator('[data-setup-foreign]')).toContainText('Already on stick');
      await expect(setup(page).locator('[data-setup-foreign]')).toContainText('4');
      await expect(setup(page).locator('[data-setup-follows]')).toHaveText(flag === 'h' ? ['Keeps up to date'] : []);
      await expect(outcome(page)).toHaveAttribute('data-setup-outcome', 'idle');
      await page.locator('[data-setup-playlist="1"]').click();
      await page.locator('[data-setup-playlist="2"]').click();
      await expect(setup(page).locator('[data-setup-on="true"]')).toHaveCount(2);
      await expect(page.locator('[data-setup-adds]')).toHaveText(adds);
      await expect(setup(page).locator('[data-setup-total]')).toHaveText(flag === 'i' ? [/RB_STICK\s*18 tracks/] : []);
      await page.mouse.move(40, 40);
      await page.locator('.ff-dialog').evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((x) => x.finished)));
      await shot(page, `setup-r5-${flag}`);
      expect(await invokes(page)).not.toContain('sync_usb_many');
      await page.getByRole('button', { name: 'Copy 14 tracks' }).click();
      await expect(setup(page)).toHaveCount(0);
      await expect.poll(() => invokes(page)).toContain('stick_add_playlists');
    });
  });

  test.describe(`setup layout ${flag}: stick too small`, () => {
    test.use({ sticks: { [MK_BLANK]: stick({ stickId: null, total: 7.8 * GB, free: 0.6 * GB }) }, prefs: {} });

    test('turns the bar amber and blocks the button', async ({ page }) => {
      await page.goto(`/?exp=stick-setup:${flag}`);
      await page.locator('[data-setup-playlist="1"]').click();
      await page.locator('[data-setup-playlist="9"]').click();
      await expect(outcome(page)).toHaveAttribute('data-setup-outcome', 'blocked');
      await expect(page.locator('[data-setup-adds]')).toHaveText("Won't fit · 1.1 GB");
      await expect(page.getByRole('button', { name: 'Copy 24 tracks' })).toBeDisabled();
      await page.mouse.move(40, 40);
      await shot(page, `setup-r5-${flag}-wont-fit`);
    });
  });
}

test.describe('setup: many playlists', () => {
  test.use({ sticks: { [MK_BLANK]: stick({ stickId: null, free: 62.4 * GB }) }, prefs: {}, extraPlaylists: 60 });

  test('the list scrolls, search narrows it, a folder carries its playlists', async ({ page }) => {
    await expect(setup(page).locator('[data-setup-playlist]')).toHaveCount(69);
    const dialog = await page.locator('.ff-dialog').boundingBox();
    expect(dialog!.height).toBeLessThan(620);
    await page.locator('[data-setup-playlist="6"]').click();
    await expect(page.locator('[data-setup-playlist="7"]')).toHaveAttribute('aria-checked', 'true');
    await expect(outcome(page)).toContainText('Copies 6 tracks');
    await page.mouse.move(40, 40);
    await shot(page, 'setup-many');
    await setup(page).getByRole('searchbox').fill('hamb');
    await expect(setup(page).locator('[data-setup-playlist]')).toHaveCount(6);
    await page.locator('[data-setup-playlist="101"]').click();
    await shot(page, 'setup-many-search');
    await setup(page).getByRole('searchbox').fill('zzz');
    await expect(setup(page)).toContainText('No playlist called "zzz"');
  });

  test('narrow window keeps the dialog and its actions in view', async ({ page }) => {
    await page.setViewportSize({ width: 560, height: 700 });
    const dialog = (await page.locator('.ff-dialog').boundingBox())!;
    expect(dialog.x).toBeGreaterThanOrEqual(0);
    expect(dialog.x + dialog.width).toBeLessThanOrEqual(560);
    expect(dialog.y + dialog.height).toBeLessThanOrEqual(700);
    await expect(page.getByRole('button', { name: 'Set up stick' })).toBeInViewport();
    await shot(page, 'setup-narrow');
  });
});

test.describe('known stick: new playlist in a synced folder', () => {
  test.use({
    sticks: { [MK_KNOWN]: stick({ stickId: 'stick-mk', playlistIds: [6], written: [3, 4, 5] }) },
    prefs: knownPrefs('stick-mk', { acknowledged: [6, 7] }),
  });

  test('is held and asked, not synced; Add answers it', async ({ page }) => {
    await openStick(page, MK_KNOWN);
    const ask = page.locator('[data-stick-ask]').first();
    await expect(ask).toContainText("Add 'Late' to MK_BLACK?");
    await page.waitForTimeout(2500);
    expect(await invokes(page)).not.toContain('sync_usb_many');
    await shot(page, 'new-playlist-ask');
    await ask.locator('[data-stick-ask-yes] button').click();
    await expect.poll(() => invokes(page)).toContain('sync_usb_many');
    await expect(page.locator('[data-stick-ask]')).toHaveCount(0);
  });

  test('Not now keeps it off the stick and does not ask again', async ({ page }) => {
    await openStick(page, MK_KNOWN);
    await page.locator('[data-stick-ask-no] button').first().click();
    await expect(page.locator('[data-stick-ask]')).toHaveCount(0);
    await page.waitForTimeout(2500);
    expect(await invokes(page)).not.toContain('sync_usb_many');
    await page.reload();
    await page.locator('[data-track-row]').first().waitFor();
    await openStick(page, MK_KNOWN);
    await page.waitForTimeout(1500);
    await expect(page.locator('[data-stick-ask]')).toHaveCount(0);
  });
});

test.describe('known stick: big sync', () => {
  test.use({
    sticks: { [MK_KNOWN]: stick({ stickId: 'stick-mk', playlistIds: [9], written: [] }) },
    prefs: knownPrefs('stick-mk'),
  });

  test('counts down with Cancel before it writes a big plan', async ({ page }) => {
    await openStick(page, MK_KNOWN);
    const count = page.locator('[data-stick-countdown]').first();
    await expect(count).toBeVisible();
    await expect(page.locator('[data-stick-summary]').first()).toContainText('Syncing 24 tracks');
    expect(await invokes(page)).not.toContain('sync_usb_many');
    await shot(page, 'big-sync-countdown');
    await page.locator('[data-stick-cancel] button').first().click();
    await page.waitForTimeout(6000);
    expect(await invokes(page)).not.toContain('sync_usb_many');
    await expect(page.locator('[data-stick-summary]').first()).toContainText('waiting');
  });

  test('writes by itself when nobody cancels, then says safe to eject', async ({ page }) => {
    await openStick(page, MK_KNOWN);
    await expect(page.locator('[data-stick-countdown]').first()).toBeVisible();
    await expect.poll(() => invokes(page), { timeout: 12_000 }).toContain('sync_usb_many');
    await expect(page.locator('[data-stick-summary]').first()).toContainText('Safe to eject', { timeout: 15_000 });
    await shot(page, 'safe-to-eject');
  });
});

test.describe('known stick: a direct add', () => {
  test.use({
    sticks: { [MK_KNOWN]: stick({ stickId: 'stick-mk', playlistIds: [2], written: [1, 2, 11, 12, 17, 18, 19, 24] }) },
    prefs: knownPrefs('stick-mk', { acknowledged: [2] }),
  });

  test('shows waiting to sync with Undo until it is written', async ({ page }) => {
    await openStick(page, MK_KNOWN);
    await sidebarPlaylist(page, 'Closing').dragTo(stickRow(page, MK_KNOWN));
    await expect(page.locator('[data-stick-undo]').first()).toBeVisible();
    await expect(page.locator('[data-stick-summary]').first()).toContainText('Waiting to sync');
    expect(await invokes(page)).not.toContain('sync_usb_many');
    await shot(page, 'direct-add-undo');
    await page.locator('[data-stick-undo] button').first().click();
    await expect.poll(() => invokes(page)).toContain('stick_remove_playlists');
    await page.waitForTimeout(6000);
    expect(await invokes(page)).not.toContain('sync_usb_many');
  });
});
