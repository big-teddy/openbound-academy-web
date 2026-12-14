import {
  LOCAL_PROGRESS_KEY,
  LOCAL_VIDEO_PROGRESS_KEY,
  LOCAL_SAVED_COURSES_KEY,
  canAccessLocalLearnerData,
  captureLearnerDeviceValue,
  claimLocalLearnerData,
  inspectLearnerDeviceSnapshotValue,
  isLearnerDeviceSnapshotAccessible,
  readAvailableLearnerDeviceSnapshot,
  readLearnerDeviceValue,
  replaceLearnerDeviceSnapshot,
  removeLearnerDeviceValue,
  writeLearnerDeviceValue,
  type LearnerDeviceValueSnapshot,
} from "@/lib/learning/local-learner-data";

export const LEARNING_PROGRESS_KEY = LOCAL_PROGRESS_KEY;

export type CourseProgress = {
  lessonId: string;
  completedLessonIds: string[];
  positionSecondsByLesson?: Record<string, number>;
  youtubePositionsByLesson?: Record<string, Record<string, number>>;
  updatedAt: string;
};

export type LearningProgress = Record<string, CourseProgress>;
type VideoTimelines = NonNullable<CourseProgress["youtubePositionsByLesson"]>;
type VideoProgress = Record<string, VideoTimelines>;
const videoIdPattern = /^[A-Za-z0-9_-]{1,64}$/;

function validVideoTimelines(value: unknown): value is VideoTimelines {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) &&
    Object.entries(value).every(([id, positions]) => Boolean(id.length) &&
      positions !== null && typeof positions === "object" && !Array.isArray(positions) &&
      Object.keys(positions).length > 0 && Object.entries(positions).every(([videoId, seconds]) =>
        videoIdPattern.test(videoId) && typeof seconds === "number" &&
        Number.isFinite(seconds) && seconds >= 0 && seconds <= 1_209_600)));
}

function readVideoProgress(viewerId: string | null, strict: boolean) {
  const snapshot = strict
    ? captureLearnerDeviceValue(LOCAL_VIDEO_PROGRESS_KEY)
    : readAvailableLearnerDeviceSnapshot(LOCAL_VIDEO_PROGRESS_KEY);
  if (!snapshot || !isLearnerDeviceSnapshotAccessible(snapshot, viewerId)) return null;
  const observed = inspectLearnerDeviceSnapshotValue(snapshot);
  if (observed.kind !== "available") return null;
  if (observed.value === null) return { snapshot, progress: {} as VideoProgress };
  try {
    const parsed: unknown = JSON.parse(observed.value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) &&
      Object.values(parsed).every(validVideoTimelines) ? { snapshot, progress: parsed as VideoProgress } : null;
  } catch {
    return null;
  }
}

function combineTimelines(first: VideoTimelines, second: VideoTimelines) {
  return Object.fromEntries([...new Set([...Object.keys(first), ...Object.keys(second)])]
    .map((id) => [id, { ...(Object.hasOwn(first, id) ? first[id] : {}), ...(Object.hasOwn(second, id) ? second[id] : {}) }]));
}

export function inspectLearningProgress(value: string | null, viewerId?: string | null, strictVideoRead = false): {
  kind: "missing" | "valid" | "invalid" | "unsupported";
  progress: LearningProgress;
} {
  if (value === null) return { kind: "missing", progress: {} };
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { kind: "unsupported", progress: {} };
    }
    if (!isLearningProgress(parsed)) return { kind: "invalid", progress: {} };
    if (viewerId === undefined) return { kind: "valid", progress: parsed };
    const videos = readVideoProgress(viewerId, strictVideoRead);
    if (!videos) return strictVideoRead ? { kind: "invalid", progress: {} } : { kind: "valid", progress: parsed };
    return { kind: "valid", progress: Object.fromEntries(Object.entries(parsed).map(([id, course]) => {
      if (!Object.hasOwn(videos.progress, id)) return [id, course];
      return [id, { ...course, youtubePositionsByLesson: combineTimelines(
        videos.progress[id], course.youtubePositionsByLesson ?? {},
      ) }];
    })) };
  } catch {
    return { kind: "invalid", progress: {} };
  }
}

