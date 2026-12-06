<script setup lang="ts">
import { computed, onBeforeUnmount, ref, toRef, watch } from 'vue';
import { MAX_NAME_LENGTH, type PlayerState } from '@blindtest/shared';
import { createSocket } from '../socket';
import { getPlayerId, storedName } from '../composables/playerIdentity';
import { useCountdown } from '../composables/useCountdown';
import { useWakeLock } from '../composables/useWakeLock';
import Leaderboard from '../components/Leaderboard.vue';
import Podium from '../components/Podium.vue';
import BonusChips from '../components/BonusChips.vue';

const playerId = getPlayerId();
const socket = createSocket();
useWakeLock();
const state = ref<PlayerState | null>(null);
const connected = ref(false);
const nameInput = ref(storedName.get());
const joinedName = ref(storedName.get());
const error = ref('');
const selected = ref<string | null>(null);
const sending = ref(false);

const joined = computed(() => !!state.value?.me);
const phase = computed(() => state.value?.phase ?? 'LOBBY');
const countdown = useCountdown(toRef(() => state.value?.remainingMs));
const nextRoundIn = useCountdown(toRef(() => state.value?.nextRoundInMs));
const locked = computed(() => !!state.value?.answerId || sending.value);
const myEntry = computed(() => state.value?.leaderboard.find((e) => e.playerId === playerId) ?? null);

function join() {
  const name = nameInput.value.trim();
  if (!name) {
    error.value = 'Choisis un pseudo.';
    return;
  }
  error.value = '';
  joinedName.value = name;
  storedName.set(name);
  socket.emit('player:join', { playerId, name });
}

function validate() {
  if (!state.value || !selected.value || locked.value) return;
  sending.value = true;
  socket.emit('qcm:answer', { roundIndex: state.value.roundIndex, choiceId: selected.value });
}

function changeName() {
  storedName.clear();
  joinedName.value = '';
  state.value = null;
  // Reopen the socket so the server forgets this connection.
  socket.disconnect().connect();
}

socket.on('connect', () => {
  connected.value = true;
  // Auto-rejoin with the persisted id (reconnection, page refresh).
  if (joinedName.value) socket.emit('player:join', { playerId, name: joinedName.value });
});
socket.on('disconnect', () => (connected.value = false));
socket.on('room:state', (next) => {
  if (next.role !== 'player') return;
  state.value = next;
  sending.value = false;
});
socket.on('player:error', ({ message }) => {
  error.value = message;
  joinedName.value = '';
  storedName.clear();
});

// New round (or restarted round): reset the local selection. Every room:state
// carries a new choices array, so compare a stable key, not the array itself,
// or another player's answer would wipe this player's pending selection.
const roundKey = computed(() =>
  state.value?.choices ? `${state.value.roundIndex}:${state.value.roundId}` : '',
);
watch(roundKey, () => {
  selected.value = state.value?.answerId ?? null;
});

onBeforeUnmount(() => socket.close());
</script>

<template>
  <main class="play">
    <div v-if="!connected" class="banner error">Connexion perdue, reconnexion…</div>

    <!-- JOIN -->
    <section v-if="!joined" class="join">
      <h1>🎄 Blind Test</h1>
      <form @submit.prevent="join">
        <label for="name">Ton pseudo</label>
        <input
          id="name"
          v-model="nameInput"
          :maxlength="MAX_NAME_LENGTH"
          autocomplete="nickname"
          autocapitalize="words"
          enterkeyhint="go"
          placeholder="Ex. Rudolph"
        />
        <button class="btn big" type="submit" :disabled="!connected">Rejoindre</button>
        <p v-if="error" class="error-text">{{ error }}</p>
      </form>
    </section>

    <template v-else-if="state">
      <header class="play-header">
        <span class="me">{{ state.me?.name }}</span>
        <span v-if="phase !== 'LOBBY'" class="muted">Manche {{ Math.max(1, state.roundIndex + 1) }}/{{ state.totalRounds }}</span>
        <span class="score">{{ state.me?.score ?? 0 }} pts</span>
      </header>

      <!-- LOBBY -->
      <section v-if="phase === 'LOBBY'" class="waiting">
        <div class="big-emoji">🎅</div>
        <p>Tu es dans la partie !</p>
        <p class="muted">Regarde la télé, la partie va bientôt commencer.</p>
        <button class="link" @click="changeName">Changer de pseudo</button>
      </section>

      <!-- PLAYING -->
      <section v-else-if="phase === 'PLAYING_QCM'" class="qcm">
        <p v-if="state.golden" class="golden-banner small">🌟 Manche dorée : points doublés !</p>
        <template v-if="state.choices">
          <div class="timer small">{{ countdown ?? '' }}s</div>
          <div class="choices">
            <button
              v-for="choice in state.choices"
              :key="choice.id"
              class="choice"
              :class="{ selected: selected === choice.id }"
              :disabled="locked"
              @click="selected = choice.id"
            >
              {{ choice.label }}
            </button>
          </div>
          <button v-if="!state.answerId" class="btn big validate" :disabled="!selected || locked" @click="validate">
            Valider
          </button>
          <p v-else class="locked-msg">✅ Réponse envoyée, attends la révélation…</p>
        </template>
        <div v-else class="waiting">
          <div class="big-emoji">⏳</div>
          <p>Tu rejoindras la partie à la prochaine manche.</p>
        </div>
      </section>

      <!-- REVEAL -->
      <section v-else-if="phase === 'REVEAL'" class="result">
        <template v-if="state.lastRound">
          <div class="big-emoji">{{ state.lastRound.correct ? '🎉' : '😬' }}</div>
          <p class="verdict" :class="{ good: state.lastRound.correct }">
            {{ state.lastRound.correct ? `Bravo ! +${state.lastRound.points} pt${state.lastRound.points > 1 ? 's' : ''}` : 'Raté !' }}
          </p>
          <p v-if="!state.lastRound.correct && state.lastRound.points < 0" class="verdict">
            {{ state.lastRound.points }} pts
          </p>
          <BonusChips :bonuses="state.lastRound.bonuses" />
          <p class="muted">La réponse était</p>
          <p class="correct-label">{{ state.lastRound.correctLabel }}</p>
        </template>
        <p v-else class="muted">Regarde la télé pour la réponse !</p>
        <p v-if="nextRoundIn !== null" class="muted">
          {{ state.roundIndex + 1 >= state.totalRounds ? 'Podium' : 'Prochaine manche' }} dans {{ nextRoundIn }} s
        </p>
        <p v-if="myEntry" class="rank">Tu es {{ myEntry.rank === 1 ? '1er' : `${myEntry.rank}e` }} avec {{ myEntry.score }} pts</p>
      </section>

      <!-- FINISHED -->
      <section v-else-if="phase === 'FINISHED'" class="finished">
        <h2>🏆 Fin de la partie</h2>
        <Podium :entries="state.leaderboard" />
        <Leaderboard :entries="state.leaderboard" :highlight="playerId" compact />
      </section>
    </template>
  </main>
</template>
