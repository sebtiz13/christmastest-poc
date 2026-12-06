<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRef, watch } from 'vue';
import QRCode from 'qrcode';
import type { GameSettings, HostState, PlayerRoundStatus } from '@blindtest/shared';
import { createSocket } from '../socket';
import { useCountdown } from '../composables/useCountdown';
import { useWakeLock } from '../composables/useWakeLock';
import Leaderboard from '../components/Leaderboard.vue';
import Podium from '../components/Podium.vue';
import BonusChips from '../components/BonusChips.vue';

// 0.1s of silence, played inside the "Start" click to unlock audio on strict browsers (Safari).
const SILENCE =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';

const socket = createSocket();
useWakeLock();
const state = ref<HostState | null>(null);
const connected = ref(false);
const audio = ref<HTMLAudioElement | null>(null);
const audioBlocked = ref(false);
const audioError = ref(false);
const adminOpen = ref(false);
const joinUrl = ref(`${location.origin}/play`);
const qrDataUrl = ref('');

/** What the <audio> element is currently meant to play. */
let current: { url: string; roundIndex: number } | null = null;

const phase = computed(() => state.value?.phase ?? 'LOBBY');
const countdown = useCountdown(toRef(() => state.value?.remainingMs));
const nextRoundIn = useCountdown(toRef(() => state.value?.nextRoundInMs));
const autoNextOptions = [0, 5, 10, 15, 20, 30];
const connectedPlayers = computed(() => state.value?.players.filter((p) => p.connected) ?? []);
const reveal = computed(() => state.value?.reveal ?? null);
const roundPoints = computed(() =>
  Object.fromEntries((reveal.value?.roundScores ?? []).map((s) => [s.playerId, s.points])),
);
const isLastRound = computed(() => !!state.value && state.value.roundIndex + 1 >= state.value.totalRounds);
const answeredCount = computed(
  () => state.value?.players.filter((p) => p.status === 'answered').length ?? 0,
);
const eligibleCount = computed(() => state.value?.players.filter((p) => p.status !== 'idle').length ?? 0);

const statusLabel: Record<PlayerRoundStatus, string> = {
  idle: '',
  answering: 'réfléchit…',
  answered: 'a répondu',
  waiting: 'en attente (reconnexion)',
  absent: 'absent',
};

// ------------------------------------------------------------------ audio

function playAudio(url: string, roundIndex: number, offsetSeconds = 0) {
  const el = audio.value;
  if (!el) return;
  current = { url, roundIndex };
  audioError.value = false;
  audioBlocked.value = false;
  // Media fragment: start at the right position after a host refresh.
  el.src = offsetSeconds > 0.5 ? `${url}#t=${offsetSeconds.toFixed(1)}` : url;
  void tryPlay();
}

async function tryPlay() {
  const el = audio.value;
  if (!el || !current) return;
  try {
    await el.play();
    audioBlocked.value = false;
  } catch (err) {
    if ((err as DOMException)?.name === 'NotAllowedError') audioBlocked.value = true;
  }
}

function stopAudio() {
  current = null;
  audio.value?.pause();
  audioBlocked.value = false;
}

/** Tell the server when the preview really ends, so the countdown matches the music. */
function onAudioPlaying() {
  audioBlocked.value = false;
  const el = audio.value;
  if (!el || !current || !Number.isFinite(el.duration)) return;
  socket.emit('host:audioPlaying', {
    roundIndex: current.roundIndex,
    remainingMs: Math.max(0, (el.duration - el.currentTime) * 1000),
  });
}

function onAudioEnded() {
  if (current) socket.emit('host:audioEnded', { roundIndex: current.roundIndex });
}

function onAudioError() {
  // Ignore errors of the silent unlock clip or after the round is over.
  if (current && phase.value === 'PLAYING_QCM') audioError.value = true;
}

function hideMediaMetadata() {
  if ('mediaSession' in navigator && 'MediaMetadata' in window) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: 'Blind Test', artist: '🎄 Devine le titre !' });
  }
}

