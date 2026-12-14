"use client";

import { useLayoutEffect, useRef } from "react";
import { prefersReducedMotion } from "@/lib/motion-preferences";

/**
 * Adapts Motion Primitives' Animated Background selection-continuity pattern.
 * Native links and ARIA tabs own selection/focus; this layer never owns state.
 * Source revision and MIT notice: THIRD_PARTY_NOTICES.md.
 */
export function NavigationSelectionIndicator({ activeKey, variant = "background", selection = "page" }: {
  activeKey: string;
  variant?: "background" | "underline";
  selection?: "page" | "location" | "tab";
}) {
  const markerRef = useRef<HTMLSpanElement>(null);
  const updateRef = useRef<(animate: boolean) => void>(() => {});
  const previousKey = useRef(activeKey);

  useLayoutEffect(() => {
    const marker = markerRef.current;
    const nav = marker?.parentElement;
    if (!marker || !nav || typeof ResizeObserver === "undefined") return;
    let animation: Animation | null = null;
    let frame = 0;
    let ready = false;

    const update = (animate: boolean) => {
      const active = nav.querySelector<HTMLElement>(selection === "tab"
        ? '[role="tab"][aria-selected="true"]'
        : `a[aria-current="${selection}"]`);
      if (!active) {
        animation?.cancel();
        marker.style.visibility = "hidden";
        delete nav.dataset.selectionReady;
        ready = false;
        return;
      }
      // Read the in-flight visual rectangle before cancelling. Rapid repeated
      // navigation continues from what is visible, not the previous endpoint.
      const bounds = nav.getBoundingClientRect();
      const target = active.getBoundingClientRect();
      const left = target.left - bounds.left + nav.scrollLeft - nav.clientLeft;
      const top = target.top - bounds.top + nav.scrollTop - nav.clientTop +
        (variant === "underline" ? target.height - 2 : 0);
      const height = variant === "underline" ? 2 : target.height;
      if (ready && Math.abs(parseFloat(marker.style.left) - left) < 0.5 &&
        Math.abs(parseFloat(marker.style.top) - top) < 0.5 &&
        Math.abs(parseFloat(marker.style.width) - target.width) < 0.5 &&
        Math.abs(parseFloat(marker.style.height) - height) < 0.5) return;
      const previous = ready ? marker.getBoundingClientRect() : null;
      animation?.cancel();
      Object.assign(marker.style, {
        left: `${left}px`, top: `${top}px`, width: `${target.width}px`,
        height: `${height}px`, visibility: "visible",
      });
      nav.dataset.selectionReady = "true";
      ready = true;

      if (!animate || !previous || prefersReducedMotion() ||
        typeof marker.animate !== "function" || target.width <= 0) return;
      const next = marker.getBoundingClientRect();
      const x = previous.left - next.left;
      const y = previous.top - next.top;
      const scale = previous.width / target.width;
      if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5 && Math.abs(scale - 1) < 0.005) return;
      animation = marker.animate([
        { transform: `translate(${x}px, ${y}px) scaleX(${scale})` },
        { transform: "translate(0, 0) scaleX(1)" },
      ], { duration: 220, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
    };

    const schedule = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => update(false));
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(nav);
    nav.querySelectorAll(selection === "tab" ? '[role="tab"]' : "a")
      .forEach((control) => observer.observe(control));
    updateRef.current = update;
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      animation?.cancel();
      delete nav.dataset.selectionReady;
      updateRef.current = () => {};
    };
  }, [selection, variant]);

  // Counts/facets can reposition an active link without changing its width.
  // Measure each committed render; unchanged geometry leaves motion running.
  useLayoutEffect(() => {
    updateRef.current(previousKey.current !== activeKey);
    previousKey.current = activeKey;
  });

  return <span ref={markerRef} className={`navigation-selection-indicator is-${variant}`} aria-hidden="true" />;
}
