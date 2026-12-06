import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@blindtest/shared';
import { Game, type GameNotifier } from '../src/game/Game.js';

const tracks: Track[] = Array.from({ length: 6 }, (_, i) => ({
  id: `t${i}`,
  title: `Title ${i}`,
  artist: `Artist ${i}`,
  previewUrl: `https://cdn.example/${i}.mp3`,
  coverUrl: `https://cdn.example/${i}.jpg`,
}));

function setup(options: { maxRounds?: number; players?: string[] } = {}) {
  const notifier = {
    stateChanged: vi.fn(),
    audioStart: vi.fn(),
    audioStop: vi.fn(),
    reveal: vi.fn(),
  } satisfies GameNotifier;
  const game = new Game({ tracks, notifier, maxRounds: options.maxRounds ?? 3, autoNextSeconds: 0, bonuses: false });
  for (const id of options.players ?? ['alice', 'bob', 'carol']) game.joinPlayer(id, id.toUpperCase());
  return { game, notifier };
}

/** Choice ids as seen by one player. */
const correctId = (game: Game) => game.currentTrack!.id;
const wrongId = (game: Game, playerId: string) =>
  game.playerState(playerId).choices!.find((c) => c.id !== correctId(game))!.id;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('state transitions', () => {
  it('goes LOBBY → PLAYING_QCM → REVEAL → … → FINISHED', () => {
    const { game, notifier } = setup({ maxRounds: 2 });
    expect(game.phase).toBe('LOBBY');

    expect(game.startGame()).toBe(true);
    expect(game.phase).toBe('PLAYING_QCM');
    expect(game.roundIndex).toBe(0);
    expect(notifier.audioStart).toHaveBeenCalledWith({ previewUrl: game.currentTrack!.previewUrl, roundIndex: 0 });

    game.audioEnded(0);
    expect(game.phase).toBe('REVEAL');
    expect(notifier.audioStop).toHaveBeenCalledTimes(1);
    expect(notifier.reveal).toHaveBeenCalledTimes(1);

    game.nextRound();
    expect(game.phase).toBe('PLAYING_QCM');
    expect(game.roundIndex).toBe(1);

    game.audioEnded(1);
    game.nextRound();
    expect(game.phase).toBe('FINISHED');

    game.newGame();
    expect(game.phase).toBe('LOBBY');
    expect(game.scores).toEqual({});
  });

  it('rejects out-of-order transitions', () => {
    const { game } = setup();
    expect(game.nextRound()).toBe(false);
    expect(game.audioEnded()).toBe(false);
    expect(game.restartRound()).toBe(false);
    game.startGame();
    expect(game.startGame()).toBe(false);
    expect(game.nextRound()).toBe(false);
  });

  it('gives every player the same 4 choices, each in their own order', () => {
    const { game } = setup({ players: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] });
    game.startGame();
    const orders = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => game.playerState(id).choices!);
    for (const choices of orders) {
      expect(choices).toHaveLength(4);
      expect(choices.map((c) => c.id)).toContain(correctId(game));
      expect(choices.map((c) => c.id).sort()).toEqual(orders[0]!.map((c) => c.id).sort());
      expect(choices.find((c) => c.id === correctId(game))!.label).toBe(
        `${game.currentTrack!.title} - ${game.currentTrack!.artist}`,
      );
    }
    const distinctOrders = new Set(orders.map((choices) => choices.map((c) => c.id).join()));
    expect(distinctOrders.size).toBeGreaterThan(1);
  });

  it('ends the round when every eligible player has answered', () => {
    const { game } = setup();
    game.startGame();
    game.submitAnswer('alice', 0, correctId(game));
    game.submitAnswer('bob', 0, correctId(game));
    expect(game.phase).toBe('PLAYING_QCM');
    game.submitAnswer('carol', 0, wrongId(game, 'carol'));
    expect(game.phase).toBe('REVEAL');
  });

  it('ends the round after the 32s safety timer', () => {
    const { game } = setup();
    game.startGame();
    vi.advanceTimersByTime(31_999);
    expect(game.phase).toBe('PLAYING_QCM');
    vi.advanceTimersByTime(1);
    expect(game.phase).toBe('REVEAL');
  });

  it('goes straight to REVEAL when no player is eligible', () => {
    const { game, notifier } = setup({ players: [] });
    game.startGame();
    expect(game.phase).toBe('REVEAL');
    expect(notifier.audioStart).not.toHaveBeenCalled();
  });

  it('ignores an audio:ended from a previous round', () => {
    const { game } = setup();
    game.startGame();
    game.audioEnded(0);
    game.nextRound();
    expect(game.audioEnded(0)).toBe(false);
    expect(game.phase).toBe('PLAYING_QCM');
  });

  it('lets a player who joins mid-round play from the next round', () => {
    const { game } = setup();
    game.startGame();
    game.joinPlayer('dave', 'Dave');
    expect(game.playerState('dave').choices).toBeNull();
    expect(game.submitAnswer('dave', 0, correctId(game))).toBe(false);
    game.audioEnded();
    game.nextRound();
    expect(game.playerState('dave').choices).toHaveLength(4);
  });

  it('skipRound reveals during a round and advances during REVEAL', () => {
    const { game } = setup();
    game.startGame();
    game.skipRound();
    expect(game.phase).toBe('REVEAL');
    game.skipRound();
    expect(game.phase).toBe('PLAYING_QCM');
    expect(game.roundIndex).toBe(1);
  });

  it('waits for a fresh preview URL before starting a round', async () => {
    const prepareTrack = vi.fn(async (t: Track) => ({ ...t, previewUrl: `${t.previewUrl}?fresh` }));
    const audioStart = vi.fn();
    const game = new Game({ tracks, prepareTrack, notifier: { audioStart } });
    game.joinPlayer('alice', 'Alice');
    game.startGame();
    expect(game.phase).toBe('LOBBY');
    expect(game.hostState().loading).toBe(true);
    expect(game.startGame()).toBe(false);
    await vi.waitFor(() => expect(game.phase).toBe('PLAYING_QCM'));
    expect(audioStart.mock.calls[0]![0].previewUrl).toMatch(/\?fresh$/);
    expect(game.hostState().loading).toBe(false);
  });
});