function prepareWritableProgress(viewerId: string | null, snapshot?: LearnerDeviceValueSnapshot) {
  const original = snapshot ?? captureLearnerDeviceValue(LEARNING_PROGRESS_KEY);
  if (!original || !isLearnerDeviceSnapshotAccessible(original, viewerId)) return null;
  const value = inspectLearnerDeviceSnapshotValue(original);
  if (value.kind !== "available") return null;
  const inspected = inspectLearningProgress(value.value);
  if (inspected.kind !== "valid" && inspected.kind !== "missing") return null;
  if (Object.values(inspected.progress).some((course) => course.youtubePositionsByLesson !== undefined)) {
    // An intermediate build wrote tagged positions inline. Copy first and only
    // strip after a verified write. Differing copies are not safe to reconcile.
    const videos = readVideoProgress(viewerId, true);
    if (!videos) return null;
    const merged = new Map(Object.entries(videos.progress));
    const legacy: Array<[string, CourseProgress]> = [];
    for (const [id, { youtubePositionsByLesson, ...course }] of Object.entries(inspected.progress)) {
      legacy.push([id, course]);
      if (!youtubePositionsByLesson) continue;
      const existing = merged.get(id) ?? {};
      if (Object.entries(youtubePositionsByLesson).some(([lesson, old]) =>
        Object.hasOwn(existing, lesson) && Object.entries(old).some(([video, seconds]) =>
          Object.hasOwn(existing[lesson], video) && existing[lesson][video] !== seconds))) return null;
      merged.set(id, combineTimelines(existing, youtubePositionsByLesson));
    }
    const progress = Object.fromEntries(legacy);
    const mergedVideos = { snapshot: videos.snapshot, progress: Object.fromEntries(merged) };
    return {
      mergedVideos,
      commit() {
        const legacyRaw = JSON.stringify(progress);
        if (!replaceLearnerDeviceSnapshot(mergedVideos.snapshot, JSON.stringify(mergedVideos.progress)) ||
          !replaceLearnerDeviceSnapshot(original, legacyRaw)) return null;
        const converted = captureLearnerDeviceValue(LEARNING_PROGRESS_KEY);
        if (!converted || !isLearnerDeviceSnapshotAccessible(converted, viewerId)) return null;
        const verified = inspectLearnerDeviceSnapshotValue(converted);
        if (verified.kind !== "available" || verified.value !== legacyRaw) return null;
        return { snapshot: converted, progress };
      },
    };
  }
  return { mergedVideos: null, commit: () => ({ snapshot: original, progress: inspected.progress }) };
}

function readWritableProgress(viewerId: string | null, snapshot?: LearnerDeviceValueSnapshot) {
  if (!canAccessLocalLearnerData(viewerId)) return null;
  return prepareWritableProgress(viewerId, snapshot)?.commit() ?? null;
}

function getExactVideoSeconds(progress: VideoProgress, courseId: string, lessonId: string, videoId: string) {
  const course = Object.hasOwn(progress, courseId) ? progress[courseId] : undefined;
  const lesson = course && Object.hasOwn(course, lessonId) ? course[lessonId] : undefined;
  return lesson && Object.hasOwn(lesson, videoId) ? lesson[videoId] : null;
}

export function readDeviceVideoCheckpoint(
  courseId: string,
  lessonId: string,
  videoId: string,
  viewerId: string | null = null,
): { kind: "available"; seconds: number | null } | { kind: "unavailable" } {
  if (typeof videoId !== "string" || !videoIdPattern.test(videoId)) return { kind: "unavailable" };
  const prepared = prepareWritableProgress(viewerId);
  const observed = prepared && (prepared.mergedVideos ?? readVideoProgress(viewerId, true));
  return observed ? { kind: "available", seconds: getExactVideoSeconds(observed.progress, courseId, lessonId, videoId) }
    : { kind: "unavailable" };
}

