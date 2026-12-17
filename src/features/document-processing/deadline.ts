export function createDeadline(ms: number, now: () => number = Date.now) {
  const end = now() + ms;
  return {
    remaining: () => Math.max(0, end - now()),
    expired: () => now() >= end,
  };
}
