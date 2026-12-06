import {
  MAX_NAME_LENGTH,
  RECONNECT_GRACE_MS,
  ROUND_SAFETY_TIMEOUT_MS,
  formatChoiceLabel,
  pointsForCorrectRank,
  type Choice,
  type GamePhase,
  type BonusLine,
  type GameSettings,
  type PlaylistInfo,
  type HostState,
  type LeaderboardEntry,
  type PlayerRoundStatus,
  type PlayerState,
  type PlayerSummary,
  type RevealPayload,
  type Track,
} from '@blindtest/shared';
import { sample, shuffle } from './random.js';
import { computeRoundBonuses, type Outcome } from './bonuses.js';

const DEFAULT_AUTO_NEXT_SECONDS = 10;

/** Side effects the game asks the transport layer (Socket.io) to perform. */
export interface GameNotifier {
  /** Something changed: every client should receive a fresh `room:state`. */
  stateChanged(): void;
  audioStart(payload: { previewUrl: string; roundIndex: number }): void;
  audioStop(): void;
  reveal(payload: RevealPayload): void;
}

export interface Playlist {
  id: string;
  name: string;
  tracks: Track[];
}

export interface GameOptions {
  /** Available playlists; the host picks one in the lobby. */
  playlists?: Playlist[];
  /** Shortcut for a single playlist (tests). */
  tracks?: Track[];
  notifier?: Partial<GameNotifier>;
  random?: () => number;
  roundTimeoutMs?: number;
  reconnectGraceMs?: number;
  /** Default number of rounds per game (capped by the playlist size). */
  maxRounds?: number;
  /** Offer a joke answer when the track has some (default true). */
  jokes?: boolean;
  /** Seconds on the reveal screen before the next round starts by itself (0 = wait for the host). */
  autoNextSeconds?: number;
  /** Streaks, golden round, alone against all, penalties, catch-up (default true). */
  bonuses?: boolean;
  /**
   * Called right before a round starts, to fetch a fresh preview URL
   * (Deezer preview links expire after ~30 minutes). Errors are swallowed:
   * the stored URL is used and the host can skip the round on audio error.
   */
  prepareTrack?: (track: Track) => Promise<Track>;
}

interface Player {
  id: string;
  name: string;
  /** Number of open sockets for this player (a phone may open several tabs). */
  connections: number;
}

interface Answer {
  choiceId: string;
  correct: boolean;
}

interface Round {
  index: number;
  track: Track;
  startedAt: number;
  /** Same 4 options for everyone, in a different order per player. */
  choicesByPlayer: Map<string, Choice[]>;
  /** Players taking part in this round, fixed at round start. */
  eligible: Set<string>;
  /** Insertion order = arrival order of `qcm:answer`. */
  answers: Map<string, Answer>;
  absent: Set<string>;
  /** When the host's audio will reach its end, as reported by the host. */
  audioEndsAt: number | null;
  roundTimer: ReturnType<typeof setTimeout> | null;
  graceTimers: Map<string, ReturnType<typeof setTimeout>>;
}

/** Choice id of the joke answer: never a track id, so always wrong. */
export const JOKE_CHOICE_ID = '__joke__';

export type JoinResult = { ok: true } | { ok: false; error: string };

export class Game {
  phase: GamePhase = 'LOBBY';
  roundIndex = -1;
  /** scores[roundIndex][playerId] = points earned in that round. */
  scores: Record<number, Record<string, number>> = {};

  private readonly players = new Map<string, Player>();
  private readonly playlists: Playlist[];
  private playlistIds: string[];
  /** Rounds per game chosen by the host (0 = whole playlist). */
  private roundsSetting: number;
  private jokesEnabled: boolean;
  private autoNextSeconds: number;
  private bonusesEnabled: boolean;
  /** Round played at double points, picked at random when the game starts. */
  goldenRoundIndex: number | null = null;
  /** outcomes[roundIndex][playerId], for streaks. */
  private outcomes: Record<number, Record<string, Outcome>> = {};
  /** Points of the answer alone, before bonuses. */
  private baseScores: Record<number, Record<string, number>> = {};
  private roundBonuses: Record<number, Record<string, BonusLine[]>> = {};
  private revealTimer: ReturnType<typeof setTimeout> | null = null;
  private revealEndsAt: number | null = null;
  private readonly random: () => number;
  private readonly roundTimeoutMs: number;
  private readonly reconnectGraceMs: number;
  private readonly prepareTrack: GameOptions['prepareTrack'];
  /** Increases on every transition so a late track preparation is ignored. */
  private transitionSeq = 0;
  private notifier: GameNotifier;
  private rounds: Track[] = [];
  private round: Round | null = null;
  private lastReveal: RevealPayload | null = null;

