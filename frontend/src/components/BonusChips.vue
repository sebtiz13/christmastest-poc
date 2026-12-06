<script setup lang="ts">
import type { BonusLine } from '@blindtest/shared';

defineProps<{ bonuses: BonusLine[] }>();
const icons: Record<BonusLine['kind'], string> = {
  golden: '🌟',
  streak: '🔥',
  solo: '🦸',
  catchUp: '🚀',
  missStreak: '🥶',
};
</script>

<template>
  <span v-if="bonuses.length" class="bonus-chips">
    <span v-for="b in bonuses" :key="b.kind" class="bonus-chip" :class="{ malus: b.points < 0 }">
      {{ icons[b.kind] }} {{ b.label }} {{ b.points > 0 ? `+${b.points}` : b.points }}
    </span>
  </span>
</template>