export function readLearningProgress(viewerId: string | null = null): LearningProgress {
  if (typeof window === "undefined") return {};
  if (!canAccessLocalLearnerData(viewerId)) return {};

  try {
    return inspectLearningProgress(
      readLearnerDeviceValue(LEARNING_PROGRESS_KEY, { promoteSession: false }),
      viewerId,
    ).progress;
  } catch {
    return {};
  }
}

export function readCourseProgress(courseId: string, viewerId: string | null = null) {
  return readLearningProgress(viewerId)[courseId] ?? null;
}

export function writeCourseProgress(
  courseId: string,
  lessonId: string,
  completedLessonIds: string[],
  viewerId: string | null = null,
  options: { preserveCompletion?: boolean } = {},
) {
  if (typeof window === "undefined") return false;
  if (!canAccessLocalLearnerData(viewerId)) return false;

  try {
    const writable = readWritableProgress(viewerId);
    if (!writable) return false;
    const current = writable.progress;
    const previous = current[courseId];
    const uniqueCompleted = Array.from(new Set(
      options.preserveCompletion && previous ? previous.completedLessonIds : completedLessonIds,
    ));
    current[courseId] = {
      lessonId,
      completedLessonIds: uniqueCompleted,
      positionSecondsByLesson: previous?.positionSecondsByLesson,
      updatedAt: new Date().toISOString(),
    };
    const stored = replaceLearnerDeviceSnapshot(
      writable.snapshot,
      JSON.stringify(current),
    );
    if (!stored) return false;
    transitionLocalSavedCourseToProgress(courseId);
    if (viewerId) claimLocalLearnerData(viewerId);
    return true;
  } catch {
    // Private browsing and storage policies can reject writes. Learning remains usable.
    return false;
  }
}

/** A completion action changes one lecture, never a stale whole-course set. */
export function setLocalLessonCompletion(
  courseId: string,
  lessonId: string,
  completed: boolean,
  viewerId: string | null = null,
): CourseProgress | null {
  if (typeof window === "undefined") return null;
  try {
    let rejectedSnapshot: string | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const writable = readWritableProgress(viewerId);
      if (!writable) return null;
      const signature = JSON.stringify(writable.snapshot);
      // Retry only a changed snapshot. An unchanged failure is a storage policy
      // or quota problem, not a reason to hammer the same rejected write.
      if (signature === rejectedSnapshot) return null;
      const previous = writable.progress[courseId];
      const completedIds = new Set(previous?.completedLessonIds ?? []);
      if (completed) completedIds.add(lessonId);
      else completedIds.delete(lessonId);
      const next: CourseProgress = {
        lessonId, completedLessonIds: [...completedIds],
        positionSecondsByLesson: previous?.positionSecondsByLesson,
        updatedAt: new Date().toISOString(),
      };
      const stored = replaceLearnerDeviceSnapshot(writable.snapshot, JSON.stringify({
        ...writable.progress, [courseId]: next,
      }));
      if (!stored) { rejectedSnapshot = signature; continue; }
      transitionLocalSavedCourseToProgress(courseId);
      if (viewerId) claimLocalLearnerData(viewerId);
      return next;
    }
    return null;
  } catch {
    return null;
  }
}

type PlaybackPositionOptions = { preserveCompletion?: boolean; preserveLastLesson?: boolean; youtubeVideoId?: string };
type GuardedPlaybackPositionOptions = PlaybackPositionOptions & { youtubeVideoId: string; expectedPositionSeconds: number | null };
type PlaybackPositionWriteResult = "saved" | "superseded" | "unavailable";

export function writeCoursePlaybackPosition(
  courseId: string,
  lessonId: string,
  positionSeconds: number,
  completedLessonIds: string[],
  viewerId: string | null = null,
  options: PlaybackPositionOptions = {},
) {
  return writePlaybackPosition(courseId, lessonId, positionSeconds, completedLessonIds, viewerId, options) === "saved";
}

export function writeCoursePlaybackPositionIfCurrent(
  courseId: string,
  lessonId: string,
  positionSeconds: number,
  completedLessonIds: string[],
  viewerId: string | null,
  options: GuardedPlaybackPositionOptions,
): PlaybackPositionWriteResult {
  const expected = options.expectedPositionSeconds;
  if (typeof options.youtubeVideoId !== "string" ||
    (expected !== null && (!Number.isFinite(expected) || expected < 0))) return "unavailable";
  return writePlaybackPosition(courseId, lessonId, positionSeconds, completedLessonIds, viewerId, options, { expected });
}

