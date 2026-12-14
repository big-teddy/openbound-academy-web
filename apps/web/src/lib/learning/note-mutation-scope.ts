export type NoteMutationResult =
  | { kind: "saved" }
  | { kind: "conflict"; latestAvailable: boolean }
  | { kind: "failed" }
  | { kind: "stale" }
  | { kind: "ignored" };

export type NoteEditDraft = {
  noteId: string;
  body: string;
  conflict?: boolean;
  baseBody?: string;
  baseVersion?: number;
  restored?: boolean;
};
export type ScopedNoteEditDrafts = Record<string, NoteEditDraft>;
export type NoteScopeSnapshot = { scope: string; generation: number; revision: number };
export type NoteMutationToken = { scope: string; generation: number };

export function updateScopedNoteEditDraft(
  drafts: ScopedNoteEditDrafts,
  scope: string,
  draft: NoteEditDraft | null,
): ScopedNoteEditDrafts {
  const next = { ...drafts };
  if (draft) next[scope] = draft;
  else delete next[scope];
  return next;
}

/** A -> B -> A is a new generation, not permission to apply A's old response. */
export function createNoteMutationScope() {
  let generation = 0;
  let activeScope: string | null = null;
  let pending: NoteMutationToken | null = null;
  let revision = 0;
  return {
    activate(scope: string) {
      generation += 1;
      activeScope = scope;
      pending = null;
      return generation;
    },
    deactivate(expectedGeneration: number) {
      if (generation !== expectedGeneration) return;
      generation += 1;
      activeScope = null;
      pending = null;
    },
    invalidate() {
      generation += 1;
      activeScope = null;
      pending = null;
    },
    snapshot(scope: string): NoteScopeSnapshot | null {
      // A refresh must not replace a pending mutation's draft/saving surface.
      return scope === activeScope && !pending ? { scope, generation, revision } : null;
    },
    isSnapshotCurrent(snapshot: NoteScopeSnapshot) {
      return snapshot.scope === activeScope && snapshot.generation === generation &&
        snapshot.revision === revision && !pending;
    },
    begin(scope: string): NoteMutationToken | null {
      if (scope !== activeScope || pending) return null;
      // Queries that began before this write cannot apply their older lists.
      revision += 1;
      pending = { scope, generation };
      return pending;
    },
    isCurrent(token: NoteMutationToken) {
      return token === pending && token.scope === activeScope &&
        token.generation === generation;
    },
    finish(token: NoteMutationToken) {
      if (pending === token) pending = null;
    },
  };
}
