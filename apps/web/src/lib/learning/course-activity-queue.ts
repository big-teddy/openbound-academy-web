type ActivityWaiter = {
  resolve: () => void;
  reject: (reason: unknown) => void;
};
type ActivityIntent = { write: () => Promise<void>; waiters: ActivityWaiter[] };
type ActivityEntry = { queued: ActivityIntent | null };

/** Serialize one browser document's activity writes by viewer/course key.
 * A pending intent is replaceable: all of its callers settle with the latest
 * queued write, rather than waiting for a skipped operation that never runs.
 * No queue state is shared across documents, tabs, devices, or server requests.
 * A hard reload can abandon this queue; callers still need a durable local
 * checkpoint and server authorization/version checks where appropriate.
 * Enqueue at one layer: a running writer must not await its own key's queue. */
export function createCourseActivityQueue() {
  const entries = new Map<string, ActivityEntry>();

  const drain = async (key: string, entry: ActivityEntry, intent: ActivityIntent) => {
    try {
      await intent.write();
      for (const waiter of intent.waiters) waiter.resolve();
    } catch (error) {
      for (const waiter of intent.waiters) waiter.reject(error);
    } finally {
      const next = entry.queued;
      entry.queued = null;
      if (next) {
        // Even a failed earlier request has now settled, so the latest intent
        // can safely follow it. The internal drain never leaks a rejection.
        void drain(key, entry, next);
      } else if (entries.get(key) === entry) {
        entries.delete(key);
      }
    }
  };

  const enqueue = (key: string, write: () => Promise<void>): Promise<void> => new Promise((resolve, reject) => {
    const waiter = { resolve, reject };
    const existing = entries.get(key);
    if (existing) {
      if (existing.queued) {
        existing.queued.write = write;
        existing.queued.waiters.push(waiter);
      } else {
        existing.queued = { write, waiters: [waiter] };
      }
      return;
    }
    const entry: ActivityEntry = { queued: null };
    entries.set(key, entry);
    void drain(key, entry, { write, waiters: [waiter] });
  });

  return { enqueue, get pendingKeyCount() { return entries.size; } };
}

let browserQueue: ReturnType<typeof createCourseActivityQueue> | undefined;

export async function queueCourseActivity(key: string, write: () => Promise<void>): Promise<void> {
  if (typeof window === "undefined") {
    // Never put a server user's work in module-global cross-request state.
    await write();
    return;
  }
  browserQueue ??= createCourseActivityQueue();
  await browserQueue.enqueue(key, write);
}
