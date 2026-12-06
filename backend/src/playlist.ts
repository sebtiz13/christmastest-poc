import { readFile, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Track } from '@blindtest/shared';
import type { Playlist } from './game/Game.js';

export const DEFAULT_PLAYLISTS_DIR = fileURLToPath(new URL('../data/playlists', import.meta.url));

export interface PlaylistFile extends Playlist {
  path: string;
  order: number;
}

/** Load every `*.json` playlist of a folder, sorted by `order` then name. */
export async function loadPlaylists(dir = DEFAULT_PLAYLISTS_DIR): Promise<PlaylistFile[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
  const playlists = await Promise.all(files.map((f) => loadPlaylistFile(join(dir, f))));
  if (playlists.length === 0) throw new Error(`No playlist found in ${dir}`);
  return playlists.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

export async function loadPlaylistFile(path: string): Promise<PlaylistFile> {
  const raw: unknown = JSON.parse(await readFile(path, 'utf8'));
  const id = basename(path, '.json');
  const meta = (Array.isArray(raw) ? {} : raw) as { name?: unknown; order?: unknown };
  try {
    return {
      id,
      path,
      name: typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : id,
      order: typeof meta.order === 'number' ? meta.order : 1000,
      tracks: parsePlaylist(raw),
    };
  } catch (err) {
    throw new Error(`${basename(path)}: ${(err as Error).message}`);
  }
}

/** Accepts `[...tracks]` or `{ name, order, tracks: [...] }`. */
export function parsePlaylist(raw: unknown): Track[] {
  const list = Array.isArray(raw) ? raw : (raw as { tracks?: unknown })?.tracks;
  if (!Array.isArray(list)) throw new Error('a playlist must be an array of tracks (or { "tracks": [...] })');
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
    if (typeof item.search === 'string' && item.search.trim()) track.search = item.search.trim();
    if (typeof item.validate === 'boolean') track.validate = item.validate;
    if (Array.isArray(item.jokes)) {
      const jokes = item.jokes.map((j) => String(j).trim()).filter(Boolean);
      if (jokes.length) track.jokes = jokes;
    }
    return track;
  });
}