// ----------------------------------------------------------------- socket

socket.on('connect', () => {
  connected.value = true;
  socket.emit('host:join');
});
socket.on('disconnect', () => (connected.value = false));
socket.on('room:state', (next) => {
  if (next.role !== 'host') return;
  state.value = next;
  // Resync after a refresh/reconnection: resume the track where the round is.
  if (next.audio && (!current || current.roundIndex !== next.audio.roundIndex || current.url !== next.audio.previewUrl)) {
    playAudio(next.audio.previewUrl, next.audio.roundIndex, next.audio.elapsedMs / 1000);
  } else if (!next.audio && current) {
    stopAudio();
  }
});
socket.on('audio:start', ({ previewUrl, roundIndex }) => {
  playAudio(previewUrl, roundIndex);
  hideMediaMetadata();
});
socket.on('audio:stop', stopAudio);

// ---------------------------------------------------------------- actions

function startGame() {
  const el = audio.value;
  if (el) {
    el.src = SILENCE;
    void el.play().catch(() => {});
  }
  hideMediaMetadata();
  socket.emit('host:startGame');
}

const nextRound = () => socket.emit('host:nextRound');
const configure = (settings: Partial<GameSettings>) => socket.emit('host:configure', settings);
const roundOptions = computed(() => {
  const base = [5, 10, 15, 20, 30, 50, 0];
  const current = state.value?.settings.rounds;
  return current !== undefined && !base.includes(current) ? [...base, current].sort((a, b) => (a || 1e9) - (b || 1e9)) : base;
});
const selectedIds = computed(() => state.value?.settings.playlistIds ?? []);
const allSelected = computed(
  () => !!state.value && state.value.playlists.every((p) => selectedIds.value.includes(p.id)),
);
const selectedTrackCount = computed(
  () => state.value?.playlists.filter((p) => selectedIds.value.includes(p.id)).reduce((n, p) => n + p.trackCount, 0) ?? 0,
);
const playlistName = computed(() => {
  const names = state.value?.playlists.filter((p) => selectedIds.value.includes(p.id)).map((p) => p.name) ?? [];
  return names.length > 2 ? `${names.length} playlists` : names.join(' + ');
});

/** Toggle one playlist; at least one stays selected. */
function togglePlaylist(id: string) {
  const ids = selectedIds.value.includes(id) ? selectedIds.value.filter((p) => p !== id) : [...selectedIds.value, id];
  if (ids.length > 0) configure({ playlistIds: ids });
}
function toggleAll() {
  const playlists = state.value?.playlists ?? [];
  configure({ playlistIds: allSelected.value ? playlists.slice(0, 1).map((p) => p.id) : playlists.map((p) => p.id) });
}
const newGame = () => socket.emit('host:newGame');
function resumeAudio() {
  adminOpen.value = false;
  if (current) void tryPlay();
  else if (state.value?.audio) playAudio(state.value.audio.previewUrl, state.value.audio.roundIndex);
}
function restartRound() {
  adminOpen.value = false;
  socket.emit('host:restartRound');
}
function skipRound() {
  adminOpen.value = false;
  audioError.value = false;
  socket.emit('host:skipRound');
}

// ------------------------------------------------------------- join link

async function computeJoinUrl() {
  const url = new URL('/play', location.origin);
  // On the TV, localhost is useless for phones: swap for the machine's LAN address.
  if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    try {
      const info = (await (await fetch('/api/info')).json()) as { lanAddresses: string[] };
      if (info.lanAddresses[0]) url.hostname = info.lanAddresses[0];
    } catch {
      /* keep localhost */
    }
  }
  joinUrl.value = url.toString();
}

watch(joinUrl, async (url) => {
  qrDataUrl.value = await QRCode.toDataURL(url, { width: 480, margin: 1, color: { dark: '#0b1f1a', light: '#ffffff' } });
}, { immediate: true });

