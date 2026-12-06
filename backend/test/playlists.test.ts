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
    expect(game.settings).toEqual({ playlistIds: ['a'], rounds: 15, jokes: true, autoNextSeconds: 10, bonuses: true });
    game.startGame();
    expect(game.totalRounds).toBe(15);
    game.dispose();
  });

  it('caps rounds to the playlist size and takes choices from it', () => {
    const game = new Game({ playlists, maxRounds: 15 });
    game.joinPlayer('p', 'P');
    expect(game.configure({ playlistIds: ['b'], rounds: 20 })).toBe(true);
    game.startGame();
    expect(game.totalRounds).toBe(8);
    for (const choice of game.playerState('p').choices!) expect(choice.id.startsWith('b')).toBe(true);
    game.dispose();
  });

  it('mixes several playlists, with wrong answers from the song own playlist', () => {
    const game = new Game({ playlists, maxRounds: 0 });
    game.joinPlayer('p', 'P');
    expect(game.configure({ playlistIds: ['a', 'b'] })).toBe(true);
    game.startGame();
    expect(game.totalRounds).toBe(38);
    const seen = new Set<string>();
    for (let i = 0; i < 38; i++) {
      const prefix = game.currentTrack!.id[0]!;
      seen.add(prefix);
      for (const c of game.playerState('p').choices!) expect(c.id[0]).toBe(prefix);
      game.audioEnded();
      game.nextRound();
    }
    expect(seen).toEqual(new Set(['a', 'b']));
    expect(game.phase).toBe('FINISHED');
  });

  it('keeps a song present in two playlists once', () => {
    const shared = { id: 'same', title: 'Same', artist: 'X', previewUrl: 'x', coverUrl: '' };
    const game = new Game({
      playlists: [
        { id: 'x', name: 'X', tracks: [shared, ...playlists[1]!.tracks.slice(0, 4)] },
        { id: 'y', name: 'Y', tracks: [{ ...shared, id: 'same-copy' }] },
      ],
    });
    game.configure({ playlistIds: ['x', 'y'] });
    expect(game.tracks.filter((t) => t.title === 'Same')).toHaveLength(1);
  });

  it('plays every song, pinned to a Deezer id or not', () => {
    const tracks = playlists[1]!.tracks.map((t, i) => ({ ...t, previewUrl: '', ...(i === 0 ? { deezerId: 1 } : {}) }));
    const game = new Game({ tracks, maxRounds: 0 });
    game.joinPlayer('p', 'P');
    game.startGame();
    expect(game.totalRounds).toBe(tracks.length);
    game.dispose();
  });

  it('never plays songs marked validate: false', () => {
    const tracks = playlists[1]!.tracks.map((t, i) => ({ ...t, validate: i === 0 }));
    const game = new Game({ tracks, maxRounds: 0 });
    game.joinPlayer('p', 'P');
    game.startGame();
    expect(game.totalRounds).toBe(1);
    expect(game.currentTrack!.id).toBe(tracks[0]!.id);
    game.dispose();
  });

  it('rejects unknown playlists and changes outside the lobby', () => {
    const game = new Game({ playlists });
    game.joinPlayer('p', 'P');
    expect(game.configure({ playlistIds: ['nope'] })).toBe(false);
    expect(game.configure({ playlistIds: [] })).toBe(false);
    expect(game.configure({ rounds: -1 })).toBe(false);
    game.startGame();
    expect(game.configure({ playlistIds: ['b'] })).toBe(false);
    game.dispose();
  });
});

describe('joke answers', () => {
  const tracks = Array.from({ length: 6 }, (_, i) => ({
    id: `t${i}`,
    title: `T${i}`,
    artist: 'A',
    previewUrl: 'x',
    coverUrl: '',
    jokes: ['Toutouyoutou', '118 218'],
  }));

  it('replaces one wrong choice with a joke, worth 0 point', () => {
    const game = new Game({ tracks, bonuses: false });
    game.joinPlayer('p', 'P');
    game.joinPlayer('q', 'Q');
    game.startGame();
    const choices = game.playerState('p').choices!;
    expect(choices).toHaveLength(4);
    const jokes = choices.filter((c) => ['Toutouyoutou', '118 218'].includes(c.label));
    expect(jokes).toHaveLength(1);
    expect(choices.map((c) => c.id)).toContain(game.currentTrack!.id);
    game.submitAnswer('p', 0, jokes[0]!.id);
    game.submitAnswer('q', 0, game.currentTrack!.id);
    expect(game.scores[0]).toEqual({ p: 0, q: 10 });
    game.dispose();
  });

  it('can be turned off in the lobby', () => {
    const game = new Game({ tracks });
    game.joinPlayer('p', 'P');
    expect(game.configure({ jokes: false })).toBe(true);
    game.startGame();
    expect(game.playerState('p').choices!.every((c) => c.id.startsWith('t'))).toBe(true);
    game.dispose();
  });
});
