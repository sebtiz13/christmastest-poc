import { onBeforeUnmount, onMounted, ref } from 'vue';
import NoSleep from 'nosleep.js';

/**
 * Keep the screen awake (TV and phones) with the Screen Wake Lock API.
 *
 * The API only exists in secure contexts (https:// or localhost). On a plain
 * http://192.168.x.x LAN address, or if the request is refused, fall back to
 * NoSleep.js (an invisible looping video), which must start from a user tap:
 * we arm it on the first click/touch of the page.
 */
export function useWakeLock() {
  const active = ref(false);
  let sentinel: WakeLockSentinel | null = null;
  let fallback: NoSleep | null = null;

  const native = () => typeof navigator !== 'undefined' && 'wakeLock' in navigator;

  async function requestNative(): Promise<boolean> {
    if (!native() || document.visibilityState !== 'visible') return false;
    try {
      sentinel = await navigator.wakeLock.request('screen');
      sentinel.addEventListener('release', () => {
        sentinel = null;
        active.value = !!fallback?.isEnabled;
      });
      active.value = true;
      return true;
    } catch {
      return false; // e.g. NotAllowedError (battery saver, no user activation on Safari)
    }
  }

  async function onGesture() {
    if (sentinel || fallback?.isEnabled) return;
    if (await requestNative()) return;
    try {
      fallback ??= new NoSleep();
      await fallback.enable();
      active.value = true;
    } catch {
      /* nothing else we can do */
    }
  }

  // The lock is released when the tab is hidden: take it again when it comes back.
  async function onVisibility() {
    if (document.visibilityState === 'visible' && !sentinel && !fallback?.isEnabled) await requestNative();
  }

  onMounted(() => {
    void requestNative();
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('pointerdown', onGesture, { capture: true });
  });

  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', onVisibility);
    document.removeEventListener('pointerdown', onGesture, { capture: true });
    void sentinel?.release();
    fallback?.disable();
  });

  return { active };
}