function writePlaybackPosition(
  courseId: string,
  lessonId: string,
  positionSeconds: number,
  completedLessonIds: string[],
  viewerId: string | null,
  options: PlaybackPositionOptions,
  guard?: { expected: number | null },
): PlaybackPositionWriteResult {
  if (!Number.isFinite(positionSeconds)) return "unavailable";
  const videoId = options.youtubeVideoId;
  if (videoId !== undefined && !videoIdPattern.test(videoId)) return "unavailable";
  if (typeof window === "undefined") return "unavailable";
  // The guarded path uses strict owner-checked snapshots and the read-only
  // preflight below; the legacy guest access helper can retire an owner marker.
  if (!guard && !canAccessLocalLearnerData(viewerId)) return "unavailable";

  try {
    const prepared = prepareWritableProgress(viewerId);
    if (!prepared) return "unavailable";
    const observed = guard ? prepared.mergedVideos ?? readVideoProgress(viewerId, true) : null;
    if (guard) {
      if (!observed || !videoId) return "unavailable";
      // A stale writer has no effect on either storage key, including while an
      // old inline checkpoint is waiting for compatibility migration.
      if (getExactVideoSeconds(observed.progress, courseId, lessonId, videoId) !== guard.expected) return "superseded";
    }
    const writable = prepared.commit();
    if (!writable) return "unavailable";
    const current = writable.progress;
    const previous = current[courseId];
    const videos = videoId && (prepared.mergedVideos ? readVideoProgress(viewerId, true) : observed ?? readVideoProgress(viewerId, true));
    if (videoId && (!videos ||
      (guard && getExactVideoSeconds(videos.progress, courseId, lessonId, videoId) !== guard.expected))) return "unavailable";
    const normalizedPosition = Math.min(
      1_209_600,
      Math.max(0, Math.floor(positionSeconds)),
    );
    current[courseId] = {
      lessonId: options.preserveLastLesson ? previous?.lessonId ?? lessonId : lessonId,
      completedLessonIds: Array.from(new Set(
        options.preserveCompletion && previous ? previous.completedLessonIds : completedLessonIds,
      )),
      positionSecondsByLesson: videoId ? previous?.positionSecondsByLesson : {
        ...previous?.positionSecondsByLesson,
        [lessonId]: normalizedPosition,
      },
      updatedAt: options.preserveLastLesson && previous && previous.lessonId !== lessonId
        ? previous.updatedAt : new Date().toISOString(),
    };
    const stored = replaceLearnerDeviceSnapshot(
      writable.snapshot,
      JSON.stringify(current),
    );
    if (!stored) return "unavailable";
    if (videoId && videos) {
      const timelines = Object.hasOwn(videos.progress, courseId) ? videos.progress[courseId] : {};
      const old = Object.hasOwn(timelines, lessonId) ? timelines[lessonId] : {};
      if (!replaceLearnerDeviceSnapshot(videos.snapshot, JSON.stringify({
        ...videos.progress, [courseId]: { ...timelines, [lessonId]: { ...old, [videoId]: normalizedPosition } },
      }))) return "unavailable";
    }
    transitionLocalSavedCourseToProgress(courseId);
    if (viewerId) claimLocalLearnerData(viewerId);
    return "saved";
  } catch {
    return "unavailable";
  }
}

