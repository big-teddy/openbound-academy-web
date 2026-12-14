"use client";

import { useCallback, useEffect, useState } from "react";
import {
  LOCAL_SAVED_COURSES_KEY,
  canAccessLocalLearnerData,
  canMigrateLocalLearnerDataSafely,
  captureLearnerDeviceValue,
  inspectLearnerDeviceSnapshotValue,
  isLearnerDeviceSnapshotAccessible,
  readLearnerDeviceValue,
  releaseLocalLearnerClaimIfSettled,
  removeLearnerDeviceValue,
  replaceLearnerDeviceSnapshot,
  writeLearnerDeviceValue,
  withLocalLearnerMigrationLock,
} from "@/lib/learning/local-learner-data";
import { createClient } from "@/lib/supabase/client";

type SaveResult = {
  ok: boolean;
  saved: boolean;
  synced: boolean;
};

export function readLocalSavedCourses() {
  try {
    const stored: unknown = JSON.parse(
      readLearnerDeviceValue(LOCAL_SAVED_COURSES_KEY) ?? "[]",
    );
    return new Set(
      Array.isArray(stored)
        ? stored.filter((item): item is string => typeof item === "string")
        : [],
    );
  } catch {
    return new Set<string>();
  }
}

export function writeLocalSavedCourses(savedIds: Set<string>) {
  if (!savedIds.size) return removeLearnerDeviceValue(LOCAL_SAVED_COURSES_KEY);
  return writeLearnerDeviceValue(
    LOCAL_SAVED_COURSES_KEY,
    JSON.stringify([...savedIds]),
  );
}

function removeMigratedLocalCourses(courseSlugs: Iterable<string>, viewerId: string) {
  if (!canAccessLocalLearnerData(viewerId)) return;
  const snapshot = captureLearnerDeviceValue(LOCAL_SAVED_COURSES_KEY);
  if (!snapshot || !isLearnerDeviceSnapshotAccessible(snapshot, viewerId, true)) return;
  const inspected = inspectLearnerDeviceSnapshotValue(snapshot);
  if (inspected.kind !== "available") return;
  try {
    const parsed: unknown = JSON.parse(inspected.value ?? "[]");
    if (!Array.isArray(parsed) || !parsed.every((slug) => typeof slug === "string" && slug.length > 0)) return;
    const remaining = new Set<string>(parsed);
    for (const slug of courseSlugs) remaining.delete(slug);
    replaceLearnerDeviceSnapshot(snapshot, remaining.size ? JSON.stringify([...remaining]) : null);
  } catch {
    // Unknown formats are preserved rather than reconstructed from a subset.
  }
}

/**
 * Merge anonymous device saves into the authenticated library. Keep any
 * unresolved slugs on-device so a later catalog sync can retry them.
 */
export async function migrateLocalSavedCourses(
  viewerId: string,
  isCurrent: () => boolean = () => true,
) {
  return withLocalLearnerMigrationLock(async () => {
    if (!isCurrent() || !await canMigrateLocalLearnerDataSafely(viewerId, isCurrent) || !isCurrent()) {
      return new Set<string>();
    }
    const snapshot = captureLearnerDeviceValue(LOCAL_SAVED_COURSES_KEY);
    if (!snapshot || !isLearnerDeviceSnapshotAccessible(snapshot, viewerId, true)) return new Set<string>();
    const value = inspectLearnerDeviceSnapshotValue(snapshot);
    if (value.kind !== "available") return new Set<string>();
    try {
      const parsed: unknown = JSON.parse(value.value ?? "[]");
      if (!Array.isArray(parsed) || !parsed.every((slug) => typeof slug === "string" && slug.length > 0)) return new Set<string>();
    } catch {
      return new Set<string>();
    }
    const localSavedIds = readLocalSavedCourses();
    if (!localSavedIds.size) return localSavedIds;

    const supabase = createClient();
    if (!supabase) return localSavedIds;

    const { data: learningObjects, error: objectError } = await supabase
    .from("learning_objects")
    .select("id, slug")
    .in("slug", [...localSavedIds])
    .eq("status", "published");
    if (!isCurrent() || objectError || !learningObjects?.length) return localSavedIds;

    const { error: migrationError } = await supabase
    .from("saved_learning_objects")
    .upsert(
      learningObjects.map((learningObject) => ({
        user_id: viewerId,
        learning_object_id: learningObject.id,
        course_edition_id: null,
      })),
      {
        onConflict: "user_id,learning_object_id,course_edition_id",
        ignoreDuplicates: true,
      },
    );

    if (!isCurrent() || migrationError) return localSavedIds;
    const remaining = new Set(localSavedIds);
    for (const learningObject of learningObjects) remaining.delete(learningObject.slug);
    // A late acknowledgement must not remove saves added or re-owned while
    // the request was in flight. Keep the full copy for an idempotent retry.
    if (replaceLearnerDeviceSnapshot(snapshot, remaining.size ? JSON.stringify([...remaining]) : null)) {
      releaseLocalLearnerClaimIfSettled(viewerId);
    }
    return canAccessLocalLearnerData(viewerId) ? readLocalSavedCourses() : new Set<string>();
  });
}

