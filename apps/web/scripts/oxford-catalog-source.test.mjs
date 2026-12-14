import assert from "node:assert/strict";
import test from "node:test";
import { getCourseById, getLessonById, getLocalHomeCatalog } from "../src/data/catalog.ts";
import { isLearnerResource, isMediaLicence } from "../src/data/learner-materials.ts";
import { parseMediaDurationSeconds } from "../src/data/media-duration.ts";

const courseId = "oxford-general-philosophy";
const mediaRoot = "https://media.podcasts.ox.ac.uk/philfac/2018_millican_genphil";
const recordingUrl = (n) => `${mediaRoot}/GenPhil_2018_MT_${n}.mp4`;
const course = getCourseById(courseId);

test("Oxford's local 2018 edition appends official recordings 7 and 8 without changing the six existing lesson identities", () => {
  assert.equal(course.edition, "Michaelmas 2018");
  assert.equal(course.lessons, 8);
  assert.deepEqual(course.syllabus.map(({ id }) => id),
    Array.from({ length: 8 }, (_, index) => `lecture-${index + 1}`));
  assert.ok(course.syllabus.every(({ playback, availability }, index) =>
    playback.kind === "video" &&
    playback.mediaUrl === recordingUrl(index + 1) &&
    availability === "official-source"));

  const previouslyLinkedSources = [
    "genphil-20181-historical-introduction",
    "genphil-20182-matter-mind-and-humanity",
    "genphil-20183-scepticism-and-induction",
    "genphil-20184-facing-scepticism",
    "genphil-20185-mind-and-personal-identity",
    "genphil-20186-identity-self-interest-free-will",
  ];
  assert.deepEqual(course.syllabus.slice(0, 6).map(({ playback }) => playback.sourceUrl),
    previouslyLinkedSources.map((slug) => `https://podcasts.ox.ac.uk/${slug}`));
  const catalog = getLocalHomeCatalog();
  assert.strictEqual(catalog.courses.find(({ id }) => id === courseId), course);
  assert.strictEqual(catalog.spotlights.find(({ id }) => id === courseId), course);
});

test("the final local Oxford lessons preserve the official title, source, runtime and attribution", () => {
  const officialEpisodes = [
    [7, "Free Will and Responsibility", "genphil-20187-free-will-and-responsibility", 3_136],
    [8, "God and Morality", "genphil-20188-god-and-morality", 3_210],
  ];
  for (const [number, title, source, seconds] of officialEpisodes) {
    const lesson = getLessonById(course, `lecture-${number}`);
    assert.equal(lesson.sourceLabel, `Lecture ${number}`);
    assert.equal(lesson.title, title);
    assert.equal(lesson.playback.sourceUrl, `https://podcasts.ox.ac.uk/${source}`);
    assert.equal(lesson.playback.providerLabel, "University of Oxford Podcasts");
    assert.equal(parseMediaDurationSeconds(lesson.duration), seconds);
    assert.equal(lesson.optional, undefined);
  }
  assert.deepEqual(course.instructors, ["Peter Millican"]);
  const licence = course.resources.find(({ resourceType }) => resourceType === "media_licence");
  assert.ok(isMediaLicence(licence));
  assert.equal(isLearnerResource(licence), false);
  assert.equal(course.resources.filter(isLearnerResource).length, 2);
  assert.match(licence.title, /Peter Millican.*CC BY-NC-SA 2\.0 UK/);
  assert.equal(licence.officialUrl, "https://creativecommons.org/licenses/by-nc-sa/2.0/uk/");
  assert.equal(licence.availability, "available");
});
