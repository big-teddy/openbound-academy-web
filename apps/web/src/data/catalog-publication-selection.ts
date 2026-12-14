type RevisionBinding = {
  course_revision_id: number;
  lecture_id: number;
  position: number;
  required: boolean;
};

/**
 * A partial publication need not match the official inventory. Its visible
 * bindings must still identify one unambiguous start and resolve within the
 * selected edition. Never drop a broken row and promote its successor.
 */
export function indexPublishedSyllabi<T extends {
  id: number;
  course_edition_id: number;
  slug: string;
  availability_status: string;
}>(lectures: readonly T[], bindings: readonly RevisionBinding[]) {
  const byId = new Map<number, T | null>();
  for (const lecture of lectures) {
    byId.set(lecture.id, byId.has(lecture.id) ? null : lecture);
  }
  const byRevision = new Map<number, RevisionBinding[]>();
  for (const binding of bindings) {
    const group = byRevision.get(binding.course_revision_id) ?? [];
    group.push(binding);
    byRevision.set(binding.course_revision_id, group);
  }

  return (editionId: number, revisionId: number) => {
    const ordered = byRevision.get(revisionId)?.toSorted((a, b) => a.position - b.position);
    if (!ordered?.length) return null;

    const resolved: { lecture: T; required: boolean }[] = [];
    const slugs = new Set<string>();
    for (const { position, lecture_id: id, required } of ordered) {
      const lecture = byId.get(id);
      // Positions describe the reviewed list (1..n), not the university's
      // numbering. An invisible row can follow an optional introduction.
      if (
        position !== resolved.length + 1 ||
        !Number.isSafeInteger(id) || id < 1 || typeof required !== "boolean" ||
        !lecture || lecture.course_edition_id !== editionId ||
        typeof lecture.slug !== "string" || !lecture.slug.trim() || slugs.has(lecture.slug) ||
        (lecture.availability_status !== "official_source" &&
          lecture.availability_status !== "temporarily_unavailable")
      ) return null;
      slugs.add(lecture.slug);
      resolved.push({ lecture, required });
    }
    return resolved;
  };
}

export type PublishedEditionCandidate = {
  id: number;
  course_id: number;
  published_revision_id: number | null;
  recommended: boolean;
  year: number | null;
};

export type PrimarySubjectBinding = {
  learning_object_id: number;
  subject_id: number;
  is_primary: boolean;
};

/**
 * A course may retain multiple published editions. Prefer the editorially
 * recommended edition, then the newest known year, then the highest immutable
 * id. Rows without a current published revision are never presentation-ready.
 */
export function selectPublishedEditions<
  T extends PublishedEditionCandidate,
>(rows: readonly T[]) {
  const candidates = new Map<number, T[]>();
  for (const row of rows) {
    if (row.published_revision_id === null) continue;
    const current = candidates.get(row.course_id) ?? [];
    current.push(row);
    candidates.set(row.course_id, current);
  }

  return new Map(
    [...candidates].map(([courseId, editions]) => {
      const selected = editions.toSorted((left, right) => {
        if (left.recommended !== right.recommended) {
          return left.recommended ? -1 : 1;
        }
        const leftYear = left.year ?? Number.NEGATIVE_INFINITY;
        const rightYear = right.year ?? Number.NEGATIVE_INFINITY;
        if (leftYear !== rightYear) return rightYear - leftYear;
        return right.id - left.id;
      })[0];
      return [courseId, selected] as const;
    }),
  );
}

/**
 * Publication is held when editorial data violates the one-primary-subject
 * contract. This avoids making response order choose a category silently.
 */
export function selectUniquePrimarySubjects<
  T extends PrimarySubjectBinding,
>(rows: readonly T[]) {
  const candidates = new Map<number, T[]>();
  for (const row of rows) {
    if (!row.is_primary) continue;
    const current = candidates.get(row.learning_object_id) ?? [];
    current.push(row);
    candidates.set(row.learning_object_id, current);
  }

  return new Map(
    [...candidates].flatMap(([objectId, bindings]) =>
      bindings.length === 1
        ? [[objectId, bindings[0]] as const]
        : [],
    ),
  );
}
