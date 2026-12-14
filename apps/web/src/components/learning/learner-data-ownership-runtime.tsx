"use client";

import { WarningCircle, X } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import type { Course } from "@/data/catalog";
import { readLocalNotes } from "@/lib/learning/local-notes";
import {
  migrateLocalCourseProgress,
  migrateLocalNotes,
} from "@/lib/learning/remote-learning";
import {
  claimLocalLearnerDataSafely,
  discardLocalLearnerDeviceData,
  getLocalLearnerMigrationOutcome,
  getLocalLearnerOwnership,
  withLocalLearnerMigrationLock,
} from "@/lib/learning/local-learner-data";
import { migrateLocalSavedCourses } from "@/lib/learning/use-saved-courses";
import { CHECK_LEARNING_SESSION_EVENT } from "@/lib/auth/learning-auth-error";

async function migrateDeviceLearningToAccount(
  viewerId: string,
  courses: Course[],
  isCurrent: () => boolean,
) {
  if (!isCurrent()) return;
  await migrateLocalSavedCourses(viewerId, isCurrent);

  for (const course of courses) {
    if (!isCurrent()) return;
    await migrateLocalCourseProgress(viewerId, course, isCurrent);

    if (!course.catalogBinding) continue;
    for (const lesson of course.syllabus) {
      if (!isCurrent()) return;
      if (
        !lesson.catalogBinding ||
        !readLocalNotes(course.id, lesson.id, viewerId).length
      ) {
        continue;
      }
      await migrateLocalNotes(viewerId, course, lesson, isCurrent);
    }
  }
}

export function LearnerDataOwnershipRuntime({
  viewerId,
  courses,
}: {
  viewerId: string | null;
  courses: Course[];
}) {
  const [issue, setIssue] = useState<"corrupt" | "foreign" | null>(null);
  const [migrationAnnouncement, setMigrationAnnouncement] = useState<{
    kind: "success" | "warning";
    message: string;
  } | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const resetTriggerRef = useRef<HTMLButtonElement>(null);
  const resetCancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    const frame = window.requestAnimationFrame(async () => {
      if (viewerId) {
        const claim = await claimLocalLearnerDataSafely(viewerId, () => active);
        if (!active) return;
        if (claim === "claimed" || claim === "owned") {
          try {
            await migrateDeviceLearningToAccount(viewerId, courses, () => active);
          } catch {
            // The protected device copy remains available for a later retry.
          }
          if (!active) return;
          const outcome = await withLocalLearnerMigrationLock(async () =>
            getLocalLearnerMigrationOutcome(viewerId)
          );
          if (active) {
            setMigrationAnnouncement(
              outcome === "settled"
                ? {
                    kind: "success",
                    message:
                      "이 기기의 저장, 진행 상태와 노트에 대한 계정 동기화를 확인했습니다.",
                  }
                : outcome === "pending" || outcome === "unknown"
                  ? {
                      kind: "warning",
                      message:
                        "일부 기기 학습 기록은 아직 계정으로 옮기지 못했습니다. 기록과 작성 중인 노트는 이 기기에 유지되며 내 학습 또는 해당 강의에서 다시 시도할 수 있습니다.",
                    }
                  : null,
            );
          }
        } else if (claim === "unavailable" && active) {
          setMigrationAnnouncement({
            kind: "warning",
            message:
              "브라우저 저장소 제한으로 기기 학습 기록의 계정 동기화를 확인하지 못했습니다. 기록은 삭제하지 않았습니다.",
          });
        }
      }
      if (!active) return;
      const ownership = getLocalLearnerOwnership(viewerId);
      setIssue(
        ownership.kind === "corrupt"
          ? "corrupt"
          : ownership.kind === "owned" && !ownership.ownedByViewer
            ? "foreign"
            : null,
      );
    });
    return () => {
      active = false;
      window.cancelAnimationFrame(frame);
    };
  }, [courses, viewerId]);

  useEffect(() => {
    if (migrationAnnouncement?.kind !== "warning") return;
    const timeout = window.setTimeout(
      () => setMigrationAnnouncement(null),
      6500,
    );
    return () => window.clearTimeout(timeout);
  }, [migrationAnnouncement]);

  useEffect(() => {
    if (!confirmingReset) return;
    const frame = window.requestAnimationFrame(() => {
      resetCancelRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [confirmingReset]);

  if (!issue) {
    return migrationAnnouncement ? (
      <p
        className={migrationAnnouncement.kind === "warning" ? "toast" : "sr-only"}
        role="status"
        aria-live="polite"
      >
        {migrationAnnouncement.message}
      </p>
    ) : null;
  }

  return (
    <aside className="learner-storage-recovery" role="alert" data-ownership-issue={issue}>
      <WarningCircle weight="fill" aria-hidden="true" />
      <div>
        <strong>
          {issue === "corrupt"
            ? "이 기기의 학습 기록을 읽을 수 없습니다"
            : viewerId
              ? "이 기기의 학습 기록은 다른 계정에 연결되어 있습니다"
              : "로그아웃한 계정의 학습 기록을 보호하고 있습니다"}
        </strong>
        <p>
          {issue === "corrupt"
            ? "손상된 기기 기록은 계정 데이터와 합치지 않았습니다. 계정 데이터는 그대로 유지됩니다."
            : viewerId
              ? "현재 계정의 학습은 계속할 수 있습니다. 이전 계정의 이어보기·노트·진행률은 합치거나 삭제하지 않았으며, 해당 계정으로 다시 로그인하면 복구할 수 있습니다."
              : "이어보기·노트·진행률은 삭제하지 않았습니다. 원래 계정으로 다시 로그인하면 확인할 수 있으며, 로그인 전에는 표시하거나 다른 계정으로 옮기지 않습니다."}
        </p>
        {issue === "foreign" && !viewerId ? <button type="button" onClick={() => window.dispatchEvent(new Event(CHECK_LEARNING_SESSION_EVENT))}>원래 계정으로 로그인</button> : null}
        {confirmingReset ? (
          <div
            className="learner-storage-confirmation"
            role="group"
            aria-label="기기 기록 삭제 확인"
          >
            <span>동기화되지 않은 기기 기록도 삭제되며 되돌릴 수 없습니다.</span>
            <button
              ref={resetCancelRef}
              type="button"
              onClick={() => {
                setConfirmingReset(false);
                window.requestAnimationFrame(() => resetTriggerRef.current?.focus());
              }}
            >
              취소
            </button>
            <button
              type="button"
              onClick={() => {
                discardLocalLearnerDeviceData();
                window.location.reload();
              }}
            >
              기기 기록 삭제
            </button>
          </div>
        ) : (
          <button
            ref={resetTriggerRef}
            type="button"
            onClick={() => setConfirmingReset(true)}
          >
            기기 기록 초기화
          </button>
        )}
      </div>
      <button
        type="button"
        className="learner-storage-dismiss"
        onClick={() => setIssue(null)}
        aria-label="기기 기록 안내 닫기"
      >
        <X />
      </button>
      {migrationAnnouncement ? (
        <p className="sr-only" role="status" aria-live="polite">
          {migrationAnnouncement.message}
        </p>
      ) : null}
    </aside>
  );
}
