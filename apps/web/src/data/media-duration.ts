/** Media metadata uses either M:SS or H:MM:SS. Invalid and zero-length values
 * are unknown, not evidence that a lecture takes zero time. */
export function parseMediaDurationSeconds(duration: string | null): number | null {
  if (!duration || !/^\d+:[0-5]\d(?::[0-5]\d)?$/u.test(duration)) return null;
  const seconds = duration.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
}