export function useSavedCourses(viewerId: string | null) {
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;

    const load = async () => {
      if (!viewerId) {
        if (active) {
          setSavedIds(
            canAccessLocalLearnerData(null)
              ? readLocalSavedCourses()
              : new Set(),
          );
          setReady(true);
        }
        return;
      }

      const supabase = createClient();
      if (!supabase) {
        if (active) {
          setSavedIds(
            canAccessLocalLearnerData(viewerId)
              ? readLocalSavedCourses()
              : new Set(),
          );
          setReady(true);
        }
        return;
      }

      const localSavedIds = await migrateLocalSavedCourses(viewerId, () => active);
      if (!active) return;

      const { data, error } = await supabase
        .from("saved_learning_objects")
        .select("learning_objects!inner(slug)")
        .eq("user_id", viewerId);

      if (!active) return;
      if (error) {
        // A failed remote read must not make pre-login saves disappear. They
        // remain local and will be retried the next time the hook loads.
        setSavedIds(localSavedIds);
        setReady(true);
        return;
      }

      const remoteSavedIds = new Set(
        (data ?? []).map((row) => row.learning_objects.slug),
      );
      setSavedIds(new Set([...localSavedIds, ...remoteSavedIds]));
      setReady(true);
    };

    void load();
    return () => {
      active = false;
    };
  }, [viewerId]);

  const setCourseSaved = useCallback(
    async (courseSlug: string, shouldSave: boolean): Promise<SaveResult> => {
      setSavedIds((current) => {
        const next = new Set(current);
        if (shouldSave) next.add(courseSlug);
        else next.delete(courseSlug);
        return next;
      });

      if (!viewerId) {
        if (!canAccessLocalLearnerData(null)) {
          setSavedIds((current) => {
            const reverted = new Set(current);
            if (shouldSave) reverted.delete(courseSlug);
            else reverted.add(courseSlug);
            return reverted;
          });
          return { ok: false, saved: shouldSave, synced: false };
        }
        const next = readLocalSavedCourses();
        if (shouldSave) next.add(courseSlug);
        else next.delete(courseSlug);
        const ok = writeLocalSavedCourses(next);
        if (!ok) {
          setSavedIds((current) => {
            const reverted = new Set(current);
            if (shouldSave) reverted.delete(courseSlug);
            else reverted.add(courseSlug);
            return reverted;
          });
        }
        return { ok, saved: shouldSave, synced: false };
      }

      const supabase = createClient();
      if (!supabase) {
        setSavedIds((current) => {
          const reverted = new Set(current);
          if (shouldSave) reverted.delete(courseSlug);
          else reverted.add(courseSlug);
          return reverted;
        });
        return { ok: false, saved: shouldSave, synced: true };
      }

      const { data: learningObject, error: objectError } = await supabase
        .from("learning_objects")
        .select("id")
        .eq("slug", courseSlug)
        .eq("status", "published")
        .single();

      let mutationError = objectError;
      if (!mutationError && learningObject) {
        if (shouldSave) {
          const { error } = await supabase
            .from("saved_learning_objects")
            .upsert(
              {
                user_id: viewerId,
                learning_object_id: learningObject.id,
                course_edition_id: null,
              },
              {
                onConflict:
                  "user_id,learning_object_id,course_edition_id",
                ignoreDuplicates: true,
              },
            );
          mutationError = error;
        } else {
          const { error } = await supabase
            .from("saved_learning_objects")
            .delete()
            .eq("user_id", viewerId)
            .eq("learning_object_id", learningObject.id)
            .is("course_edition_id", null);
          mutationError = error;
        }
      }

      if (mutationError || !learningObject) {
        setSavedIds((current) => {
          const reverted = new Set(current);
          if (shouldSave) reverted.delete(courseSlug);
          else reverted.add(courseSlug);
          return reverted;
        });
        return { ok: false, saved: shouldSave, synced: true };
      }

      // Once the authenticated mutation succeeds, discard any stale anonymous
      // copy so it cannot reappear after a later transient read failure.
      if (canAccessLocalLearnerData(viewerId)) {
        removeMigratedLocalCourses([courseSlug], viewerId);
        releaseLocalLearnerClaimIfSettled(viewerId);
      }

      return { ok: true, saved: shouldSave, synced: true };
    },
    [viewerId],
  );

  return { savedIds, ready, setCourseSaved };
}
