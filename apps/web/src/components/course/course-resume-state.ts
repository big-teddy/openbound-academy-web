export type CourseResumeMode = "new" | "in-progress" | "completed";

export type CourseResumeTarget = {
  lessonId: string;
  mode: CourseResumeMode;
  completedLessonIds: ReadonlySet<string>;
  checkpoint?: { source: string; seconds: number };
};

type CourseResumeRequest = {
  scopeKey: string;
  requestVersion: number;
};

export type CourseResumeState =
  | (CourseResumeRequest & { status: "loading" })
  | (CourseResumeRequest & {
      status: "ready";
      target: CourseResumeTarget;
    })
  | (CourseResumeRequest & { status: "error" });

export type CourseResumeAction =
  | (CourseResumeRequest & { type: "started" })
  | (CourseResumeRequest & {
      type: "resolved";
      target: CourseResumeTarget;
    })
  | (CourseResumeRequest & { type: "failed" });

export function getCourseResumeScopeKey(
  courseId: string,
  viewerId: string | null,
) {
  return JSON.stringify([courseId, viewerId]);
}

export function createCourseResumeLoadingState(
  scopeKey: string,
  requestVersion: number,
): CourseResumeState {
  return { status: "loading", scopeKey, requestVersion };
}

export function reduceCourseResumeState(
  state: CourseResumeState,
  action: CourseResumeAction,
): CourseResumeState {
  if (action.type === "started") {
    return createCourseResumeLoadingState(
      action.scopeKey,
      action.requestVersion,
    );
  }

  if (
    state.scopeKey !== action.scopeKey ||
    state.requestVersion !== action.requestVersion
  ) {
    return state;
  }

  if (action.type === "resolved") {
    if (state.status === "ready" && state.target.lessonId === action.target.lessonId &&
      state.target.mode === action.target.mode &&
      state.target.checkpoint?.source === action.target.checkpoint?.source &&
      state.target.checkpoint?.seconds === action.target.checkpoint?.seconds &&
      state.target.completedLessonIds.size === action.target.completedLessonIds.size &&
      Array.from(action.target.completedLessonIds).every((id) => state.target.completedLessonIds.has(id))) {
      return state;
    }
    return {
      status: "ready",
      scopeKey: action.scopeKey,
      requestVersion: action.requestVersion,
      target: action.target,
    };
  }

  return {
    status: "error",
    scopeKey: action.scopeKey,
    requestVersion: action.requestVersion,
  };
}

export function selectCourseResumeState(
  state: CourseResumeState,
  scopeKey: string,
  requestVersion: number,
): CourseResumeState {
  if (
    state.scopeKey === scopeKey &&
    state.requestVersion === requestVersion
  ) {
    return state;
  }

  return createCourseResumeLoadingState(scopeKey, requestVersion);
}
