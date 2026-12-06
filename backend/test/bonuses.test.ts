import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@blindtest/shared';
import { computeRoundBonuses, type Outcome } from '../src/game/bonuses.js';
import { Game } from '../src/game/Game.js';

const players = ['ana', 'ben', 'cleo', 'dan'];

/** One round with everyone eligible; `history` = earlier rounds, this one is `current`. */
function round(opts: {
  current: Record<string, Outcome>;
  base?: Record<string, number>;
  history?: Record<string, Outcome>[];
  totals?: Record<string, number>;
  golden?: boolean;
  eligible?: string[];
}) {
  return computeRoundBonuses({
    eligible: opts.eligible ?? players,
    basePoints: opts.base ?? {},
    history: [...(opts.history ?? []), opts.current],
    totalsBefore: opts.totals ?? {},
    golden: opts.golden ?? false,
  });
}

const kinds = (result: ReturnType<typeof round>, p: string) => result.bonuses[p]!.map((b) => [b.kind, b.points]);

describe('round bonuses', () => {
  it('doubles the base points on the golden round', () => {
    const r = round({ current: { ana: 'correct', ben: 'correct', cleo: 'wrong', dan: 'none' }, base: { ana: 10, ben: 9 }, golden: true });
    expect(r.points).toEqual({ ana: 20, ben: 18, cleo: 0, dan: 0 });
    expect(kinds(r, 'ana')).toEqual([['golden', 10]]);
  });

  it('gives +2 from the 3rd correct answer in a row, rounds sat out do not break it', () => {
    const c = { ana: 'correct', ben: 'correct' } as const;
    const two = round({ current: c, history: [c], base: { ana: 10, ben: 9 } });
    expect(kinds(two, 'ana')).toEqual([]);
    const three = round({ current: c, history: [c, { ben: 'correct' }, c], base: { ana: 10, ben: 9 } });
    expect(kinds(three, 'ana')).toEqual([['streak', 2]]);
    expect(three.bonuses.ana![0]!.label).toBe('Série de 3');
    expect(kinds(three, 'ben')).toEqual([['streak', 2]]);
    const broken = round({ current: c, history: [c, { ana: 'wrong', ben: 'correct' }, c], base: { ana: 10 } });
    expect(kinds(broken, 'ana')).toEqual([]);
  });

  it('gives +5 to a player who finds the song alone', () => {
    const r = round({ current: { ana: 'wrong', ben: 'correct', cleo: 'none', dan: 'wrong' }, base: { ben: 10 } });
    expect(kinds(r, 'ben')).toEqual([['solo', 5]]);
    expect(r.points.ben).toBe(15);
    const solo = round({ current: { ana: 'correct' }, eligible: ['ana'], base: { ana: 10 } });
    expect(kinds(solo, 'ana')).toEqual([]);
  });

  it('gives +1 on a correct answer to the 2 last of the ranking, only when behind', () => {
    const totals = { ana: 30, ben: 20, cleo: 5, dan: 0 };
    const all = { ana: 'correct', ben: 'correct', cleo: 'correct', dan: 'correct' } as const;
    const r = round({ current: all, totals, base: { ana: 10, ben: 9, cleo: 8, dan: 7 } });
    expect(kinds(r, 'cleo')).toEqual([['catchUp', 1]]);
    expect(kinds(r, 'dan')).toEqual([['catchUp', 1]]);
    expect(kinds(r, 'ben')).toEqual([]);
    const start = round({ current: all, base: { ana: 10, ben: 9, cleo: 8, dan: 7 } });
    expect(Object.values(start.bonuses).flat()).toEqual([]);
  });

  it('takes 2 points every 3 rounds without a correct answer, except from the last', () => {
    const miss = { ana: 'wrong', ben: 'none', cleo: 'wrong', dan: 'correct' } as const;
    const totals = { ana: 12, ben: 1, cleo: 0, dan: 40 };
    const r = round({ current: miss, history: [miss, miss], totals, base: { dan: 10 } });
    expect(kinds(r, 'ana')).toEqual([['missStreak', -2]]);
    expect(r.points.ana).toBe(-2);
    expect(kinds(r, 'ben')).toEqual([['missStreak', -1]]); // never below 0 in total
    expect(kinds(r, 'cleo')).toEqual([]); // last of the ranking
    const fourth = round({ current: miss, history: [miss, miss, miss], totals, base: { dan: 10 } });
    expect(kinds(fourth, 'ana')).toEqual([]);
  });
});

describe('bonuses in a game', () => {
  const tracks: Track[] = Array.from({ length: 6 }, (_, i) => ({
    id: `t${i}`,
    title: `T${i}`,
    artist: 'A',
    previewUrl: 'x',
    coverUrl: '',
  }));
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('picks one golden round after the first, announced to everyone', () => {
    const game = new Game({ tracks, maxRounds: 5, autoNextSeconds: 0 });
    game.joinPlayer('a', 'A');
    game.startGame();
    const golden = game.goldenRoundIndex!;
    expect(golden).toBeGreaterThanOrEqual(1);
    expect(golden).toBeLessThan(5);
    for (let i = 0; i < 5; i++) {
      expect(game.hostState().golden).toBe(i === golden);
      expect(game.playerState('a').golden).toBe(i === golden);
      game.submitAnswer('a', i, game.currentTrack!.id);
      expect(game.scores[i]!.a).toBe((i === golden ? 20 : 10) + (i >= 2 ? 2 : 0)); // + streak from the 3rd
      game.nextRound();
    }
    game.dispose();
  });

  it('shows the bonuses in the reveal and keeps streaks right after a restart', () => {
    const game = new Game({ tracks, maxRounds: 5, autoNextSeconds: 0 });
    game.goldenRoundIndex = null;
    for (const p of ['a', 'b', 'c']) game.joinPlayer(p, p.toUpperCase());
    game.startGame();
    game.goldenRoundIndex = null;
    const play = (i: number) => {
      game.submitAnswer('a', i, game.currentTrack!.id);
      game.submitAnswer('b', i, 'nope');
      game.audioEnded();
    };
    play(0);
    expect(game.hostState().reveal!.roundScores.find((s) => s.playerId === 'a')).toMatchObject({
      points: 15,
      basePoints: 10,
      bonuses: [{ kind: 'solo', points: 5 }],
    });
    game.nextRound();
    play(1);
    game.nextRound();
    play(2);
    expect(game.playerState('a').lastRound!.bonuses.map((b) => b.kind)).toEqual(['streak', 'solo']);
    game.restartRound();
    play(2);
    expect(game.scores[2]!.a).toBe(17); // 10 + streak 2 + solo 5, not counted twice
    game.dispose();
  });

  it('can be turned off in the lobby', () => {
    const game = new Game({ tracks, maxRounds: 5, autoNextSeconds: 0 });
    game.joinPlayer('a', 'A');
    game.joinPlayer('b', 'B');
    expect(game.configure({ bonuses: false })).toBe(true);
    game.startGame();
    expect(game.hostState().golden).toBe(false);
    for (let i = 0; i < 5; i++) {
      game.submitAnswer('a', i, game.currentTrack!.id);
      game.audioEnded();
      expect(game.scores[i]!.a).toBe(10);
      game.nextRound();
    }
  });
});
