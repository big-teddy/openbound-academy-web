"use client";

import { useEffect } from "react";
import { readCourseReturnPosition } from "@/lib/course-return-position";
import { readLearningCardReturn } from "@/lib/course-control-return";

export function useCourseReturnFocus(
  onRestored?: () => void, ready = true, contentKey?: string, onMissingResult?: () => void,
) {
  useEffect(() => {
    if (!ready) return;
    let frame = 0;
    let settleFrame = 0;

    const restoreCourseFocus = () => {
      const anchor = window.location.hash.slice(1);
      if (!anchor.startsWith("course-")) return;

      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(settleFrame);
      frame = window.requestAnimationFrame(() => {
        settleFrame = window.requestAnimationFrame(() => {
          // A newer navigation may have changed the anchor without a popstate.
          if (window.location.hash.slice(1) !== anchor) return;
          const anchorTarget = document.getElementById(anchor);
          if (!anchorTarget) {
            // Only comparison results opt in. A missing hash in another
            // surface (or a user already typing) must never pull focus away.
            if (onMissingResult && anchor.startsWith("course-results-") &&
                (document.activeElement === document.body || document.activeElement?.id === "main-content")) {
              onMissingResult();
            }
            return;
          }
          const scrollTarget =
            anchorTarget.closest<HTMLElement>("[data-course-return-container]") ??
            anchorTarget;
          const card = anchor.startsWith("course-learning-") ? readLearningCardReturn() : null;
          const invoker = card ? scrollTarget.querySelector<HTMLElement>(`[data-course-return-action="${card.action}"]`) : null;
          const focusTarget = invoker?.getClientRects().length ? invoker :
            scrollTarget.querySelector<HTMLElement>("[data-course-return-focus]") ?? scrollTarget;
          const active = document.activeElement;
          if (card && active && active !== document.body && active !== anchorTarget && active !== scrollTarget &&
            active !== focusTarget && active !== scrollTarget.closest("main")) return;
          const previousTop = readCourseReturnPosition();
          // Also reveal off-screen items inside horizontal course rails.
          scrollTarget.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
          if (previousTop !== null) {
            window.scrollTo({ top: previousTop, behavior: "instant" });
          }
          // Saved scroll positions can become stale after a card reflows or a
          // course changes state. Preserve the viewport unless its actionable
          // focus target is now obscured by the floating navigation or an edge.
          const bounds = focusTarget.getBoundingClientRect();
          let topInset = Number.parseFloat(window.getComputedStyle(scrollTarget).scrollMarginTop) || 0;
          const toolbar = scrollTarget.matches(".catalog-result-card")
            ? scrollTarget.closest("main")?.querySelector<HTMLElement>(".catalog-toolbar")
            : null;
          let toolbarCoversTop = false;
          if (toolbar && window.getComputedStyle(toolbar).position === "sticky") {
            // The toolbar can grow when filters wrap. Use its actual height,
            // including on returns without a usable saved viewport.
            const toolbarEdge = toolbar.getBoundingClientRect().bottom;
            if (toolbarEdge > 0 && toolbarEdge < window.innerHeight) {
              const breathingRoom = Math.min(8, (window.innerHeight - toolbarEdge) / 2);
              topInset = Math.max(topInset, toolbarEdge + breathingRoom);
              toolbarCoversTop = true;
            }
          }
          if (bounds.top < topInset) {
            window.scrollBy({ top: bounds.top - topInset, behavior: "instant" });
          } else if (bounds.bottom > window.innerHeight - 24) {
            const revealBottom = bounds.bottom - window.innerHeight + 24;
            // A tall link may not fit between the fixed toolbar and the
            // bottom edge. Keep the start of the focused card visible.
            const shift = toolbarCoversTop ? Math.min(revealBottom, bounds.top - topInset) : revealBottom;
            if (shift > 0) window.scrollBy({ top: shift, behavior: "instant" });
          }
          focusTarget.focus({ preventScroll: true });
          onRestored?.();
        });
      });
    };

    restoreCourseFocus();
    window.addEventListener("popstate", restoreCourseFocus);
    window.addEventListener("pageshow", restoreCourseFocus);

    return () => {
      window.removeEventListener("popstate", restoreCourseFocus);
      window.removeEventListener("pageshow", restoreCourseFocus);
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(settleFrame);
    };
    // Back/Forward can update an existing results component after popstate.
    // Retry only when that rendered result scope actually changes.
  }, [onRestored, ready, contentKey, onMissingResult]);
}
