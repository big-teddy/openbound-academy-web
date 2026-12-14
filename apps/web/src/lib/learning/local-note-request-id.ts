/** Stable per device-note intent, not a content deduplication key. Distinct
 * local note IDs remain distinct even when their text/timestamp are identical.
 * A changed local note is a new migration intent; an interrupted retry is not.
 */
export async function localNoteRequestId(userId: string, revisionId: number, lessonId: string,
  note: { id: string; body: string; timestampSeconds: number | null }) {
  const input = JSON.stringify(["openbound-local-note:v1", userId, revisionId, lessonId, note.id, note.body.trim(), note.timestampSeconds]);
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input))).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
