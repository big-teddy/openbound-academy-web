"use client";

import { useEffect } from "react";
import { hasOpenModalDialog } from "@/components/ui/use-accessible-dialog";
import { isGlobalSearchShortcut } from "@/lib/search-shortcut";

export function useGlobalSearchShortcut(setOpen: (open: boolean) => void) {
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (!isGlobalSearchShortcut(event)) return;
      const target = event.target;
      if (target instanceof Element && target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox'], [role='combobox']")) return;
      if (hasOpenModalDialog()) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [setOpen]);
}