  constructor(options: GameOptions) {
    this.playlists = options.playlists ?? [{ id: 'default', name: 'Playlist', tracks: options.tracks ?? [] }];
    this.playlistIds = this.playlists[0] ? [this.playlists[0].id] : [];
    this.roundsSetting = options.maxRounds ?? 0;
    this.jokesEnabled = options.jokes ?? true;
    this.autoNextSeconds = options.autoNextSeconds ?? DEFAULT_AUTO_NEXT_SECONDS;
    this.bonusesEnabled = options.bonuses ?? true;
    this.random = options.random ?? Math.random;
    this.roundTimeoutMs = options.roundTimeoutMs ?? ROUND_SAFETY_TIMEOUT_MS;
    this.reconnectGraceMs = options.reconnectGraceMs ?? RECONNECT_GRACE_MS;
    this.prepareTrack = options.prepareTrack;
    this.notifier = withDefaults(options.notifier);
  }

  setNotifier(notifier: Partial<GameNotifier>): void {
    this.notifier = withDefaults(notifier);
  }

  get totalRounds(): number {
    return this.rounds.length;
  }

  private selectedPlaylists(): Playlist[] {
    return this.playlists.filter((p) => this.playlistIds.includes(p.id));
  }

  /**
   * Tracks of every selected playlist, merged. A song present in several
   * playlists (same id, or same title + artist) is kept once.
   */
  get tracks(): Track[] {
    const seen = new Set<string>();
    const tracks: Track[] = [];
    for (const playlist of this.selectedPlaylists()) {
      for (const track of playlist.tracks) {
        const key = `${track.title}|${track.artist}`.toLowerCase();
        if (seen.has(track.id) || seen.has(key)) continue;
        seen.add(track.id).add(key);
        tracks.push(track);
      }
    }
    return tracks;
  }

  /**
   * Wrong answers come from the same playlist as the song, so that choices stay
   * consistent (same decade, "Song - Film" for Disney…) when playlists are mixed.
   */
  private distractorPool(track: Track): Track[] {
    const own = this.selectedPlaylists().find((p) => p.tracks.some((t) => t.id === track.id));
    const pool = (own?.tracks ?? this.tracks).filter((t) => t.id !== track.id);
    return pool.length >= 3 ? pool : this.tracks.filter((t) => t.id !== track.id);
  }

  get settings(): GameSettings {
    return { playlistIds: [...this.playlistIds], rounds: this.roundsSetting, jokes: this.jokesEnabled, autoNextSeconds: this.autoNextSeconds, bonuses: this.bonusesEnabled };
  }