function transitionLocalSavedCourseToProgress(courseId: string) {
  try {
    const raw = readLearnerDeviceValue(LOCAL_SAVED_COURSES_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const remaining = parsed.filter(
      (item): item is string => typeof item === "string" && item !== courseId,
    );
    if (remaining.length === parsed.length) return;
    if (!remaining.length) {
      removeLearnerDeviceValue(LOCAL_SAVED_COURSES_KEY);
      return;
    }
    writeLearnerDeviceValue(
      LOCAL_SAVED_COURSES_KEY,
      JSON.stringify(remaining),
    );
  } catch {
    // Progress is authoritative; a stale saved marker can be retried later.
  }
}

export function removeCourseProgress(
  courseId: string,
  viewerId: string | null = null,
  snapshot?: LearnerDeviceValueSnapshot,
) {
  if (typeof window === "undefined") return false;
  if (!canAccessLocalLearnerData(viewerId)) return false;

  try {
    const writable = readWritableProgress(viewerId, snapshot);
    if (!writable) return false;
    const videos = readVideoProgress(viewerId, true);
    // A legacy course row anchors the newer device history. Retiring the row
    // after an account upload cannot safely retire a separate video history.
    if (!videos || Object.hasOwn(videos.progress, courseId)) return false;
    const current = writable.progress;
    if (!(courseId in current)) return true;
    delete current[courseId];
    if (Object.keys(current).length === 0) {
      return replaceLearnerDeviceSnapshot(writable.snapshot, null);
    }
    return replaceLearnerDeviceSnapshot(
      writable.snapshot,
      JSON.stringify(current),
    );
  } catch {
    return false;
  }
}

/** A known account completion retires only the matching device checkpoint. */
export function retireDeviceCompletionCheckpoint(courseId: string, lessonId: string, viewerId: string, videoId?: string) {
  const writable = readWritableProgress(viewerId);
  if (!writable) return false;
  const course = writable.progress[courseId];
  if (!course) return true;
  const videos = readVideoProgress(viewerId, true);
  if (!videos) return false;
  const courseVideos = Object.hasOwn(videos.progress, courseId) ? videos.progress[courseId] : {};
  const lessonVideos = Object.hasOwn(courseVideos, lessonId) ? courseVideos[lessonId] : undefined;
  const completed = course.completedLessonIds.filter((id) => id !== lessonId);
  const hasLegacy = !lessonVideos && Object.hasOwn(course.positionSecondsByLesson ?? {}, lessonId);
  if (videoId && lessonVideos && Object.hasOwn(lessonVideos, videoId) && lessonVideos[videoId] !== 0 &&
    !replaceLearnerDeviceSnapshot(videos.snapshot, JSON.stringify({
      ...videos.progress, [courseId]: { ...courseVideos, [lessonId]: { ...lessonVideos, [videoId]: 0 } },
    }))) return false;
  if (completed.length === course.completedLessonIds.length && !hasLegacy) return true;
  const updated = { ...course, completedLessonIds: completed };
  if (hasLegacy) {
    updated.positionSecondsByLesson = { ...course.positionSecondsByLesson };
    delete updated.positionSecondsByLesson[lessonId];
  }
  return replaceLearnerDeviceSnapshot(writable.snapshot, JSON.stringify({ ...writable.progress, [courseId]: updated }));
}

function isLearningProgress(value: unknown): value is LearningProgress {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;

  return Object.values(value).every((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
    const candidate = entry as Partial<CourseProgress>;
    if (Object.keys(candidate).some((key) => ![
      "lessonId", "completedLessonIds", "positionSecondsByLesson", "youtubePositionsByLesson", "updatedAt",
    ].includes(key))) return false;
    const positionSecondsByLesson = candidate.positionSecondsByLesson;
    const validPositions =
      positionSecondsByLesson === undefined ||
      (
        positionSecondsByLesson !== null &&
        typeof positionSecondsByLesson === "object" &&
        !Array.isArray(positionSecondsByLesson) &&
        Object.entries(positionSecondsByLesson).every(
          ([lessonId, seconds]) =>
            lessonId.length > 0 &&
            typeof seconds === "number" &&
            Number.isFinite(seconds) &&
            seconds >= 0 &&
            seconds <= 1_209_600,
        )
      );
    const videoPositions = candidate.youtubePositionsByLesson;
    const validVideoPositions = videoPositions === undefined || validVideoTimelines(videoPositions);
    return (
      typeof candidate.lessonId === "string" &&
      Array.isArray(candidate.completedLessonIds) &&
      candidate.completedLessonIds.every((item) => typeof item === "string") &&
      validPositions &&
      validVideoPositions &&
      typeof candidate.updatedAt === "string"
    );
  });
}
