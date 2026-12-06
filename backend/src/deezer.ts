import type { Track } from '@blindtest/shared';

/**
 * Public Deezer API (no authentication). Preview URLs carry an expiring token
 * (~30 min), so we fetch a fresh one right before each round instead of
 * trusting the URL stored in playlist.json.
 */
const API = 'https://api.deezer.com';

interface DeezerTrack {
  id: number;
  title: string;
  preview: string;
  artist?: { name: string };
  album?: { cover_xl?: string; cover_big?: string };
  error?: unknown;
}

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

export interface DeezerOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
}

export function createDeezerClient(options: DeezerOptions = {}) {
  const doFetch: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? 4000;

  async function get(path: string): Promise<unknown> {
    const res = await doFetch(`${API}${path}`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`Deezer API error on ${path}`);
    return res.json();
  }

  async function getTrack(id: number): Promise<DeezerTrack> {
    const data = (await get(`/track/${id}`)) as DeezerTrack;
    if (data.error || !data.id) throw new Error(`Deezer track ${id} not found`);
    return data;
  }

  async function search(title: string, artist: string): Promise<DeezerTrack | null> {
    const q = encodeURIComponent(`artist:"${artist}" track:"${title}"`);
    const data = (await get(`/search?q=${q}&limit=1`)) as { data?: DeezerTrack[] };
    return data.data?.[0] ?? null;
  }

  /** Return the track with a fresh previewUrl (and coverUrl if missing). */
  async function refreshTrack(track: Track): Promise<Track> {
    const found = track.deezerId ? await getTrack(track.deezerId) : await search(track.title, track.artist);
    if (!found?.preview) return track;
    return {
      ...track,
      deezerId: found.id,
      previewUrl: found.preview,
      coverUrl: track.coverUrl || found.album?.cover_xl || found.album?.cover_big || '',
    };
  }

  return { getTrack, search, refreshTrack };
}

export type DeezerClient = ReturnType<typeof createDeezerClient>;
