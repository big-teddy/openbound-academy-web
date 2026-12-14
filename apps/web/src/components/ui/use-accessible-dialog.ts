"use client";

import { type RefObject, useEffect, useRef } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "details > summary:first-of-type",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

function getFocusableElements(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(":disabled") &&
      !element.closest("[hidden], [inert], [aria-hidden='true']") &&
      element.getClientRects().length > 0,
  );
}

export function hasOpenModalDialog() {
  return typeof document !== "undefined" &&
    Boolean(document.querySelector('[data-openbound-dialog="true"]'));
}

export function useAccessibleDialog({
  open,
  onClose,
  initialFocusRef,
  restoreFocus,
  shouldRestoreFocus,
}: {
  open: boolean;
  onClose: () => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
  restoreFocus?: () => void;
  shouldRestoreFocus?: () => boolean;
}) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const restoreFocusRef = useRef(restoreFocus);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    restoreFocusRef.current = restoreFocus;
  }, [restoreFocus]);

  useEffect(() => {
    if (!open) return;

    const dialog = dialogRef.current;
    if (!dialog) return;

    previousFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const backgroundElements: HTMLElement[] = [];
    let branch: HTMLElement | null = backdropRef.current ?? dialog;
    while (branch) {
      const parent: HTMLElement | null = branch.parentElement;
      if (!parent) break;
      for (const sibling of parent.children) {
        if (
          sibling instanceof HTMLElement &&
          sibling !== branch &&
          !backgroundElements.includes(sibling)
        ) {
          backgroundElements.push(sibling);
        }
      }
      if (parent === document.body) break;
      branch = parent;
    }
    const backgroundState = backgroundElements.map((element) => ({
      element,
      inert: element.inert,
      ariaHidden: element.getAttribute("aria-hidden"),
    }));

    backgroundElements.forEach((element) => {
      element.inert = true;
      element.setAttribute("aria-hidden", "true");
    });

    const focusFrame = window.requestAnimationFrame(() => {
      const initialFocus = initialFocusRef?.current ?? getFocusableElements(dialog)[0] ?? dialog;
      initialFocus.focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (event.isComposing || event.keyCode === 229) return;
        // A nested control can cancel its own state without closing the modal.
        if (event.target instanceof HTMLElement &&
            event.target.closest("[data-dialog-escape-local]")) return;
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (event.key !== "Tab") return;
      const focusable = getFocusableElements(dialog);
      if (!focusable.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const activeElement = document.activeElement;
      // Initial focus may be a static heading outside the tabbable range.
      // Keep middle headings native; only wrap at the actual DOM boundaries.
      const beforeFirst = activeElement !== null && Boolean(
        first.compareDocumentPosition(activeElement) & Node.DOCUMENT_POSITION_PRECEDING,
      );
      const afterLast = activeElement !== null && Boolean(
        last.compareDocumentPosition(activeElement) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
      if (event.shiftKey && (activeElement === first || beforeFirst || !dialog.contains(activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (activeElement === last || afterLast || !dialog.contains(activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleKeyDown, true);
      document.body.style.overflow = previousOverflow;
      backgroundState.forEach(({ element, inert, ariaHidden }) => {
        element.inert = inert;
        if (ariaHidden === null) element.removeAttribute("aria-hidden");
        else element.setAttribute("aria-hidden", ariaHidden);
      });

      if (shouldRestoreFocus?.() === false) return;
      const previousFocus = previousFocusRef.current;
      window.requestAnimationFrame(() => {
        if (restoreFocusRef.current) restoreFocusRef.current();
        else if (previousFocus?.isConnected) previousFocus.focus();
      });
    };
  }, [initialFocusRef, open, shouldRestoreFocus]);

  return { backdropRef, dialogRef };
}
