export const LOCAL_NOTES_KEY_PREFIX = "openbound.notes:v2:";
export const MAX_LEARNING_NOTE_LENGTH = 10_000;

export type LocalLearningNote = {
  id: string;
  body: string;
  timestampSeconds: number | null;
  createdAt: string;
  updatedAt: string;
};

export function getLocalNotesKey(courseId: string, lessonId: string) {
  return `${LOCAL_NOTES_KEY_PREFIX}${courseId}:${lessonId}`;
}

export type LocalNotesInspection = {
  kind: "missing" | "valid" | "invalid" | "unsupported" | "mixed";
  notes: LocalLearningNote[];
};

const supportedNoteFields = new Set([
  "id", "body", "timestampSeconds", "createdAt", "updatedAt",
  // Older playback saves included these presentation-only fields.
  "remoteId", "syncVersion",
]);

/** Display parsing is best-effort; destructive operations require this gate. */
export function inspectLocalNotes(value: string | null): LocalNotesInspection {
  if (value === null) return { kind: "missing", notes: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return { kind: "invalid", notes: [] };
  }
  if (!Array.isArray(parsed)) return { kind: "unsupported", notes: [] };

  const notes = parseLocalNotes(value);
  const fullySupported = parsed.every((candidate) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return false;
    return Object.keys(candidate).every((key) => supportedNoteFields.has(key)) &&
      typeof candidate.id === "string" && candidate.id.length > 0 &&
      typeof candidate.body === "string" &&
      (candidate.timestampSeconds === undefined || candidate.timestampSeconds === null ||
        (typeof candidate.timestampSeconds === "number" && Number.isFinite(candidate.timestampSeconds) && candidate.timestampSeconds >= 0)) &&
      (candidate.createdAt === undefined || typeof candidate.createdAt === "string") &&
      (candidate.updatedAt === undefined || typeof candidate.updatedAt === "string") &&
      (candidate.remoteId === undefined || candidate.remoteId === null) &&
      (candidate.syncVersion === undefined || candidate.syncVersion === 1);
  });
  if (fullySupported && notes.length === parsed.length) return { kind: "valid", notes };
  return { kind: notes.length ? "mixed" : "invalid", notes };
}

export function parseLocalNotes(value: string | null): LocalLearningNote[] {
  if (!value) return [];

  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];

    return parsed.flatMap((candidate) => {
      if (
        typeof candidate !== "object" ||
        candidate === null ||
        !("id" in candidate) ||
        !("body" in candidate) ||
        typeof candidate.id !== "string" ||
        typeof candidate.body !== "string"
      ) {
        return [];
      }

      const body = candidate.body.trim();
      if (body.length < 1 || body.length > MAX_LEARNING_NOTE_LENGTH) return [];

      const timestampSeconds =
        "timestampSeconds" in candidate &&
        typeof candidate.timestampSeconds === "number"
          ? candidate.timestampSeconds
          : null;
      if (
        timestampSeconds !== null &&
        (!Number.isFinite(timestampSeconds) || timestampSeconds < 0)
      ) {
        return [];
      }

      const now = new Date().toISOString();
      return [{
        id: candidate.id,
        body,
        timestampSeconds,
        createdAt:
          "createdAt" in candidate && typeof candidate.createdAt === "string"
            ? candidate.createdAt
            : now,
        updatedAt:
          "updatedAt" in candidate && typeof candidate.updatedAt === "string"
            ? candidate.updatedAt
            : now,
      } satisfies LocalLearningNote];
    });
  } catch {
    return [];
  }
}
