import type { Lesson } from "./catalog.ts";

/** One-based session position confirmed against the official course outline. */
export type ReviewedRollingLesson = {
  officialPosition: number;
  lesson: Lesson;
};

export type RollingSyllabusHoldReason =
  | "invalid-position"
  | "invalid-lesson-id"
  | "unreviewed-playback"
  | "position-conflict"
  | "occupied-position"
  | "lesson-reordered"
  | "video-already-linked"
  | "duplicate-lesson-id"
  | "duplicate-video-id"
  | "existing-syllabus-conflict"
  | "missing-earlier-position";

type IndexedObservation = { observation: ReviewedRollingLesson; index: number };

const youtubeVideoIdPattern = /^[A-Za-z0-9_-]{11}$/u;
const immutableLessonIdPattern = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/u;

function isSupportedLessonId(id: unknown): id is string {
  return typeof id === "string" && id.length <= 128 && immutableLessonIdPattern.test(id);
}

function getVideoId(lesson: Lesson) {
  const videoId = lesson?.playback?.kind === "youtube" ? lesson.playback.videoId : undefined;
  return typeof videoId === "string" && youtubeVideoIdPattern.test(videoId) ? videoId : undefined;
}

function hasReviewedYoutubePlayback(lesson: Lesson) {
  const videoId = getVideoId(lesson);
  if (lesson.availability !== "official-source" || lesson.playback?.kind !== "youtube" || !videoId) return false;
  const { watchUrl, verifiedAt } = lesson.playback;
  if (typeof verifiedAt !== "string" || !verifiedAt.trim() || typeof watchUrl !== "string") return false;
  try {
    const url = new URL(watchUrl);
    if (url.username || url.password) return false;
    if (url.origin === "https://youtu.be") return url.pathname === `/${videoId}`;
    return (url.origin === "https://www.youtube.com" || url.origin === "https://youtube.com") &&
      url.pathname === "/watch" && url.searchParams.getAll("v").length === 1 && url.searchParams.get("v") === videoId;
  } catch {
    return false;
  }
}

/** Reconcile only an appendable prefix of explicitly reviewed observations.
 * This neither infers review from upload order nor changes course identity,
 * eligibility, media already in the syllabus, or any learner record. */
export function reconcileRollingCourseSyllabus(
  existing: Lesson[],
  observed: readonly ReviewedRollingLesson[],
): {
  syllabus: Lesson[];
  added: Lesson[];
  held: { observation: ReviewedRollingLesson; reason: RollingSyllabusHoldReason }[];
} {
  const idPositions = new Map<string, number>();
  const knownVideos = new Set<string>();
  let existingConflict = false;
  for (const [index, lesson] of existing.entries()) {
    const videoId = getVideoId(lesson);
    if (!isSupportedLessonId(lesson?.id) || idPositions.has(lesson.id) ||
        (lesson.playback?.kind === "youtube" && (!videoId || knownVideos.has(videoId)))) {
      existingConflict = true;
      continue;
    }
    idPositions.set(lesson.id, index + 1);
    if (videoId) knownVideos.add(videoId);
  }

  const byPosition = new Map<number, IndexedObservation[]>();
  const heldReasons = new Map<number, RollingSyllabusHoldReason>();
  const holdAll = (rows: readonly IndexedObservation[], reason: RollingSyllabusHoldReason) => {
    for (const { index } of rows) if (!heldReasons.has(index)) heldReasons.set(index, reason);
  };
  for (const [index, observation] of observed.entries()) {
    if (!Number.isSafeInteger(observation.officialPosition) || observation.officialPosition < 1) {
      heldReasons.set(index, "invalid-position");
      continue;
    }
    const group = byPosition.get(observation.officialPosition) ?? [];
    group.push({ observation, index });
    byPosition.set(observation.officialPosition, group);
    if (!isSupportedLessonId(observation.lesson?.id)) heldReasons.set(index, "invalid-lesson-id");
    else if (!hasReviewedYoutubePlayback(observation.lesson)) {
      heldReasons.set(index, "unreviewed-playback");
    }
  }

  const appendable = new Map<number, IndexedObservation[]>();
  const incomingIds = new Map<string, IndexedObservation[]>();
  const incomingVideos = new Map<string, IndexedObservation[]>();
  for (const [position, rows] of byPosition) {
    const { lesson } = rows[0].observation;
    const videoId = getVideoId(lesson);
    const canonical = existing[position - 1];
    const sameIdentity = rows.every(({ observation, index }) => !heldReasons.has(index) &&
      observation.lesson.id === lesson.id && getVideoId(observation.lesson) === videoId);
    if (!sameIdentity || !videoId) {
      holdAll(rows, "position-conflict");
      existingConflict ||= Boolean(canonical);
      continue;
    }
    if (canonical?.id === lesson.id && getVideoId(canonical) === videoId) continue;
    const knownPosition = idPositions.get(lesson.id);
    if (canonical || knownPosition !== undefined || knownVideos.has(videoId)) {
      holdAll(rows, knownPosition !== undefined && knownPosition !== position ? "lesson-reordered"
        : canonical ? "occupied-position" : "video-already-linked");
      // A changed reading of an existing slot needs review before any append.
      existingConflict ||= Boolean(canonical) || knownPosition !== undefined;
      continue;
    }
    appendable.set(position, rows);
    const sameIds = incomingIds.get(lesson.id) ?? [];
    sameIds.push(...rows);
    incomingIds.set(lesson.id, sameIds);
    const sameVideos = incomingVideos.get(videoId) ?? [];
    sameVideos.push(...rows);
    incomingVideos.set(videoId, sameVideos);
  }

  for (const [groups, reason] of [
    [incomingIds, "duplicate-lesson-id"], [incomingVideos, "duplicate-video-id"],
  ] as const) {
    for (const group of groups.values()) {
      if (new Set(group.map(({ observation }) => observation.officialPosition)).size > 1) holdAll(group, reason);
    }
  }

  const added: Lesson[] = [];
  for (const [position, rows] of [...appendable].sort(([left], [right]) => left - right)) {
    if (heldReasons.has(rows[0].index)) continue;
    if (existingConflict) holdAll(rows, "existing-syllabus-conflict");
    else if (position !== existing.length + added.length + 1) holdAll(rows, "missing-earlier-position");
    else added.push(rows[0].observation.lesson);
  }

  const held = observed.flatMap((observation, index) => {
    const reason = heldReasons.get(index);
    return reason ? [{ observation, reason }] : [];
  });
  return { syllabus: added.length ? [...existing, ...added] : existing, added, held };
}
