export const oxford2018Id = "oxford-general-philosophy";

// Both projections represent the same official eight-lecture edition.
// Only the rows available to the learner differ; never shrink the source count.
const firstSixIds = new Set(["lecture-1", "lecture-2", "lecture-3", "lecture-4", "lecture-5", "lecture-6"]);
export function firstSixOxfordRows(courses) {
  return courses.map(course => course.id === oxford2018Id
    ? { ...course, syllabus: course.syllabus.filter(lesson => firstSixIds.has(lesson.id)) }
    : course);
}
