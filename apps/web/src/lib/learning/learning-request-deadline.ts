/** Bound resumable position requests or journaled recovery with stable request
 * IDs/CAS. Do not apply to an unjournaled live note/completion mutation. An
 * aborted write may already have reached the server: retain its device intent
 * and reconcile the original UUID/version rather than assuming rollback. */
export function withLearningRequestDeadline<T>(run: (signal: AbortSignal) => Promise<T>, timeoutMs = 20_000): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("learning_request_timeout"));
    }, timeoutMs);
  });
  return Promise.race([Promise.resolve().then(() => run(controller.signal)), deadline])
    .finally(() => clearTimeout(timer));
}