onMounted(() => {
  void computeJoinUrl();
  hideMediaMetadata();
});
onBeforeUnmount(() => {
  socket.close();
  audio.value?.pause();
});
</script>

<template>
  <main class="host">
    <audio ref="audio" preload="auto" @ended="onAudioEnded" @error="onAudioError" @playing="onAudioPlaying" />

    <div v-if="audioBlocked" class="banner warn" role="button" @click="tryPlay">
      🔇 Le navigateur a bloqué le son. <strong>Cliquer pour relancer l'audio</strong>
    </div>
    <div v-if="audioError" class="banner error">
      ⚠️ Impossible de lire cet extrait.
      <button class="btn small" @click="skipRound">Passer la manche</button>
      <button class="btn small ghost" @click="audioError = false">Ignorer</button>
    </div>
    <div v-if="!connected" class="banner error">Connexion au serveur perdue, reconnexion…</div>

    <header class="host-header">
      <h1>🎄 Blind Test</h1>
      <div v-if="state && phase !== 'LOBBY'" class="round-indicator">
        {{ playlistName }} · Manche {{ Math.max(1, state.roundIndex + 1) }} / {{ state.totalRounds }}
      </div>
      <button class="admin-toggle" title="Admin" @click="adminOpen = !adminOpen">⚙</button>
    </header>

    <div v-if="adminOpen" class="admin-panel">
      <h3>Admin</h3>
      <button class="btn" :disabled="phase !== 'PLAYING_QCM'" @click="resumeAudio">▶ Reprendre l'audio</button>
      <button class="btn" :disabled="phase !== 'PLAYING_QCM' && phase !== 'REVEAL'" @click="restartRound">
        ↺ Recommencer la manche
      </button>
      <button class="btn" :disabled="phase !== 'PLAYING_QCM' && phase !== 'REVEAL'" @click="skipRound">
        ⏭ Passer la manche
      </button>
      <button class="btn ghost" @click="newGame">Nouvelle partie</button>
    </div>

    <!-- LOBBY -->
    <section v-if="phase === 'LOBBY'" class="lobby">
      <div class="qr-card">
        <img v-if="qrDataUrl" :src="qrDataUrl" alt="QR code pour rejoindre" />
        <p class="join-url">{{ joinUrl }}</p>
      </div>
      <div class="lobby-side">
        <h2>Scanne pour jouer !</h2>
        <p class="muted">{{ connectedPlayers.length }} joueur{{ connectedPlayers.length > 1 ? 's' : '' }} connecté{{ connectedPlayers.length > 1 ? 's' : '' }}</p>
        <ul class="player-chips">
          <li v-for="p in state?.players ?? []" :key="p.id" :class="{ offline: !p.connected }">{{ p.name }}</li>
        </ul>
        <div v-if="state" class="settings">
          <div class="playlist-grid">
            <button class="playlist all" :class="{ selected: allSelected }" @click="toggleAll">
              <span class="pl-name">🔀 Toutes</span>
              <span class="pl-count">{{ selectedTrackCount }} titres sélectionnés</span>
            </button>
            <button
              v-for="pl in state.playlists"
              :key="pl.id"
              class="playlist"
              :class="{ selected: selectedIds.includes(pl.id) }"
              :aria-pressed="selectedIds.includes(pl.id)"
              @click="togglePlaylist(pl.id)"
            >
              <span class="pl-name">{{ pl.name }}</span>
              <span class="pl-count">{{ pl.trackCount }} titres</span>
            </button>
          </div>
          <label class="rounds">
            Manches
            <select :value="state.settings.rounds" @change="configure({ rounds: Number(($event.target as HTMLSelectElement).value) })">
              <option v-for="n in roundOptions" :key="n" :value="n">{{ n === 0 ? 'Toute la playlist' : n }}</option>
            </select>
          </label>
          <label class="rounds">
            Manche suivante
            <select
              :value="state.settings.autoNextSeconds"
              @change="configure({ autoNextSeconds: Number(($event.target as HTMLSelectElement).value) })"
            >
              <option v-for="n in autoNextOptions" :key="n" :value="n">
                {{ n === 0 ? 'au clic' : `auto après ${n} s` }}
              </option>
            </select>
          </label>
          <label class="rounds">
            <input
              type="checkbox"
              :checked="state.settings.bonuses"
              @change="configure({ bonuses: ($event.target as HTMLInputElement).checked })"
            />
            Bonus et malus 🔥 (séries, manche dorée, seul contre tous…)
          </label>
          <label class="rounds">
            <input
              type="checkbox"
              :checked="state.settings.jokes"
              @change="configure({ jokes: ($event.target as HTMLInputElement).checked })"
            />
            Réponses blagues dans le QCM 🤡
          </label>
        </div>
        <button class="btn big" :disabled="state?.loading" @click="startGame">
          {{ state?.loading ? 'Chargement…' : '🎬 Lancer la partie' }}
        </button>
      </div>
    </section>

    <!-- PLAYING -->
    <section v-else-if="phase === 'PLAYING_QCM'" class="playing">
      <div class="equalizer" :class="{ paused: audioBlocked || audioError }">
        <span v-for="i in 7" :key="i" />
      </div>
      <p v-if="state?.golden" class="golden-banner">🌟 Manche dorée : points doublés ! 🌟</p>
      <p class="big-question">Quel est ce titre ?</p>
      <div class="timer">{{ countdown ?? '' }}<small>s</small></div>
      <p class="muted">{{ answeredCount }} / {{ eligibleCount }} réponses</p>
      <ul class="player-status">
        <li v-for="p in state?.players ?? []" :key="p.id" :class="p.status">
          <span class="name">{{ p.name }}</span>
          <span class="status">{{ p.status === 'idle' ? 'prochaine manche' : statusLabel[p.status] }}</span>
        </li>
      </ul>
    </section>

    <!-- REVEAL -->
    <section v-else-if="phase === 'REVEAL' && reveal" class="reveal">
      <div class="answer">
        <img v-if="reveal.correctTrack.coverUrl" class="cover" :src="reveal.correctTrack.coverUrl" alt="" />
        <div v-else class="cover placeholder">🎵</div>
        <div>
          <p v-if="state?.golden" class="golden-banner small">🌟 Manche dorée</p>
          <p class="muted">C'était…</p>
          <h2 class="track-title">{{ reveal.correctTrack.title }}</h2>
          <p class="track-artist">{{ reveal.correctTrack.artist }}</p>
          <ul class="round-scores">
            <li v-for="s in reveal.roundScores" :key="s.playerId" :class="{ correct: s.correct }">
              {{ s.correct ? '✅' : s.answered ? '❌' : '⌛' }} {{ s.name }}
              <strong v-if="s.points" :class="{ malus: s.points < 0 }">{{ s.points > 0 ? `+${s.points}` : s.points }}</strong>
              <BonusChips :bonuses="s.bonuses" />
            </li>
          </ul>
        </div>
      </div>
      <div class="side">
        <h3>Classement</h3>
        <Leaderboard :entries="reveal.leaderboard" :round-points="roundPoints" />
        <button class="btn big" :disabled="state?.loading" @click="nextRound">
          {{ state?.loading ? 'Chargement…' : isLastRound ? '🏆 Voir le podium' : 'Manche suivante ▶' }}
          <span v-if="nextRoundIn !== null && !state?.loading" class="auto-next">{{ nextRoundIn }} s</span>
        </button>
      </div>
    </section>

    <!-- FINISHED -->
    <section v-else-if="phase === 'FINISHED'" class="finished">
      <h2>🏆 Podium</h2>
      <Podium :entries="state?.leaderboard ?? []" />
      <Leaderboard :entries="state?.leaderboard ?? []" compact />
      <button class="btn big" @click="newGame">🔁 Nouvelle partie</button>
    </section>
  </main>
</template>
