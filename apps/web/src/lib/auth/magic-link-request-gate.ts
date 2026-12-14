type MagicLinkRequestCallbacks<T> = {
  onSuccess: (result: T) => void;
  onError: (error: unknown) => void;
  onSettled: () => void;
};

/** Keep one authentication operation in flight, including across sheet closure. */
export function createMagicLinkRequestGate() {
  let pending = false;
  let revision = 0;

  return {
    get pending() {
      return pending;
    },
    invalidate() {
      revision += 1;
    },
    async run<T>(
      request: () => Promise<T>,
      callbacks: MagicLinkRequestCallbacks<T>,
    ) {
      if (pending) return false;
      pending = true;
      const requestRevision = revision;
      try {
        const result = await request();
        if (revision === requestRevision) callbacks.onSuccess(result);
      } catch (error) {
        if (revision === requestRevision) callbacks.onError(error);
      } finally {
        pending = false;
        callbacks.onSettled();
      }
      return true;
    },
  };
}
