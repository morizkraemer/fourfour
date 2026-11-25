import { describe, expect, it } from 'vitest';
import { stickImportNotice } from './stickImport.ts';

describe('stickImportNotice', () => {
  it('counts copies, known tracks and playlist adds', () => {
    expect(stickImportNotice({ imported: 2, already_in_library: 1, added_to_playlist: 3 }, 'Warmup')).toBe(
      '2 tracks copied into your library · 1 already in your library · 3 added to Warmup.'
    );
  });

  it('says already in library when nothing was copied', () => {
    expect(stickImportNotice({ imported: 0, already_in_library: 1, added_to_playlist: 0 }, null)).toBe('1 already in your library.');
    expect(stickImportNotice({ imported: 1, already_in_library: 0, added_to_playlist: 0 }, null)).toBe('1 track copied into your library.');
  });

  it('has a line for an empty result', () => {
    expect(stickImportNotice({ imported: 0, already_in_library: 0, added_to_playlist: 0 }, 'Warmup')).toBe('Nothing to import.');
  });
});
