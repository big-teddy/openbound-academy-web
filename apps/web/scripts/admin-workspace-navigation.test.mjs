import assert from "node:assert/strict";
import test from "node:test";
import { adminWorkspaceHref, readAdminWorkspaceLocation } from "../src/data/admin-workspace-navigation.ts";

const ids=["mit-8-01sc","stanford-cs229"];
const draftId="20000000-0000-4000-8000-000000000001";
test("workspace URL restores only a known view, course and well-formed draft identifier",()=>{
  assert.deepEqual(readAdminWorkspaceLocation(`view=review&course=stanford-cs229&draft=${draftId}`,ids),{view:"review",courseId:ids[1],draftId});
  assert.deepEqual(readAdminWorkspaceLocation("view=unsafe&course=unknown&draft=not-a-uuid",ids),{view:"dashboard",courseId:ids[0],draftId:""});
  assert.equal(readAdminWorkspaceLocation("",[]).courseId,"");
});
test("workspace links never serialize editor input or access flags, and live/preview routes remain separate",()=>{
  const location={view:"review",courseId:ids[0],draftId,koreanTitle:"private edit",reason:"private note",email:"private@example.test",role:"lead_curator"};
  assert.equal(adminWorkspaceHref("preview",location),`/admin/preview/content/courses?view=review&course=mit-8-01sc&draft=${draftId}`);
  assert.equal(adminWorkspaceHref("live",{...location,view:"catalog"}),"/admin/content/courses?view=catalog&course=mit-8-01sc");
  assert.equal(adminWorkspaceHref("live",{...location,view:"dashboard",courseId:"javascript:alert(1)"}),"/admin/content/courses");
});
