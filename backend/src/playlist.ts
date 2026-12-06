import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Track } from '@blindtest/shared';

export const DEFAULT_PLAYLIST_PATH = fileURLToPath(new URL('../data/playlist.json', import.meta.url));

export async function loadPlaylist(path = DEFAULT_PLAYLIST_PATH): Promise<Track[]> {
  const raw: unknown = JSON.parse(await readFile(path, 'utf8'));
  return parsePlaylist(raw);
}

export function parsePlaylist(raw: unknown): Track[] {
  const list = Array.isArray(raw) ? raw : (raw as { tracks?: unknown })?.tracks;
  if (!Array.isArray(list)) throw new Error('playlist.json must be an array of tracks (or { "tracks": [...] })');
  const seen = new Set<string>();
  return list.map((item: Record<string, unknown>, i) => {
    const id = String(item.id ?? '').trim();
    const title = String(item.title ?? '').trim();
    const artist = String(item.artist ?? '').trim();
    if (!id || !title || !artist) throw new Error(`Track #${i + 1}: "id", "title" and "artist" are required`);
    if (seen.has(id)) throw new Error(`Duplicate track id "${id}"`);
    seen.add(id);
    const track: Track = {
      id,
      title,
      artist,
      previewUrl: String(item.previewUrl ?? ''),
      coverUrl: String(item.coverUrl ?? ''),
    };
    if (typeof item.deezerId === 'number') track.deezerId = item.deezerId;
    return track;
  });
}
