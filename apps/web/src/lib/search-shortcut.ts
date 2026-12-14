type SearchShortcutEvent = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing" | "repeat" | "defaultPrevented">;

export function isGlobalSearchShortcut(event: SearchShortcutEvent) {
  if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey) return false;
  if (event.key === "/") return !event.metaKey && !event.ctrlKey;
  return !event.shiftKey && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
}
