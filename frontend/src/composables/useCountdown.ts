import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue';

/** Seconds left, from a server `remainingMs` snapshot, ticking locally. */
export function useCountdown(remainingMs: Ref<number | null | undefined>) {
  const now = ref(Date.now());
  let receivedAt = Date.now();
  watch(remainingMs, () => (receivedAt = Date.now()), { immediate: true });
  const timer = setInterval(() => (now.value = Date.now()), 250);
  onBeforeUnmount(() => clearInterval(timer));
  return computed(() => {
    if (remainingMs.value == null) return null;
    return Math.max(0, Math.ceil((remainingMs.value - (now.value - receivedAt)) / 1000));
  });
}
