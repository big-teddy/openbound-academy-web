/** Reveal the current lesson inside its own panel, without moving the page. */
export function getLearningOutlineScrollTop({
  scrollTop, scrollHeight, viewportHeight, viewportTop, itemTop, itemBottom,
}: {
  scrollTop: number;
  scrollHeight: number;
  viewportHeight: number;
  viewportTop: number;
  itemTop: number;
  itemBottom: number;
}) {
  const inset = 12;
  const visibleTop = viewportTop + inset;
  const visibleBottom = viewportTop + viewportHeight - inset;
  let next = scrollTop;
  if (itemTop < visibleTop || itemBottom - itemTop > viewportHeight - inset * 2) {
    next += itemTop - visibleTop;
  } else if (itemBottom > visibleBottom) {
    next += itemBottom - visibleBottom;
  }
  return Math.max(0, Math.min(next, scrollHeight - viewportHeight));
}
