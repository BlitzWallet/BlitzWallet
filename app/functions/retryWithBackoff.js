// 5s, 10s, 20s ... capped at 5 min, about 20 min in all. Keep what is retried
// saved on the device, so opening the app or reconnecting can start over.
export const RETRY = {
  maxAttempts: 10,
  maxDelayMs: 300000,
  // Jitter (50-100%) keeps every phone from posting at once after an outage.
  delay: attempt =>
    Math.min(5000 * 2 ** attempt, RETRY.maxDelayMs) * (0.5 + Math.random() / 2),
};

/**
 * Runs `attempt(item)` with backoff for each item until it resolves true.
 * Returns a cancel function. An attempt must be safe to repeat: never pass one
 * that sends money, only one that looks up what became of it.
 */
export function retryWithBackoff(items, attempt) {
  let left = items;
  let tries = 0;
  let cancelled = false;
  let timer;

  const schedule = () => {
    if (cancelled || !left.length || tries >= RETRY.maxAttempts) return;
    timer = setTimeout(async () => {
      const done = await Promise.all(
        left.map(item => attempt(item).catch(() => false)),
      );
      left = left.filter((_, i) => !done[i]);
      schedule();
    }, RETRY.delay(tries++));
  };
  schedule();

  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}
