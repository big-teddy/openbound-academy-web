import { lectureReviewSignals } from "../../apps/web/src/lib/lecture-review.mjs";

const PROMOTIONAL_MARKERS = [
  "admissions",
  "apply now",
  "campus tour",
  "commencement",
  "fundraising",
  "give now",
  "student life",
];
const COURSE_MARKERS = [
  "course",
  "class",
  "lecture series",
  "introduction to",
  "fundamentals of",
];
const LECTURE_MARKERS = ["lecture", "week", "lesson", "session", "chapter"];
const SPECIAL_MARKERS = [
  "public lecture",
  "guest lecture",
  "keynote",
  "colloquium",
  "seminar",
  "special lecture",
];

export function classifySourceItem(item) {
  const title = normalize(item.title);
  const description = normalize(item.description);
  const parentTitle = normalize(item.parentTitle);
  const evidence = `${title} ${description} ${parentTitle}`;
  const reasons = [];

  // A playlist proves membership, not that a clip is a complete class.
  // Use the video's own title: "Introduction to Algorithms" is not a trailer.
  if (item.itemKind === "video") {
    reasons.push(...lectureReviewSignals(title, item.durationSeconds));
    if (reasons.includes("preview-marker")) return held("promotional", 0.94, reasons);
    if (reasons.length && !containsAny(evidence, PROMOTIONAL_MARKERS)) {
      return held("review_required", 0.25, reasons);
    }
  }

  if (containsAny(evidence, PROMOTIONAL_MARKERS)) {
    reasons.push("promotional-marker");
    return held("promotional", 0.94, reasons);
  }

  if (
    ["playlist", "learning_program", "course_page", "series"].includes(
      item.itemKind,
    ) &&
    Number(item.totalItems ?? 0) >= 3 &&
    containsAny(evidence, COURSE_MARKERS)
  ) {
    reasons.push("structured-sequence", "course-title-marker");
    return held("course", 0.9, reasons);
  }

  if (
    item.itemKind === "video" &&
    parentTitle &&
    containsAny(title, LECTURE_MARKERS)
  ) {
    reasons.push("sequenced-video", "lecture-title-marker");
    return held("lecture_series", 0.82, reasons);
  }

  if (item.itemKind === "video" && containsAny(evidence, SPECIAL_MARKERS)) {
    reasons.push("special-event-marker");
    return held("special_lecture", 0.78, reasons);
  }

  reasons.push("insufficient-structure-evidence");
  return held("review_required", 0.25, reasons);
}

function held(classification, confidence, reasons) {
  return {
    classification,
    confidence,
    reasons,
    reviewState: "pending",
    publicationEligible: false,
  };
}

function containsAny(value, markers) {
  return markers.some((marker) => value.includes(marker));
}

function normalize(value) {
  return String(value ?? "").normalize("NFKC").trim().toLocaleLowerCase("en");
}
