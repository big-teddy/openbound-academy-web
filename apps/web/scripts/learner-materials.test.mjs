import assert from "node:assert/strict";
import test from "node:test";
import { isLearnerMaterialLabel, isLearnerResource } from "../src/data/learner-materials.ts";

test("standalone syllabus documents are excluded by structured type or exact label", () => {
  for (const resourceType of ["syllabus", "Course-Syllabus", " Official Syllabus "]) {
    assert.equal(isLearnerResource({ resourceType, title: "6.1200J" }), false);
  }
  for (const title of ["Syllabus", "Official Course Syllabus (PDF)", "공식 강의계획서.pdf", "수업 계획서 [PDF]"]) {
    assert.equal(isLearnerResource({ resourceType: "official_material", title }), false);
    assert.equal(isLearnerMaterialLabel(title), false);
  }
});

test("course pages, course notes, assignments and combined resource pages remain available", () => {
  for (const title of ["공식 과정 페이지", "강의 노트", "MIT 과제", "Syllabus and Readings"]) {
    assert.equal(isLearnerResource({ resourceType: "official_material", title }), true);
    assert.equal(isLearnerMaterialLabel(title), true);
  }
});
