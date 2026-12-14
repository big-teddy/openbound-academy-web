import type { LearningResource } from "./catalog.ts";

const syllabusTypes = new Set(["syllabus", "course_syllabus", "official_syllabus"]);
const mediaLicenceTypes = new Set(["media_licence", "media_license"]);

function normalizedResourceType(value: string) {
  return value.normalize("NFKC").trim().toLowerCase().replace(/[\s-]+/gu, "_");
}

export function isMediaLicence(resource: Pick<LearningResource, "resourceType">) {
  return mediaLicenceTypes.has(normalizedResourceType(resource.resourceType));
}

export function isLearnerMaterialLabel(label: string) {
  const name = label.normalize("NFKC").trim().toLowerCase()
    .replace(/(?:\.pdf|\s*\(pdf\)|\s*\[pdf\])$/u, "").trim();
  // Match standalone document names, not articles or mixed material bundles.
  return !/^(?:(?:official\s+)?(?:course\s+)?syllabus|(?:공식\s*)?(?:강의|수업|교과목|과목)\s*계획서)$/u.test(name);
}

export function isLearnerResource(resource: Pick<LearningResource, "resourceType" | "title">) {
  return !isMediaLicence(resource) && !syllabusTypes.has(normalizedResourceType(resource.resourceType)) &&
    isLearnerMaterialLabel(resource.title);
}
