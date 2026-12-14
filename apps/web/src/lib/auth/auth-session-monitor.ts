/** Only identity changes invalidate the rendered account surface. */
export function createAuthSessionMonitor(
  initialViewerId: string | null,
  onIdentityChange: (viewerId: string | null) => void,
) {
  let observedViewerId = initialViewerId;
  let active = true;
  return {
    observe(viewerId: string | null) {
      if (!active || viewerId === observedViewerId) return;
      observedViewerId = viewerId;
      onIdentityChange(viewerId);
    },
    dispose() {
      active = false;
    },
  };
}
