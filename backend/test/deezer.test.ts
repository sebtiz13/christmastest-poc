import { describe, expect, it, vi } from 'vitest';
import type { Track } from '@blindtest/shared';
import { createDeezerClient } from '../src/deezer.js';
import { parsePlaylist } from '../src/playlist.js';

const base: Track = { id: 'x', title: 'Last Christmas', artist: 'Wham!', previewUrl: '', coverUrl: '' };

describe('deezer client', () => {
  it('refreshes the preview URL from the stored deezerId', async () => {
    const fetch = vi.fn(async (_url: string) => ({
      ok: true,
      json: async () => ({ id: 42, title: 'Last Christmas', preview: 'https://cdn/fresh.mp3', album: { cover_xl: 'c.jpg' } }),
    }));
    const fresh = await createDeezerClient({ fetch }).refreshTrack({ ...base, deezerId: 42 });
    expect(fetch.mock.calls[0]![0]).toBe('https://api.deezer.com/track/42');
    expect(fresh).toMatchObject({ previewUrl: 'https://cdn/fresh.mp3', coverUrl: 'c.jpg', deezerId: 42 });
  });

  it('searches by title and artist when there is no deezerId', async () => {
    const fetch = vi.fn(async (_url: string) => ({
      ok: true,
      json: async () => ({ data: [{ id: 7, title: 'Last Christmas', preview: 'https://cdn/p.mp3' }] }),
    }));
    const fresh = await createDeezerClient({ fetch }).refreshTrack(base);
    expect(fetch.mock.calls[0]![0]).toContain('/search?q=');
    expect(fresh.deezerId).toBe(7);
  });
});

describe('deezer search strategy', () => {
  const reply = (data: unknown) => ({ ok: true, json: async () => data });

  it('falls back to a free-text query when the strict one finds nothing', async () => {
    const fetch = vi
      .fn(async (_url: string) => reply({ data: [] }))
      .mockResolvedValueOnce(reply({ data: [] }))
      .mockResolvedValueOnce(reply({ data: [{ id: 9, title: 'x', preview: 'p.mp3' }] }));
    const found = await createDeezerClient({ fetch }).search(base);
    expect(found?.id).toBe(9);
    expect(decodeURIComponent(fetch.mock.calls[1]![0])).toContain('q=Last Christmas Wham!');
  });

  it('uses the track own search query when there is one', async () => {
    const fetch = vi.fn(async (_url: string) => reply({ data: [{ id: 3, title: 'x', preview: 'p.mp3' }] }));
    await createDeezerClient({ fetch }).search({ title: 'Friends', artist: 'The Rembrandts', search: "I'll Be There for You" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(decodeURIComponent(fetch.mock.calls[0]![0])).toContain("q=I'll Be There for You");
  });
});

describe('playlist', () => {
  it('validates required fields and duplicate ids', () => {
    expect(() => parsePlaylist([{ id: 'a', title: 'T' }])).toThrow(/required/);
    expect(() => parsePlaylist([base, base])).toThrow(/Duplicate/);
    expect(parsePlaylist({ tracks: [base] })).toHaveLength(1);
  });
});
