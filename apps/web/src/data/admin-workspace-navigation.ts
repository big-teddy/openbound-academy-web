export const ADMIN_WORKSPACE_VIEWS = ["dashboard", "catalog", "review", "history"] as const;
export type AdminWorkspaceView = (typeof ADMIN_WORKSPACE_VIEWS)[number];
export type AdminWorkspaceLocation = { view: AdminWorkspaceView; courseId: string; draftId: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Navigation only: no field buffers, review notes, identities or access flags. */
export function readAdminWorkspaceLocation(search: string, courseIds: readonly string[]): AdminWorkspaceLocation {
  const params = new URLSearchParams(search);
  const view = params.get("view");
  const course = params.get("course");
  const draft = params.get("draft");
  return {
    view: ADMIN_WORKSPACE_VIEWS.includes(view as AdminWorkspaceView) ? view as AdminWorkspaceView : "dashboard",
    courseId: course && courseIds.includes(course) ? course : courseIds[0] ?? "",
    draftId: draft && UUID.test(draft) ? draft : "",
  };
}

export function adminWorkspaceHref(mode: "live" | "preview", location: AdminWorkspaceLocation) {
  const root = mode === "preview" ? "/admin/preview/content/courses" : "/admin/content/courses";
  const params = new URLSearchParams();
  if (ADMIN_WORKSPACE_VIEWS.includes(location.view) && location.view !== "dashboard") params.set("view", location.view);
  if (/^[a-z0-9][a-z0-9-]{0,159}$/.test(location.courseId)) params.set("course", location.courseId);
  if (location.view === "review" && UUID.test(location.draftId)) params.set("draft", location.draftId);
  return params.size ? `${root}?${params}` : root;
}