  /** Host picks the playlists and the number of rounds (lobby only). */
  configure(settings: Partial<GameSettings>): boolean {
    if (this.phase !== 'LOBBY' || this.preparing) return false;
    if (settings.playlistIds !== undefined) {
      const ids = [...new Set(Array.isArray(settings.playlistIds) ? settings.playlistIds.map(String) : [])];
      if (ids.length === 0 || !ids.every((id) => this.playlists.some((p) => p.id === id))) return false;
      this.playlistIds = ids;
    }
    if (settings.rounds !== undefined) {
      const rounds = Math.floor(Number(settings.rounds));
      if (!Number.isFinite(rounds) || rounds < 0) return false;
      this.roundsSetting = rounds;
    }
    if (settings.jokes !== undefined) this.jokesEnabled = Boolean(settings.jokes);
    if (settings.bonuses !== undefined) this.bonusesEnabled = Boolean(settings.bonuses);
    if (settings.autoNextSeconds !== undefined) {
      const seconds = Math.floor(Number(settings.autoNextSeconds));
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > 600) return false;
      this.autoNextSeconds = seconds;
    }
    this.notifier.stateChanged();
    return true;
  }

  playlistInfos(): PlaylistInfo[] {
    return this.playlists.map((p) => ({ id: p.id, name: p.name, trackCount: p.tracks.length }));
  }

  get currentTrack(): Track | null {
    return this.round?.track ?? null;
  }

  // ---------------------------------------------------------------- players

  /** Join or rejoin with a persisted playerId. Also counts one more open connection. */
  joinPlayer(playerId: string, rawName: string): JoinResult {
    const id = String(playerId ?? '').trim();
    if (!id || id.length > 64) return { ok: false, error: 'Identifiant joueur invalide.' };
    const name = sanitizeName(rawName);
    const existing = this.players.get(id);
    if (!existing && !name) return { ok: false, error: 'Choisis un pseudo.' };

    if (existing) {
      if (name) existing.name = name;
      existing.connections += 1;
      this.onPlayerReconnected(existing);
    } else {
      // A new player joining mid-round plays from the next round on.
      this.players.set(id, { id, name, connections: 1 });
    }
    this.notifier.stateChanged();
    return { ok: true };
  }

  /** Called when one socket of the player closes. */
  disconnectPlayer(playerId: string): void {
    const player = this.players.get(playerId);
    if (!player) return;
    player.connections = Math.max(0, player.connections - 1);
    if (player.connections > 0) return;

    if (this.phase === 'LOBBY') {
      // Nothing at stake yet: their phone rejoins automatically with the stored id.
      this.players.delete(playerId);
    } else if (this.phase === 'PLAYING_QCM' && this.round) {
      const round = this.round;
      if (round.eligible.has(playerId) && !round.answers.has(playerId) && !round.absent.has(playerId)) {
        // "waiting": give them a grace period to come back.
        const timer = setTimeout(() => this.markAbsent(playerId), this.reconnectGraceMs);
        round.graceTimers.set(playerId, timer);
      }
    }
    this.notifier.stateChanged();
  }

  isConnected(playerId: string): boolean {
    return (this.players.get(playerId)?.connections ?? 0) > 0;
  }

  hasPlayer(playerId: string): boolean {
    return this.players.has(playerId);
  }

  private onPlayerReconnected(player: Player): void {
    const timer = this.round?.graceTimers.get(player.id);
    if (timer) {
      clearTimeout(timer);
      this.round!.graceTimers.delete(player.id);
    }
  }

  private markAbsent(playerId: string): void {
    const round = this.round;
    if (!round || this.phase !== 'PLAYING_QCM') return;
    round.graceTimers.delete(playerId);
    round.absent.add(playerId);
    this.notifier.stateChanged();
    this.endRoundIfEveryoneDone();
  }

  // ------------------------------------------------------------ transitions

  startGame(): boolean {
    if (this.phase !== 'LOBBY' || this.preparing) return false;
    if (this.tracks.length === 0) return false;
    this.scores = {};
    this.lastReveal = null;
    // Songs marked `validate: false` by the validation script never play.
    const pool = this.tracks.filter((t) => t.validate !== false);
    if (pool.length === 0) return false;
    const count = this.roundsSetting > 0 ? Math.min(pool.length, this.roundsSetting) : pool.length;
    this.rounds = shuffle(pool, this.random).slice(0, count);
    this.resetScoring();
    // One golden round (double points) somewhere after the first round.
    this.goldenRoundIndex = count >= 3 ? 1 + Math.floor(this.random() * (count - 1)) : null;
    this.beginRound(0);
    return true;
  }

  submitAnswer(playerId: string, roundIndex: number, choiceId: string): boolean {
    const round = this.round;
    if (this.phase !== 'PLAYING_QCM' || !round) return false;
    if (roundIndex !== round.index) return false;
    if (!round.eligible.has(playerId) || round.absent.has(playerId)) return false;
    if (round.answers.has(playerId)) return false; // one attempt per round
    const choices = round.choicesByPlayer.get(playerId);
    if (!choices?.some((c) => c.id === choiceId)) return false;

    const correct = choiceId === round.track.id;
    const roundScores = (this.scores[round.index] ??= {});
    let points = 0;
    if (correct) {
      // Decreasing by arrival order: 10 for the 1st correct answer, 9, 8… down to 1.
      const correctBefore = [...round.answers.values()].filter((a) => a.correct).length;
      points = pointsForCorrectRank(correctBefore);
    }
    round.answers.set(playerId, { choiceId, correct });
    roundScores[playerId] = points;
    (this.baseScores[round.index] ??= {})[playerId] = points;

    this.notifier.stateChanged();
    this.endRoundIfEveryoneDone();
    return true;
  }

  /** The host's <audio> reached the end of the preview. Takes precedence over everything else. */
  audioEnded(roundIndex?: number): boolean {
    if (this.phase !== 'PLAYING_QCM' || !this.round) return false;
    if (roundIndex !== undefined && roundIndex !== this.round.index) return false;
    this.endRound();
    return true;
  }

  /**
   * The host's audio is playing with `remainingMs` left: the countdown shown to
   * everyone follows the real end of the preview (~30s) instead of the 32s
   * safety timer, which stays as a fallback.
   */
  audioPlaying(roundIndex: number, remainingMs: number): boolean {
    const round = this.round;
    if (this.phase !== 'PLAYING_QCM' || !round || roundIndex !== round.index) return false;
    if (!Number.isFinite(remainingMs) || remainingMs < 0) return false;
    round.audioEndsAt = Date.now() + Math.min(remainingMs, this.roundTimeoutMs);
    this.notifier.stateChanged();
    return true;
  }

  nextRound(): boolean {
    if (this.phase !== 'REVEAL' || this.preparing) return false;
    const next = this.roundIndex + 1;
    if (next >= this.rounds.length) {
      this.finish();
    } else {
      this.beginRound(next);
    }
    return true;
  }

  /** Admin: wipe the current round (scores, answers, timers) and replay it from 0s. */
  restartRound(): boolean {
    if ((this.phase !== 'PLAYING_QCM' && this.phase !== 'REVEAL') || this.roundIndex < 0) return false;
    for (const table of [this.scores, this.baseScores, this.outcomes, this.roundBonuses]) delete table[this.roundIndex];
    this.beginRound(this.roundIndex);
    return true;
  }

  /** Admin: during a round go straight to REVEAL, during REVEAL go to the next round. */
  skipRound(): boolean {
    if (this.phase === 'PLAYING_QCM') {
      this.endRound();
      return true;
    }
    if (this.phase === 'REVEAL') return this.nextRound();
    return false;
  }

  newGame(): boolean {
    this.transitionSeq++;
    this.preparing = false;
    this.clearRoundTimers();
    const wasPlaying = this.phase === 'PLAYING_QCM';
    this.phase = 'LOBBY';
    this.roundIndex = -1;
    this.round = null;
    this.rounds = [];
    this.resetScoring();
    this.goldenRoundIndex = null;
    this.lastReveal = null;
    for (const [id, player] of this.players) {
      if (player.connections === 0) this.players.delete(id);
    }
    if (wasPlaying) this.notifier.audioStop();
    this.notifier.stateChanged();
    return true;
  }

  /** Refresh the track's preview URL if needed, then start the round. */
  private beginRound(index: number): void {
    const seq = ++this.transitionSeq;
    const track = this.rounds[index];
    if (!this.prepareTrack || !track) {
      this.startRound(index);
      return;
    }
    this.clearRoundTimers();
    // Restarting mid-round: freeze the old round so late answers/timers are ignored.
    if (this.phase === 'PLAYING_QCM') this.round = null;
    this.preparing = true;
    this.notifier.stateChanged();
    this.prepareTrack(track)
      .catch(() => track)
      .then((fresh) => {
        if (seq !== this.transitionSeq) return; // superseded by another admin action
        this.rounds[index] = fresh;
        this.preparing = false;
        this.startRound(index);
      });
  }

  /** True while a fresh preview URL is being fetched before a round. */
  preparing = false;

  private startRound(index: number): void {
    this.preparing = false;
    this.clearRoundTimers();
    const track = this.rounds[index];
    if (!track) {
      this.finish();
      return;
    }
    this.phase = 'PLAYING_QCM';
    this.roundIndex = index;
    this.lastReveal = null;

    const eligible = new Set([...this.players.values()].filter((p) => p.connections > 0).map((p) => p.id));
    // A joke answer (if the track has some and the host enabled them) replaces one wrong choice.
    const joke = this.jokesEnabled && track.jokes?.length ? sample(track.jokes, 1, this.random)[0] : undefined;
    const distractors = sample(
      this.distractorPool(track),
      joke ? 2 : 3,
      this.random,
    );
    const options: Choice[] = [track, ...distractors].map((t) => ({ id: t.id, label: formatChoiceLabel(t) }));
    if (joke) options.push({ id: JOKE_CHOICE_ID, label: joke });
    const choicesByPlayer = new Map<string, Choice[]>();
    for (const playerId of eligible) choicesByPlayer.set(playerId, shuffle(options, this.random));

    this.round = {
      index,
      track,
      startedAt: Date.now(),
      choicesByPlayer,
      eligible,
      answers: new Map(),
      absent: new Set(),
      audioEndsAt: null,
      roundTimer: null,
      graceTimers: new Map(),
    };

    if (eligible.size === 0) {
      this.endRound();
      return;
    }

    this.round.roundTimer = setTimeout(() => this.endRound(), this.roundTimeoutMs);
    this.notifier.audioStart({ previewUrl: track.previewUrl, roundIndex: index });
    this.notifier.stateChanged();
  }

  private endRoundIfEveryoneDone(): void {
    const round = this.round;
    if (this.phase !== 'PLAYING_QCM' || !round) return;
    // A disconnected player who has not answered yet ("waiting") still blocks
    // the early end until the 15s grace period marks them absent.
    for (const playerId of round.eligible) {
      if (!round.answers.has(playerId) && !round.absent.has(playerId)) return;
    }
    this.endRound();
  }

  private endRound(): void {
    const round = this.round;
    if (this.phase !== 'PLAYING_QCM' || !round) return;
    this.clearRoundTimers();

    const r = round.index;
    const eligible = [...round.eligible];
    const base = (this.baseScores[r] ??= {});
    for (const playerId of eligible) base[playerId] ??= 0;
    this.outcomes[r] = Object.fromEntries(
      eligible.map((p): [string, Outcome] => [
        p,
        round.answers.get(p)?.correct ? 'correct' : round.answers.has(p) ? 'wrong' : 'none',
      ]),
    );
    if (this.bonusesEnabled) {
      const result = computeRoundBonuses({
        eligible,
        basePoints: base,
        history: Array.from({ length: r + 1 }, (_, i) => this.outcomes[i] ?? {}),
        totalsBefore: Object.fromEntries(eligible.map((p) => [p, this.totalBefore(p, r)])),
        golden: this.goldenRoundIndex === r,
      });
      this.scores[r] = result.points;
      this.roundBonuses[r] = result.bonuses;
    } else {
      this.scores[r] = { ...base };
      this.roundBonuses[r] = {};
    }
    const roundScores = this.scores[r]!;

    this.phase = 'REVEAL';
    this.lastReveal = {
      roundIndex: round.index,
      correctTrack: round.track,
      roundScores: [...round.eligible]
        .map((playerId) => ({
          playerId,
          name: this.players.get(playerId)?.name ?? '?',
          points: roundScores[playerId] ?? 0,
          basePoints: base[playerId] ?? 0,
          bonuses: this.roundBonuses[r]?.[playerId] ?? [],
          correct: round.answers.get(playerId)?.correct ?? false,
          answered: round.answers.has(playerId),
        }))
        .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name)),
      leaderboard: this.leaderboard(),
    };
    this.notifier.audioStop();
    if (this.autoNextSeconds > 0) {
      this.revealEndsAt = Date.now() + this.autoNextSeconds * 1000;
      this.revealTimer = setTimeout(() => this.nextRound(), this.autoNextSeconds * 1000);
    }
    this.notifier.reveal(this.lastReveal);
    this.notifier.stateChanged();
  }

  private finish(): void {
    this.clearRoundTimers();
    this.phase = 'FINISHED';
    this.notifier.stateChanged();
  }

  private clearRoundTimers(): void {
    if (this.revealTimer) clearTimeout(this.revealTimer);
    this.revealTimer = null;
    this.revealEndsAt = null;
    const round = this.round;
    if (!round) return;
    if (round.roundTimer) clearTimeout(round.roundTimer);
    round.roundTimer = null;
    for (const timer of round.graceTimers.values()) clearTimeout(timer);
    round.graceTimers.clear();
  }

  // -------------------------------------------------------------- snapshots

  private resetScoring(): void {
    this.scores = {};
    this.baseScores = {};
    this.outcomes = {};
    this.roundBonuses = {};
  }

  /** Total of the rounds before `roundIndex`. */
  private totalBefore(playerId: string, roundIndex: number): number {
    let total = 0;
    for (const [index, perPlayer] of Object.entries(this.scores)) {
      if (Number(index) < roundIndex) total += perPlayer[playerId] ?? 0;
    }
    return total;
  }

  /** The round being played or revealed is the golden one. */
  private get isGoldenRound(): boolean {
    return (
      this.bonusesEnabled &&
      this.goldenRoundIndex === this.roundIndex &&
      (this.phase === 'PLAYING_QCM' || this.phase === 'REVEAL')
    );
  }

  /** Total per player. While a round is being played its points stay hidden. */
  totalScore(playerId: string, includeCurrentRound = this.phase !== 'PLAYING_QCM'): number {
    let total = 0;
    for (const [index, perPlayer] of Object.entries(this.scores)) {
      if (!includeCurrentRound && Number(index) === this.roundIndex) continue;
      total += perPlayer[playerId] ?? 0;
    }
    return total;
  }

  leaderboard(): LeaderboardEntry[] {
    const entries = [...this.players.values()]
      .map((p) => ({ playerId: p.id, name: p.name, score: this.totalScore(p.id) }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    let rank = 0;
    return entries.map((entry, i) => {
      if (i === 0 || entries[i - 1]!.score !== entry.score) rank = i + 1;
      return { ...entry, rank };
    });
  }

  playerStatus(playerId: string): PlayerRoundStatus {
    const round = this.round;
    if (this.phase !== 'PLAYING_QCM' || !round || !round.eligible.has(playerId)) return 'idle';
    if (round.answers.has(playerId)) return 'answered';
    if (round.absent.has(playerId)) return 'absent';
    if (!this.isConnected(playerId)) return 'waiting';
    return 'answering';
  }

  private summary(player: Player): PlayerSummary {
    return {
      id: player.id,
      name: player.name,
      connected: player.connections > 0,
      status: this.playerStatus(player.id),
      score: this.totalScore(player.id),
    };
  }

  /** Time left on the reveal screen before the next round starts by itself. */
  private nextRoundInMs(): number | null {
    if (this.phase !== 'REVEAL' || !this.revealEndsAt) return null;
    return Math.max(0, this.revealEndsAt - Date.now());
  }

  private remainingMs(): number | null {
    if (this.phase !== 'PLAYING_QCM' || !this.round) return null;
    const safetyEnd = this.round.startedAt + this.roundTimeoutMs;
    const end = this.round.audioEndsAt ? Math.min(this.round.audioEndsAt, safetyEnd) : safetyEnd;
    return Math.max(0, end - Date.now());
  }

  hostState(): HostState {
    const round = this.round;
    return {
      role: 'host',
      phase: this.phase,
      roundIndex: this.roundIndex,
      totalRounds: this.rounds.length,
      loading: this.preparing,
      playlists: this.playlistInfos(),
      settings: this.settings,
      players: [...this.players.values()].map((p) => this.summary(p)),
      audio:
        this.phase === 'PLAYING_QCM' && round
          ? { previewUrl: round.track.previewUrl, roundIndex: round.index, elapsedMs: Date.now() - round.startedAt }
          : null,
      remainingMs: this.remainingMs(),
      nextRoundInMs: this.nextRoundInMs(),
      reveal: this.phase === 'REVEAL' ? this.lastReveal : null,
      golden: this.isGoldenRound,
      leaderboard: this.leaderboard(),
    };
  }

  playerState(playerId: string): PlayerState {
    const player = this.players.get(playerId);
    const round = this.round;
    const status = this.playerStatus(playerId);
    const playing = this.phase === 'PLAYING_QCM' && round && (status === 'answering' || status === 'answered');
    let lastRound: PlayerState['lastRound'] = null;
    if (this.phase === 'REVEAL' && this.lastReveal && round) {
      const entry = this.lastReveal.roundScores.find((s) => s.playerId === playerId);
      if (entry) {
        lastRound = {
          correctLabel: formatChoiceLabel(this.lastReveal.correctTrack),
          points: entry.points,
          correct: entry.correct,
          bonuses: entry.bonuses,
        };
      }
    }
    return {
      role: 'player',
      phase: this.phase,
      roundIndex: this.roundIndex,
      totalRounds: this.rounds.length,
      me: player ? this.summary(player) : null,
      roundId: round?.startedAt ?? null,
      choices: playing ? (round.choicesByPlayer.get(playerId) ?? null) : null,
      answerId: playing ? (round.answers.get(playerId)?.choiceId ?? null) : null,
      remainingMs: this.remainingMs(),
      nextRoundInMs: this.nextRoundInMs(),
      lastRound,
      golden: this.isGoldenRound,
      leaderboard: this.leaderboard(),
    };
  }

  /** Stop every timer (server shutdown, tests). */
  dispose(): void {
    this.clearRoundTimers();
  }
}

function sanitizeName(raw: unknown): string {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH);
}

function withDefaults(notifier: Partial<GameNotifier> = {}): GameNotifier {
  return {
    stateChanged: notifier.stateChanged ?? (() => {}),
    audioStart: notifier.audioStart ?? (() => {}),
    audioStop: notifier.audioStop ?? (() => {}),
    reveal: notifier.reveal ?? (() => {}),
  };
}