describe('scoring', () => {
  it('gives 10 points to the first correct answer, then 9, 8… and 0 for a wrong one', () => {
    const { game } = setup({ players: ['alice', 'bob', 'carol', 'dave'] });
    game.startGame();
    game.submitAnswer('bob', 0, wrongId(game, 'bob'));
    game.submitAnswer('carol', 0, correctId(game));
    game.submitAnswer('alice', 0, correctId(game));
    game.audioEnded(); // dave never answers
    expect(game.scores[0]).toEqual({ bob: 0, carol: 10, alice: 9, dave: 0 });

    const reveal = game.hostState().reveal!;
    expect(reveal.correctTrack.id).toBe(game.currentTrack!.id);
    expect(reveal.roundScores.map((s) => [s.playerId, s.points])).toEqual([
      ['carol', 10],
      ['alice', 9],
      ['bob', 0],
      ['dave', 0],
    ]);
    expect(reveal.leaderboard[0]).toMatchObject({ playerId: 'carol', score: 10, rank: 1 });
  });

  it('goes down one point per correct answer, never below 1', () => {
    const ids = Array.from({ length: 12 }, (_, i) => `p${i}`);
    const { game } = setup({ players: ids });
    game.startGame();
    for (const id of ids) game.submitAnswer(id, 0, correctId(game));
    expect(ids.map((id) => game.scores[0]![id])).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1, 1]);
  });

  it('does not count wrong answers in the ranking', () => {
    const { game } = setup();
    game.startGame();
    game.submitAnswer('alice', 0, wrongId(game, 'alice'));
    game.submitAnswer('bob', 0, correctId(game));
    game.submitAnswer('carol', 0, correctId(game));
    expect(game.scores[0]).toEqual({ alice: 0, bob: 10, carol: 9 });
  });

  it('accepts only one answer per player and round', () => {
    const { game } = setup();
    game.startGame();
    expect(game.submitAnswer('alice', 0, wrongId(game, 'alice'))).toBe(true);
    expect(game.submitAnswer('alice', 0, correctId(game))).toBe(false);
    game.submitAnswer('bob', 0, correctId(game));
    expect(game.scores[0]).toEqual({ alice: 0, bob: 10 });
  });

  it('rejects answers for another round or outside the proposed choices', () => {
    const { game } = setup();
    game.startGame();
    expect(game.submitAnswer('alice', 1, correctId(game))).toBe(false);
    expect(game.submitAnswer('alice', 0, 'not-a-choice')).toBe(false);
    expect(game.submitAnswer('stranger', 0, correctId(game))).toBe(false);
  });

  it('sums scores across rounds and hides the current round until reveal', () => {
    const { game } = setup();
    game.startGame();
    game.submitAnswer('alice', 0, correctId(game));
    game.audioEnded();
    game.nextRound();
    game.submitAnswer('alice', 1, correctId(game));
    expect(game.playerState('alice').me!.score).toBe(10);
    game.audioEnded();
    expect(game.playerState('alice').me!.score).toBe(20);
    expect(game.playerState('alice').lastRound).toMatchObject({ points: 10, correct: true });
  });
});

