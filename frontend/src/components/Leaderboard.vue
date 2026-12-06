<script setup lang="ts">
import type { LeaderboardEntry } from '@blindtest/shared';

defineProps<{
  entries: LeaderboardEntry[];
  highlight?: string | null;
  /** Points earned in the last round, shown next to the total. */
  roundPoints?: Record<string, number>;
  compact?: boolean;
}>();
</script>

<template>
  <ol class="leaderboard" :class="{ compact }">
    <li v-for="entry in entries" :key="entry.playerId" :class="{ me: entry.playerId === highlight }">
      <span class="rank">{{ entry.rank }}</span>
      <span class="name">{{ entry.name }}</span>
      <span v-if="roundPoints && roundPoints[entry.playerId]" class="delta">+{{ roundPoints[entry.playerId] }}</span>
      <span class="score">{{ entry.score }} pt{{ entry.score > 1 ? 's' : '' }}</span>
    </li>
    <li v-if="entries.length === 0" class="empty">Aucun joueur</li>
  </ol>
</template>
