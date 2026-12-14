import type { CatalogChangeEvent, Course, HomeCatalog } from "./catalog";
import { isCurrentCatalogChange, readDatedEventStamp } from "./catalog-change-evidence.ts";

export type NewUpdatedScope = "all" | "courses" | "sessions" | "updates";
export type NewContentEntry = { event: CatalogChangeEvent; course: Course };
export const newContentScopes: ReadonlyArray<{ value: NewUpdatedScope; label: string }> = [
  { value: "all", label: "전체" },
  { value: "courses", label: "새로 만나는 강의" },
  { value: "sessions", label: "추가된 회차" },
  { value: "updates", label: "새 에디션·업데이트" },
];

export function matchesNewContentScope(event: CatalogChangeEvent, scope: NewUpdatedScope) {
  if (scope === "all") return true;
  if (scope === "courses") return event.eventType === "new_learning_object" || event.eventType === "new_to_openbound";
  if (scope === "sessions") return event.eventType === "new_session";
  return event.eventType === "new_edition" || event.eventType === "major_update";
}

/** Event chronology determines order. Its clock depends on the event type, not verification. */
export function getNewContentEntries(catalog: Pick<HomeCatalog, "courses" | "changeEvents">): NewContentEntry[] {
  const courseById = new Map(catalog.courses.map((course) => [course.id, course]));
  const seen = new Set<string>();
  const changes = new Set<string>();
  const dated = catalog.changeEvents.flatMap((event) => {
    const stamp = readDatedEventStamp(event.occurredAt);
    return stamp === null ? [] : [{ event, stamp }];
  });
  return dated.sort((a, b) => b.stamp - a.stamp || a.event.id.localeCompare(b.event.id))
    .flatMap(({ event }) => {
      const course = courseById.get(event.courseId);
      if (!course || seen.has(event.id) || !isCurrentCatalogChange(course, event)) return [];
      // One arrival per target, regardless of retry ID or review time. Later
      // substantive updates on that same target remain distinct publications.
      const identity = JSON.stringify([event.courseId, event.courseEditionId, event.eventType,
        event.targetLessonId, event.eventType === "major_update" ? readDatedEventStamp(event.occurredAt) : null]);
      if (changes.has(identity)) return [];
      seen.add(event.id);
      changes.add(identity);
      return [{ event, course }];
    });
}

export function getNewContentDates(event: CatalogChangeEvent) {
  const date = (value: string | null) => {
    const stamp = readDatedEventStamp(value);
    return stamp === null ? null : new Date(stamp).toISOString().slice(0, 10);
  };
  const occurred = date(event.occurredAt);
  const source = date(event.sourcePublishedAt);
  if (event.eventType === "new_to_openbound") {
    return [`추가일 ${occurred}`, source ? `원본 공개일 ${source}` : "원본 공개일 미확인"].join(" · ");
  }
  return `${event.eventType === "major_update" ? "업데이트일" : "공개일"} ${occurred}`;
}

export function getVisibleNewContentScopes(entries: NewContentEntry[], active: NewUpdatedScope) {
  const available = newContentScopes.filter((scope) => scope.value !== "all" && entries.some(({ event }) => matchesNewContentScope(event, scope.value)));
  // One populated category needs no redundant switch. Keep directly linked empty scopes.
  if (available.length <= 1 && active === "all") return [];
  return newContentScopes.filter((scope) => scope.value === "all" || scope.value === active || available.includes(scope));
}

export function isNewCourseEntry(event: CatalogChangeEvent) {
  return event.eventType === "new_learning_object" || event.eventType === "new_to_openbound";
}

export function getNewContentEventLabel(event: CatalogChangeEvent) {
  switch (event.eventType) {
    case "new_to_openbound": return "Openbound에 새로 추가";
    case "new_learning_object": return "새로 공개된 강의";
    case "new_session": return "새 회차 공개";
    case "new_edition": return "새 에디션 공개";
    case "major_update": return "학습 콘텐츠 업데이트";
  }
}

export function getNewContentActionLabel(event: CatalogChangeEvent) {
  if (event.eventType === "new_session") return "추가된 회차 보기";
  if (event.eventType === "major_update") return "업데이트 살펴보기";
  if (event.eventType === "new_edition") return "새 에디션 살펴보기";
  return "강의 살펴보기";
}

export function getNewContentCollectionTitle(entries: NewContentEntry[]) {
  if (entries.every(({ event }) => isNewCourseEntry(event))) return "새로 만나는 강의";
  if (entries.every(({ event }) => event.eventType === "new_session")) return "추가된 회차";
  if (entries.every(({ event }) => event.eventType === "new_edition" || event.eventType === "major_update")) return "새 에디션과 업데이트";
  return "새로 만나는 강의와 업데이트";
}

/** Registration, source publication, or update publication according to the
 * event type. Use a single UTC calendar for the hero and the month shelves. */
export function getNewContentEventMonth(occurredAt: string) {
  const stamp = readDatedEventStamp(occurredAt);
  if (stamp === null) return null;
  const date = new Date(stamp);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  return { key: `${year}-${String(month).padStart(2, "0")}`, label: `${year}년 ${month}월` };
}

export function groupNewContentByMonth(entries: NewContentEntry[]) {
  const groups = new Map<string, { key: string; label: string; entries: NewContentEntry[] }>();
  for (const entry of entries) {
    const month = getNewContentEventMonth(entry.event.occurredAt);
    if (!month) continue;
    const group = groups.get(month.key) ?? { ...month, entries: [] };
    group.entries.push(entry);
    groups.set(month.key, group);
  }
  return [...groups.values()].sort((a, b) => b.key.localeCompare(a.key));
}