describe('restartRound', () => {
  it('wipes only the current round scores and replays it from 0s', () => {
    const { game, notifier } = setup();
    game.startGame();
    game.submitAnswer('alice', 0, correctId(game));
    game.audioEnded();
    game.nextRound();
    const track = game.currentTrack;
    game.submitAnswer('bob', 1, correctId(game));
    game.submitAnswer('alice', 1, correctId(game));
    vi.advanceTimersByTime(20_000);

    game.restartRound();
    expect(game.phase).toBe('PLAYING_QCM');
    expect(game.roundIndex).toBe(1);
    expect(game.currentTrack).toBe(track);
    expect(game.scores[0]).toEqual({ alice: 10, bob: 0, carol: 0 });
    expect(game.scores[1]).toBeUndefined();
    expect(game.playerState('alice').answerId).toBeNull();
    expect(game.hostState().remainingMs).toBe(32_000);
    expect(notifier.audioStart).toHaveBeenLastCalledWith({ previewUrl: track!.previewUrl, roundIndex: 1 });

    // Old timer was cleared: the round lasts a full 32s again.
    vi.advanceTimersByTime(31_000);
    expect(game.phase).toBe('PLAYING_QCM');

    // Answers are accepted again, and "first correct" is computed afresh.
    game.submitAnswer('alice', 1, correctId(game));
    game.submitAnswer('bob', 1, correctId(game));
    game.audioEnded();
    expect(game.scores[1]).toEqual({ alice: 10, bob: 9, carol: 0 });
    expect(game.totalScore('alice')).toBe(20);
  });

  it('can replay a round that was already revealed', () => {
    const { game } = setup();
    game.startGame();
    game.submitAnswer('alice', 0, correctId(game));
    game.audioEnded();
    game.restartRound();
    expect(game.phase).toBe('PLAYING_QCM');
    expect(game.roundIndex).toBe(0);
    expect(game.scores[0]).toBeUndefined();
    expect(game.totalScore('alice')).toBe(0);
  });
});

describe('player disconnection', () => {
  it('marks a disconnected player "waiting", then "absent" after 15s', () => {
    const { game } = setup();
    game.startGame();
    game.submitAnswer('alice', 0, correctId(game));
    game.submitAnswer('bob', 0, correctId(game));
    game.disconnectPlayer('carol');
    expect(game.playerStatus('carol')).toBe('waiting');
    expect(game.phase).toBe('PLAYING_QCM'); // still waiting for carol

    vi.advanceTimersByTime(14_999);
    expect(game.playerStatus('carol')).toBe('waiting');
    vi.advanceTimersByTime(1);
    // carol is now absent → everyone left has answered → round ends.
    expect(game.phase).toBe('REVEAL');
    expect(game.scores[0]!.carol).toBe(0);
  });

  it('shows "absent" while others are still answering', () => {
    const { game } = setup();
    game.startGame();
    game.disconnectPlayer('carol');
    vi.advanceTimersByTime(15_000);
    expect(game.playerStatus('carol')).toBe('absent');
    expect(game.hostState().players.find((p) => p.id === 'carol')!.status).toBe('absent');
    expect(game.phase).toBe('PLAYING_QCM');
  });

  it('lets a player who reconnects within 15s keep playing with the same choices', () => {
    const { game } = setup();
    game.startGame();
    const before = game.playerState('carol').choices;
    game.disconnectPlayer('carol');
    vi.advanceTimersByTime(10_000);
    game.joinPlayer('carol', 'CAROL');
    expect(game.playerStatus('carol')).toBe('answering');
    expect(game.playerState('carol').choices).toEqual(before);
    vi.advanceTimersByTime(10_000);
    expect(game.playerStatus('carol')).toBe('answering');
    expect(game.submitAnswer('carol', 0, correctId(game))).toBe(true);
  });

  it('ends the round on audio end without waiting for the reconnection', () => {
    const { game } = setup();
    game.startGame();
    game.submitAnswer('alice', 0, correctId(game));
    game.submitAnswer('bob', 0, correctId(game));
    game.disconnectPlayer('carol');
    vi.advanceTimersByTime(3_000);
    game.audioEnded(0);
    expect(game.phase).toBe('REVEAL');
    // The pending grace timer must not fire later on.
    vi.advanceTimersByTime(20_000);
    expect(game.phase).toBe('REVEAL');
  });

  it('ends the round on the 32s timer even while a player is waiting', () => {
    const { game } = setup();
    game.startGame();
    vi.advanceTimersByTime(25_000);
    game.submitAnswer('alice', 0, correctId(game));
    game.submitAnswer('bob', 0, correctId(game));
    game.disconnectPlayer('carol'); // grace would end at 40s
    vi.advanceTimersByTime(7_000);
    expect(game.phase).toBe('REVEAL');
  });

  it('keeps an absent player out of the current round but back in the next one', () => {
    const { game } = setup();
    game.startGame();
    game.disconnectPlayer('carol');
    vi.advanceTimersByTime(15_000);
    game.joinPlayer('carol', 'CAROL');
    expect(game.playerStatus('carol')).toBe('absent');
    expect(game.playerState('carol').choices).toBeNull();
    expect(game.submitAnswer('carol', 0, correctId(game))).toBe(false);

    game.submitAnswer('alice', 0, correctId(game));
    game.submitAnswer('bob', 0, correctId(game));
    expect(game.phase).toBe('REVEAL');
    game.nextRound();
    expect(game.playerStatus('carol')).toBe('answering');
    expect(game.playerState('carol').choices).toHaveLength(4);
  });

  it('keeps the answer of a player who disconnects after answering', () => {
    const { game } = setup();
    game.startGame();
    game.submitAnswer('carol', 0, correctId(game));
    game.disconnectPlayer('carol');
    expect(game.playerStatus('carol')).toBe('answered');
    game.audioEnded();
    expect(game.scores[0]!.carol).toBe(10);
  });

  it('only counts a player as gone when their last tab closes', () => {
    const { game } = setup();
    game.joinPlayer('alice', 'ALICE'); // second tab
    game.startGame();
    game.disconnectPlayer('alice');
    expect(game.playerStatus('alice')).toBe('answering');
    game.disconnectPlayer('alice');
    expect(game.playerStatus('alice')).toBe('waiting');
  });

  it('removes players who leave the lobby', () => {
    const { game } = setup();
    game.disconnectPlayer('carol');
    expect(game.hasPlayer('carol')).toBe(false);
  });
});

