export interface StickImportCounts {
  imported: number;
  already_in_library: number;
  added_to_playlist: number;
}

export function stickImportNotice(report: StickImportCounts, playlistName: string | null): string {
  const parts: string[] = [];
  if (report.imported > 0) parts.push(`${report.imported === 1 ? '1 track' : `${report.imported} tracks`} copied into your library`);
  if (report.already_in_library > 0) parts.push(`${report.already_in_library} already in your library`);
  if (playlistName && report.added_to_playlist > 0) parts.push(`${report.added_to_playlist} added to ${playlistName}`);
  if (parts.length === 0) return 'Nothing to import.';
  return `${parts.join(' · ')}.`;
}
