import { describe, expect, it } from 'vitest';
import { loadPlaylists } from '../src/playlist.js';
import { Game } from '../src/game/Game.js';

describe('bundled playlists', async () => {
  const playlists = await loadPlaylists();

  it('loads every playlist file with a name', () => {
    expect(playlists.length).toBeGreaterThanOrEqual(8);
    for (const p of playlists) expect(p.name).not.toBe(p.id);
  });

  it.each(playlists.map((p) => [p.id, p] as const))('%s has enough unique tracks', (_id, playlist) => {
    expect(playlist.tracks.length).toBeGreaterThanOrEqual(15);
    const keys = playlist.tracks.map((t) => `${t.title.toLowerCase()}|${t.artist.toLowerCase()}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('playlist selection', () => {
  const track = (p: string, i: number) => ({ id: `${p}${i}`, title: `${p} ${i}`, artist: 'A', previewUrl: 'x', coverUrl: '' });
  const playlists = [
    { id: 'a', name: 'A', tracks: Array.from({ length: 30 }, (_, i) => track('a', i)) },
    { id: 'b', name: 'B', tracks: Array.from({ length: 8 }, (_, i) => track('b', i)) },
  ];

  it('plays the chosen playlist with the chosen number of rounds', () => {
    const game = new Game({ playlists, maxRounds: 15 });
    game.joinPlayer('p', 'P');
    expect(game.hostState().playlists).toEqual([
      { id: 'a', name: 'A', trackCount: 30 },
      { id: 'b', name: 'B', trackCount: 8 },
    ]);
    expect(game.settings).toEqual({ playlistId: 'a', rounds: 15 });
    game.startGame();
    expect(game.totalRounds).toBe(15);
    game.dispose();
  });

  it('caps rounds to the playlist size and takes choices from it', () => {
    const game = new Game({ playlists, maxRounds: 15 });
    game.joinPlayer('p', 'P');
    expect(game.configure({ playlistId: 'b', rounds: 20 })).toBe(true);
    game.startGame();
    expect(game.totalRounds).toBe(8);
    for (const choice of game.playerState('p').choices!) expect(choice.id.startsWith('b')).toBe(true);
    game.dispose();
  });

  it('rejects unknown playlists and changes outside the lobby', () => {
    const game = new Game({ playlists });
    game.joinPlayer('p', 'P');
    expect(game.configure({ playlistId: 'nope' })).toBe(false);
    expect(game.configure({ rounds: -1 })).toBe(false);
    game.startGame();
    expect(game.configure({ playlistId: 'b' })).toBe(false);
    game.dispose();
  });
});
