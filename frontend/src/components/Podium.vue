<script setup lang="ts">
import { computed } from 'vue';
import type { LeaderboardEntry } from '@blindtest/shared';

const props = defineProps<{ entries: LeaderboardEntry[] }>();
// Displayed 2nd, 1st, 3rd like a real podium.
const steps = computed(() =>
  [1, 0, 2]
    .map((i) => ({ place: i + 1, entry: props.entries[i] }))
    .filter((s): s is { place: number; entry: LeaderboardEntry } => !!s.entry),
);
const medals = ['🥇', '🥈', '🥉'];
</script>

<template>
  <div class="podium">
    <div v-for="step in steps" :key="step.entry.playerId" class="step" :class="`place-${step.place}`">
      <div class="medal">{{ medals[step.place - 1] }}</div>
      <div class="name">{{ step.entry.name }}</div>
      <div class="score">{{ step.entry.score }} pt{{ step.entry.score > 1 ? 's' : '' }}</div>
      <div class="block">{{ step.entry.rank }}</div>
    </div>
  </div>
</template>
