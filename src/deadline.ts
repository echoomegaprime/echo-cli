/** Limits that are still running. This reference is what keeps them alive; each one leaves when it fires. */
const running = new Set<AbortSignal>();

/** A signal that ends after `ms`, or as soon as `parent` ends, whichever comes first.
 *
 * Use this instead of AbortSignal.any([AbortSignal.timeout(ms), ...]). Node 20 keeps only a weak reference to the inner
 * timeout signal, so a garbage collection before the limit drops the timer and the combined signal never ends: a request to
 * a stalled service then waits forever. */
export function deadlineSignal(ms: number, parent?: AbortSignal): AbortSignal {
  const limit = AbortSignal.timeout(ms);
  if (!parent) return limit;
  running.add(limit);
  limit.addEventListener('abort', () => running.delete(limit), { once: true });
  return AbortSignal.any([limit, parent]);
}
