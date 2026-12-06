/** Shared protocol types between the backend and the frontend. */

export type GamePhase = 'LOBBY' | 'PLAYING_QCM' | 'REVEAL' | 'FINISHED';

export interface Track {
  id: string;
  title: string;
  artist: string;
  previewUrl: string;
  coverUrl: string;
  /** Optional Deezer track id, used to refresh expiring preview URLs. */
  deezerId?: number;
  /**
   * Optional free-text Deezer query, when the displayed title/artist differ from
   * the recording (e.g. "Friends - The Rembrandts" → "I'll Be There for You The Rembrandts").
   */
  search?: string;
  /** Funny wrong answers (pun, ad reference…); one may replace a wrong choice in the MCQ. */
  jokes?: string[];
  /**
   * Set by `npm run playlist:validate`: true = preview checked OK,
   * false = wrong or missing audio (never played in a game).
   */
  validate?: boolean;
}

export interface Choice {
  /** Track id of the proposed answer. */
  id: string;
  /** "Title - Artist" */
  label: string;
}

/**
 * Status of a player within the current round.
 * - idle: not playing the current round (lobby, reveal, or joined mid-round)
 * - answering: eligible, connected, has not validated yet
 * - answered: validated an answer
 * - waiting: disconnected before answering, server waits up to 15s
 * - absent: did not come back in time, ignored for the rest of the round
 */
export type PlayerRoundStatus = 'idle' | 'answering' | 'answered' | 'waiting' | 'absent';

export interface PlayerSummary {
  id: string;
  name: string;
  connected: boolean;
  status: PlayerRoundStatus;
  score: number;
}

export interface LeaderboardEntry {
  playerId: string;
  name: string;
  score: number;
  rank: number;
}

export interface BonusLine {
  kind: 'golden' | 'streak' | 'solo' | 'catchUp' | 'missStreak';
  label: string;
  /** Negative for a penalty. */
  points: number;
}

export interface RoundScoreEntry {
  playerId: string;
  name: string;
  /** Total of the round: base points + bonuses - penalties. */
  points: number;
  /** Points from the answer alone (10, 9, 8…). */
  basePoints: number;
  bonuses: BonusLine[];
  correct: boolean;
  answered: boolean;
}

export interface RevealPayload {
  roundIndex: number;
  correctTrack: Track;
  roundScores: RoundScoreEntry[];
  leaderboard: LeaderboardEntry[];
}

export interface AudioStartPayload {
  previewUrl: string;
  roundIndex: number;
}

export interface PlaylistInfo {
  id: string;
  name: string;
  trackCount: number;
}

export interface GameSettings {
  /** Selected playlists, shuffled together. */
  playlistIds: string[];
  /** Rounds per game; 0 = the whole playlist. */
  rounds: number;
  /** Propose a joke answer when the track has some. */
  jokes: boolean;
  /** Seconds on the reveal screen before the next round starts by itself; 0 = manual. */
  autoNextSeconds: number;
  /** Streaks, golden round, alone against all, miss-streak penalty, catch-up bonus. */
  bonuses: boolean;
}

/** Snapshot of the room for the TV screen. Never contains the current track title while playing. */
export interface HostState {
  role: 'host';
  phase: GamePhase;
  roundIndex: number;
  totalRounds: number;
  /** A fresh preview URL is being fetched before the next round starts. */
  loading: boolean;
  playlists: PlaylistInfo[];
  settings: GameSettings;
  players: PlayerSummary[];
  /** Present while PLAYING_QCM, so a refreshed host can resume audio. */
  audio: (AudioStartPayload & { elapsedMs: number }) | null;
  /** Remaining milliseconds before the 32s safety timer ends the round. */
  remainingMs: number | null;
  /** During REVEAL: time left before the next round starts by itself. */
  nextRoundInMs: number | null;
  reveal: RevealPayload | null;
  /** The current round is the golden round (points doubled). */
  golden: boolean;
  leaderboard: LeaderboardEntry[];
}

export interface PlayerState {
  role: 'player';
  phase: GamePhase;
  roundIndex: number;
  totalRounds: number;
  me: PlayerSummary | null;
  /** Changes every time a round starts (also on restart). */
  roundId: number | null;
  /** Choices for the current round, in this player's own order. Null when not eligible. */
  choices: Choice[] | null;
  /** Choice validated by this player in the current round. */
  answerId: string | null;
  remainingMs: number | null;
  /** During REVEAL: time left before the next round starts by itself. */
  nextRoundInMs: number | null;
  /** This player's result once the round is revealed. */
  lastRound: { correctLabel: string; points: number; correct: boolean; bonuses: BonusLine[] } | null;
  /** The current round is the golden round (points doubled). */
  golden: boolean;
  leaderboard: LeaderboardEntry[];
}

export type RoomState = HostState | PlayerState;

export interface ServerToClientEvents {
  'room:state': (state: RoomState) => void;
  'audio:start': (payload: AudioStartPayload) => void;
  'audio:stop': () => void;
  'round:reveal': (payload: RevealPayload) => void;
  'player:error': (payload: { message: string }) => void;
}

export interface ClientToServerEvents {
  'host:join': () => void;
  'host:configure': (settings: Partial<GameSettings>) => void;
  'host:startGame': () => void;
  'host:nextRound': () => void;
  'host:restartRound': () => void;
  'host:skipRound': () => void;
  'host:audioEnded': (payload?: { roundIndex: number }) => void;
  'host:audioPlaying': (payload: { roundIndex: number; remainingMs: number }) => void;
  'host:newGame': () => void;
  'player:join': (payload: { playerId: string; name: string }) => void;
  'qcm:answer': (payload: { roundIndex: number; choiceId: string }) => void;
}

export const ROUND_SAFETY_TIMEOUT_MS = 32_000;
export const RECONNECT_GRACE_MS = 15_000;
/** Points for the 1st correct answer of a round; each next correct answer gets 1 less. */
export const POINTS_FIRST_CORRECT = 10;
/** Minimum for any correct answer (11th and later correct answers). */
export const POINTS_MIN_CORRECT = 1;
/** Correct answers in a row from which each one earns STREAK_BONUS. */
export const STREAK_MIN = 3;
export const STREAK_BONUS = 2;
/** Bonus when a single player finds the song. */
export const SOLO_BONUS = 5;
/** Bonus on a correct answer for the 2 last players of the ranking. */
export const CATCH_UP_BONUS = 1;
/** Every MISS_STREAK_LENGTH rounds in a row without a correct answer: -MISS_STREAK_PENALTY. */
export const MISS_STREAK_LENGTH = 3;
export const MISS_STREAK_PENALTY = 2;

/** Points for the n-th correct answer of a round (0-based rank, by arrival order). */
export function pointsForCorrectRank(rank: number): number {
  return Math.max(POINTS_MIN_CORRECT, POINTS_FIRST_CORRECT - rank);
}
export const MAX_NAME_LENGTH = 20;

export function formatChoiceLabel(track: Pick<Track, 'title' | 'artist'>): string {
  return `${track.title} - ${track.artist}`;
}
