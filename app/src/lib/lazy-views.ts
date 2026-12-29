import { lazyView } from './lazy.svelte.ts';

export const inspector = lazyView(() => import('../modules/Detail.svelte'));
export const appDialogs = lazyView(() => import('../modules/AppDialogs.svelte'));
export const stickView = lazyView(() => import('../modules/StickView.svelte'));
export const stickBoard = lazyView(() => import('../modules/StickBoard.svelte'));
export const stickProblemPopover = lazyView(() => import('../modules/StickProblemPopover.svelte'));
export const stickInspector = lazyView(() => import('../modules/StickInspector.svelte'));
export const transitionPlayer = lazyView(() => import('../modules/TransitionPlayer.svelte'));
export const libraryActivityMenu = lazyView(() => import('../modules/LibraryActivityMenu.svelte'));
export const trackKeyPopup = lazyView(() => import('../modules/TrackKeyPopup.svelte'));
export const playedKeyPopup = lazyView(() => import('../modules/PlayedKeyPopup.svelte'));
export const trackBpmPopup = lazyView(() => import('../modules/TrackBpmPopup.svelte'));
