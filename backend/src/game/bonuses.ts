import {
  CATCH_UP_BONUS,
  MISS_STREAK_LENGTH,
  MISS_STREAK_PENALTY,
  SOLO_BONUS,
  STREAK_BONUS,
  STREAK_MIN,
  type BonusLine,
} from '@blindtest/shared';

/** What a player did in a round they took part in. */
export type Outcome = 'correct' | 'wrong' | 'none';

export interface RoundBonusInput {
  /** Players who took part in the round. */
  eligible: string[];
  /** Base points of the round (10, 9, 8… for correct answers, 0 otherwise). */
  basePoints: Record<string, number>;
  /** Outcome of every past round, this one included, oldest first. */
  history: Record<string, Outcome>[];
  /** Total score of each player before this round. */
  totalsBefore: Record<string, number>;
  golden: boolean;
}

export interface RoundBonusResult {
  points: Record<string, number>;
  bonuses: Record<string, BonusLine[]>;
}

/** Consecutive rounds (ending with the last one) matching `test`, skipping rounds the player sat out. */
function trailing(history: Record<string, Outcome>[], playerId: string, test: (o: Outcome) => boolean): number {
  let count = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const outcome = history[i]![playerId];
    if (outcome === undefined) continue; // joined later or not connected at round start
    if (!test(outcome)) break;
    count++;
  }
  return count;
}

/**
 * Bonuses and penalties of a round, on top of the base points:
 * - Golden round: base points doubled for everyone.
 * - Streak: +2 for each correct answer from the 3rd in a row.
 * - Alone against all: +5 when a single player finds the song (2+ players).
 * - Catch-up: +1 on a correct answer for the 2 last players of the ranking (3+ players,
 *   only if they are behind the leader).
 * - Miss streak: -2 every 3 rounds in a row without a correct answer (wrong or
 *   no answer), except for the last player of the ranking; never below 0.
 */
export function computeRoundBonuses(input: RoundBonusInput): RoundBonusResult {
  const { eligible, basePoints, history, totalsBefore, golden } = input;
  const current = history[history.length - 1] ?? {};
  const correctPlayers = eligible.filter((p) => current[p] === 'correct');
  const total = (p: string) => totalsBefore[p] ?? 0;

  // The two last of the ranking before this round (only meaningful with 3+ players).
  const byScore = [...eligible].sort((a, b) => total(a) - total(b) || a.localeCompare(b));
  const lowest = Math.min(...eligible.map(total));
  const highest = Math.max(...eligible.map(total));
  // Only when they are actually behind (not at the start, when everyone is at 0).
  const lastTwo = new Set(
    eligible.length >= 3 ? byScore.slice(0, 2).filter((p) => total(p) < highest) : [],
  );

  const points: Record<string, number> = {};
  const bonuses: Record<string, BonusLine[]> = {};
  for (const playerId of eligible) {
    const base = basePoints[playerId] ?? 0;
    const lines: BonusLine[] = [];
    if (golden && base > 0) lines.push({ kind: 'golden', label: 'Manche dorée ×2', points: base });

    if (current[playerId] === 'correct') {
      const streak = trailing(history, playerId, (o) => o === 'correct');
      if (streak >= STREAK_MIN) lines.push({ kind: 'streak', label: `Série de ${streak}`, points: STREAK_BONUS });
      if (correctPlayers.length === 1 && eligible.length >= 2) {
        lines.push({ kind: 'solo', label: 'Seul contre tous', points: SOLO_BONUS });
      }
      if (lastTwo.has(playerId)) lines.push({ kind: 'catchUp', label: 'Bonus remontée', points: CATCH_UP_BONUS });
    } else {
      const misses = trailing(history, playerId, (o) => o !== 'correct');
      // Nobody is "last" while everyone is tied (e.g. at the start).
      const isLast = total(playerId) === lowest && lowest < highest;
      if (misses > 0 && misses % MISS_STREAK_LENGTH === 0 && !isLast) {
        const penalty = Math.min(MISS_STREAK_PENALTY, total(playerId));
        if (penalty > 0) lines.push({ kind: 'missStreak', label: `${misses} ratés d'affilée`, points: -penalty });
      }
    }

    bonuses[playerId] = lines;
    points[playerId] = base + lines.reduce((sum, line) => sum + line.points, 0);
  }
  return { points, bonuses };
}
