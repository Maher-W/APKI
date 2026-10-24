/**
 * Fixed-window in-memory limiter. Expired windows are pruned so the map
 * cannot grow without bound when many different clients call the server.
 */
export function createRateLimiter({ limit, windowMs }: { limit: number; windowMs: number }) {
  const windows = new Map<string, { startedAt: number; count: number }>();
  let lastPrune = Date.now();

  return function allow(key: string) {
    const now = Date.now();
    if (now - lastPrune >= windowMs) {
      for (const [entryKey, entry] of windows) {
        if (now - entry.startedAt >= windowMs) windows.delete(entryKey);
      }
      lastPrune = now;
    }

    const entry = windows.get(key);
    if (!entry || now - entry.startedAt >= windowMs) {
      windows.set(key, { startedAt: now, count: 1 });
      return true;
    }
    if (entry.count >= limit) return false;
    entry.count += 1;
    return true;
  };
}
