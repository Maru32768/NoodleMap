/**
 * Runs `task` on every item, at most `limit` at a time. Once a task fails or
 * `signal` aborts, no new task starts; the call settles after the running tasks
 * finish, rejecting with the signal's reason or else the first failure.
 */
export async function forEachConcurrently<T>(
  items: readonly T[],
  limit: number,
  signal: AbortSignal,
  task: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  let failure: { error: unknown } | undefined;
  async function worker() {
    while (next < items.length && !failure && !signal.aborted) {
      const index = next++;
      try {
        await task(items[index], index);
      } catch (error) {
        failure ??= { error };
      }
    }
  }
  await Promise.all(Array.from({ length: limit }, worker));
  signal.throwIfAborted();
  if (failure) {
    throw failure.error;
  }
}