describe('host snapshot', () => {
  it('never exposes the current track title while playing', () => {
    const { game } = setup();
    game.startGame();
    const json = JSON.stringify(game.hostState());
    expect(json).not.toContain(game.currentTrack!.title);
    expect(game.hostState().audio).toMatchObject({ roundIndex: 0, previewUrl: game.currentTrack!.previewUrl });
  });
});

describe('countdown', () => {
  it('follows the real end of the audio reported by the host', () => {
    const { game } = setup();
    game.startGame();
    expect(game.hostState().remainingMs).toBe(32_000);
    vi.advanceTimersByTime(500);
    expect(game.audioPlaying(0, 29_500)).toBe(true);
    expect(game.hostState().remainingMs).toBe(29_500);
    expect(game.playerState('alice').remainingMs).toBe(29_500);
    expect(game.audioPlaying(1, 10_000)).toBe(false);
    // Never beyond the 32s safety timer.
    game.audioPlaying(0, 60_000);
    expect(game.hostState().remainingMs).toBe(31_500);
  });
});

describe('player snapshot', () => {
  it('gives a new roundId when a round is restarted', () => {
    const { game } = setup();
    game.startGame();
    const first = game.playerState('alice').roundId;
    vi.advanceTimersByTime(1_000);
    game.restartRound();
    expect(game.playerState('alice').roundId).not.toBe(first);
  });
});

describe('automatic next round', () => {
  it('starts the next round 10s after the reveal, and finishes after the last one', () => {
    const game = new Game({ tracks, maxRounds: 2 });
    game.joinPlayer('alice', 'Alice');
    game.startGame();
    game.audioEnded();
    expect(game.phase).toBe('REVEAL');
    expect(game.hostState().nextRoundInMs).toBe(10_000);
    vi.advanceTimersByTime(9_999);
    expect(game.phase).toBe('REVEAL');
    vi.advanceTimersByTime(1);
    expect(game.phase).toBe('PLAYING_QCM');
    expect(game.roundIndex).toBe(1);
    expect(game.hostState().nextRoundInMs).toBeNull();
    game.audioEnded();
    vi.advanceTimersByTime(10_000);
    expect(game.phase).toBe('FINISHED');
  });

  it('is cancelled by a manual next round or a restart', () => {
    const game = new Game({ tracks, maxRounds: 3 });
    game.joinPlayer('alice', 'Alice');
    game.startGame();
    game.audioEnded();
    vi.advanceTimersByTime(5_000);
    game.nextRound();
    expect(game.roundIndex).toBe(1);
    vi.advanceTimersByTime(6_000);
    expect(game.roundIndex).toBe(1); // no double jump
    game.audioEnded();
    game.restartRound();
    vi.advanceTimersByTime(10_000);
    expect(game.phase).toBe('PLAYING_QCM');
    expect(game.roundIndex).toBe(1);
    game.dispose();
  });

  it('can be turned off in the lobby', () => {
    const game = new Game({ tracks });
    game.joinPlayer('alice', 'Alice');
    expect(game.configure({ autoNextSeconds: 0 })).toBe(true);
    game.startGame();
    game.audioEnded();
    vi.advanceTimersByTime(60_000);
    expect(game.phase).toBe('REVEAL');
    expect(game.hostState().nextRoundInMs).toBeNull();
  });
});
