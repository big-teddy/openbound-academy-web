/** Match the whole learning route. A shared lesson slug in another course or
 * a hash/query-only history entry must not select a lesson in this room. */
export function getLearningLessonId(pathname: string | null, courseId: string, lessonIds: readonly string[]) {
  if (!pathname) return null;
  const match = /^\/learn\/([^/]+)\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  try {
    const routeCourseId = decodeURIComponent(match[1]);
    const lessonId = decodeURIComponent(match[2]);
    return routeCourseId === courseId && lessonIds.includes(lessonId) ? lessonId : null;
  } catch { return null; }
}

export function buildLearningHistoryHref(courseId: string, lessonId: string, search: string, hash: string) {
  return `/learn/${encodeURIComponent(courseId)}/${encodeURIComponent(lessonId)}${search}${hash}`;
}
