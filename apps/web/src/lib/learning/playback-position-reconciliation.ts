type PositionMap = Readonly<Record<string, number>>;

/** A remote snapshot may predate an actual seek, pending write, or newer ACK.
 * Preserve those local facts without declaring an unconfirmed value saved.
 * An absent remote row becomes zero only when that lesson is safe to accept. */
export function reconcilePlaybackPositions({
  loaded,
  current,
  confirmed,
  beforeRead,
  inFlight,
}: {
  loaded: PositionMap;
  current: PositionMap;
  confirmed: PositionMap;
  beforeRead: PositionMap;
  inFlight: ReadonlySet<string>;
}): { positions: Record<string, number>; confirmed: Record<string, number> } {
  const remote = new Map(Object.entries(loaded));
  const positions = new Map(Object.entries(current));
  const saved = new Map(Object.entries(confirmed));
  const baseline = new Map(Object.entries(beforeRead));

  for (const lessonId of new Set([...remote.keys(), ...positions.keys()])) {
    const localPosition = positions.get(lessonId);
    const savedPosition = saved.get(lessonId);
    if (
      inFlight.has(lessonId) ||
      (localPosition !== undefined && localPosition !== savedPosition) ||
      savedPosition !== baseline.get(lessonId)
    ) {
      continue;
    }
    const accepted = remote.get(lessonId) ?? 0;
    positions.set(lessonId, accepted);
    saved.set(lessonId, accepted);
  }

  return { positions: Object.fromEntries(positions), confirmed: Object.fromEntries(saved) };
}
