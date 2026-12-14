import type { Course, Lesson } from "./catalog.ts";
import { getFullCourseRecordings, hasPlatformRecordingLink, isReviewedCourseIntroduction } from "./course-coverage.ts";

type OutlineItem = Pick<Lesson, "sourceLabel" | "sourceGroupLabel" | "title">;
export const MAX_OUTLINE_QUERY = 80;
export const MIN_SEARCHABLE_OUTLINE = 6;

function normalize(value: string) {
  return value.normalize("NFKC").toLowerCase().trim();
}

const units: Record<string, string> = {
  lecture: "lecture", lesson: "lecture", "강": "lecture", "강의": "lecture",
  week: "week", "주": "week", "주차": "week",
  session: "session", "세션": "session", seminar: "seminar", "세미나": "seminar",
  workshop: "workshop", "워크숍": "workshop", part: "part", "부": "part", "특강": "talk", "강연": "talk",
  "회": "any", "회차": "any",
};

// A source number is not the position of the item in our (possibly partial) list.
// Keep 0.5, 1.1 and 1.10 distinct. Never extract a number from a title or date.
export function readOutlineNumber(label: string) {
  const text = normalize(label);
  const prefix = /^([a-z가-힣]+)\s*([0-9]+(?:[.-][0-9]+)*[a-z]?)$/u.exec(text);
  const suffix = /^(?:제\s*)?([0-9]+(?:[.-][0-9]+)*[a-z]?)\s*(강|주차|주|회차|회|부)$/u.exec(text);
  const marker = prefix?.[1] ?? suffix?.[2] ?? "";
  const unit = Object.hasOwn(units, marker) ? units[marker] : undefined;
  const number = prefix?.[2] ?? suffix?.[1];
  return unit && number ? { unit, number } : null;
}

export function outlineActionNumber(label: string) {
  const source = readOutlineNumber(label);
  if (!source) return "";
  switch (source.unit) {
    case "lecture": return `${source.number}강`;
    case "week": return `${source.number}주차`;
    case "part": return `${source.number}부`;
    case "any": return `${source.number}회차`;
    default: return label;
  }
}

/** Translate a recognized unit for learners only. Preserve named sessions and canonical labels. */
export function displayOutlineLabel(label: string | undefined) {
  return label ? outlineActionNumber(label) || label : "";
}

/** A completed optional introduction does not imply the first required recording
 * was watched. This cue only describes an existing target; it never chooses it. */
export function mixedOutlineCue(
  course: Course | undefined, lesson: Lesson | undefined,
  { hasRequiredCompletion, hasPosition }: { hasRequiredCompletion: boolean; hasPosition: boolean },
) {
  if (course?.catalogFormat !== "course" || !lesson || !hasPlatformRecordingLink(lesson)) return null;
  const number = outlineActionNumber(lesson.sourceLabel);
  if (!number) return null;
  if (lesson.optional) {
    return isReviewedCourseIntroduction(lesson) ? { kind: "intro", label: `${number} 소개` } as const : null;
  }
  if (hasPosition || hasRequiredCompletion || course.syllabus.length <= course.lessons ||
      getFullCourseRecordings(course)?.[0]?.id !== lesson.id) return null;
  return { kind: "start", label: `본강 시작 · ${number}` } as const;
}

export function matchingOutlineIndices(items: readonly OutlineItem[], input: string) {
  const query = normalize(input.slice(0, MAX_OUTLINE_QUERY));
  const requested = readOutlineNumber(query) ??
    (/^[0-9]+(?:[.-][0-9]+)*[a-z]?$/u.test(query) ? { unit: "any", number: query } : null);
  const words = query.split(/\s+/u);
  return items.flatMap((item, index) => {
    if (requested) {
      // Only an explicitly grouped recording shares its parent's number.
      // Never make numeric searches prefix matches (e.g. 24 vs 24b, 4.1 vs 4.10).
      const matches = (label: string) => {
        const source = readOutlineNumber(label);
        return source && (requested.unit === "any" || requested.unit === source.unit) &&
          requested.number.replace(/^0+(?=\d)/u, "") === source.number.replace(/^0+(?=\d)/u, "");
      };
      return matches(item.sourceLabel) || (item.sourceGroupLabel && matches(item.sourceGroupLabel)) ? [index] : [];
    }
    const text = normalize(item.title + " " + item.sourceLabel);
    return words.every(word => text.includes(word)) ? [index] : [];
  });
}
