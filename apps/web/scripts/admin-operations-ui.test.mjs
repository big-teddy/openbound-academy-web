import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import * as navigation from "../src/data/catalog-navigation.ts";
import * as operations from "../src/data/admin-operations.ts";
import * as impact from "../src/data/admin-course-impact.ts";
import * as workspaceNavigation from "../src/data/admin-workspace-navigation.ts";

const catalog = getLocalHomeCatalog();
const course = catalog.courses[0];
const user = { id:"verified-operator",email:null,displayName:"운영 담당자" };
const actor = { id:"local-preview-operator",role:"lead_curator" };
const jsx = (type,props,key) => ({ type,props:props ?? {},key });
const Link = (props) => jsx("a",props);
function items(tree,predicate) {
  if (Array.isArray(tree)) return tree.flatMap((child) => items(child,predicate));
  if (!tree || typeof tree !== "object") return [];
  return [...(predicate(tree) ? [tree] : []),...items(tree.props?.children,predicate)];
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join("");
  if (tree === null || tree === undefined || typeof tree === "boolean") return "";
  return typeof tree === "object" ? text(tree.props?.children) : String(tree);
}
function expanded(tree) {
  if (Array.isArray(tree)) return tree.map(expanded);
  if (!tree || typeof tree !== "object") return tree;
  if (typeof tree.type === "function") return expanded(tree.type(tree.props));
  return { ...tree,props:{ ...tree.props,children:expanded(tree.props.children) } };
}
const same = (left,right) => left && right && left.length === right.length && left.every((value,index) => Object.is(value,right[index]));
function runtime({ mode="preview",snapshot,status=200,postStatus=200,search="",failure="" } = {}) {
  const slots=[]; let cursor=0; let dirty=true; let rawTree; let pending=[]; let sequence=0;
  const history=[search]; let historyIndex=0;
  let stored=snapshot ?? operations.createAdminOperationsSnapshot(mode === "preview" ? actor : { id:user.id,role:"lead_curator" });
  let currentPostStatus=postStatus, postCode="unavailable";
  let publishedCourses=catalog.courses.map((course,i)=>({...course,reviewSourceVersion:(i%2?"b":"a").repeat(64),catalogBinding:{...course.catalogBinding,learningObjectId:i+1}}));
  const fetches=[]; const previewWrites=[]; const listeners=new Map();
  const hooks={
    useState(initial) {
      const index=cursor++; if (!slots[index]) slots[index]={ value:typeof initial === "function" ? initial() : initial };
      return [slots[index].value,(next) => { slots[index].value=typeof next === "function" ? next(slots[index].value) : next; dirty=true; }];
    },
    useRef(initial) { const index=cursor++; if (!slots[index]) slots[index]={ current:initial }; return slots[index]; },
    useCallback(callback,deps) { const index=cursor++; if (!slots[index] || !same(slots[index].deps,deps)) slots[index]={ deps,callback }; return slots[index].callback; },
    useEffect(effect,deps) {
      const index=cursor++; if (slots[index] && same(slots[index].deps,deps)) return;
      const previous=slots[index]; slots[index]={ deps,cleanup:previous?.cleanup };
      pending.push(() => { slots[index].cleanup?.(); slots[index].cleanup=effect(); });
    },
  };
  const cache=new Map();
  const preview={
    ADMIN_PREVIEW_ACTOR:actor,ADMIN_PREVIEW_OPERATIONS_KEY:"openbound:admin-operations-preview:v1",
    readPreviewOperations:() => ({ status:"ready",snapshot:stored,message:null }),
    savePreviewOperationsCommand:async (source,command) => { previewWrites.push(command); stored=operations.executeAdminMetadataCommand(source,stored,command,"2026-10-27T12:00:00.000Z"); return stored; },
  };
  const focusLog=[];
  const environment={
    AbortController,queueMicrotask,URLSearchParams,
    AbortSignal: {
      any: signals => AbortSignal.any(signals),
      timeout: ms => {
        assert.ok(ms >= 1000 && ms <= 30000);
        const timedOut = (failure==="timeout" && fetches.length===4) || (failure==="read-timeout" && !fetches.length);
        return timedOut ? AbortSignal.abort() : new AbortController().signal;
      },
    },
    crypto:{ randomUUID:() => `20000000-0000-4000-8000-${String(++sequence).padStart(12,"0")}` },
    window:{ history:{ pushState(_state,_unused,href) { history.splice(++historyIndex); history.push(new URL(href,"https://example.test").search); dirty=true; } },addEventListener:(name,handler) => listeners.set(name,handler),removeEventListener:(name,handler) => { if (listeners.get(name) === handler) listeners.delete(name); } },
    document:{ visibilityState:"visible",addEventListener:(name,cb)=>listeners.set(name,cb),removeEventListener:(name,cb)=>{ if(listeners.get(name)===cb)listeners.delete(name); },body:null,activeElement:null,getElementById:id=>({ focus:()=>focusLog.push(id) }) },
    fetch:async (url,options={}) => {
      fetches.push({ url,options }); const isPost=options.method === "POST"; const responseStatus=isPost ? currentPostStatus : status;
      options.signal.throwIfAborted();
      if(!isPost && failure==="read-redirect" && fetches.length>1) return {ok:true,status:200,redirected:true,json:async()=>({})};
      if (responseStatus !== 200) return { ok:false,status:responseStatus,json:async()=>({ code:postCode,message:"서버가 요청을 거부했습니다." }) };
      const command=isPost ? JSON.parse(options.body) : null;
      const reject=(status,code)=>({ok:false,status,json:async()=>({code,message:"PRIVATE failure"})});
      if (!isPost && failure==="old-db") return reject(503,"approval_guard_unavailable");
      if (!isPost && failure==="expired-on-reload" && fetches.length>1) return reject(403,"forbidden");
      if (command?.action==="approve" && failure==="approve-offline") throw new Error("PRIVATE failure");
      if (command?.action==="publish") {
        if (failure==="offline") throw new Error("PRIVATE failure");
        if (failure==="conflict") return reject(409,"version_conflict");
        if (failure==="manual-redirect") return {ok:false,type:"opaqueredirect",status:0,json:()=>new Promise(()=>{})};
        if (failure==="denied-no-body") return {ok:false,status:403,json:()=>new Promise(()=>{})};
        if (failure==="redirected") return {ok:true,status:200,redirected:true,json:async()=>({snapshot:stored})};
        if (failure==="forbidden") return reject(403,"forbidden");
        if (failure==="signed-out") return reject(401,"authentication_required");
        if (failure==="auth_unknown") return reject(503,"authentication_unavailable");
        if (failure==="different") return {ok:true,status:200,json:async()=>({snapshot:{...stored,actor:{...stored.actor,id:"another-operator"}}})};
        if (failure==="malformed") return {ok:true,status:200,json:async()=>({})};
        if (failure==="stale") return {ok:true,status:200,json:async()=>({snapshot:stored})};
        if (failure==="down" || failure==="expired-on-reload" || failure==="read-redirect") return reject(503,"storage_unavailable");
      }
      if (isPost) {
        stored=operations.executeAdminMetadataCommand(catalog,stored,command,"2026-10-27T12:00:00.000Z");
        const changed=stored.drafts.find(draft=>draft.courseId===command.courseId);
        if (command.action==="approve") changed.approvalSourceVersion=options.headers["X-Openbound-Source-Version"];
        else if (changed) delete changed.approvalSourceVersion;
      }
      if (command?.action==="save" && failure==="save-stored-"+command.expectedVersion) throw new Error("PRIVATE response lost");
      if (command?.action==="approve" && failure==="approve-stored") throw new Error("PRIVATE failure");
      if (command?.action==="publish" && failure==="stored") throw new Error("PRIVATE failure");
      return { ok:true,status:200,json:async()=>({ snapshot:stored, ...(!isPost ? {publishedCourses} : {}) }) };
    },
  };
  function load(name) {
    if (cache.has(name)) return cache.get(name);
    const loaded={ exports:{} };
    const source=readFileSync(new URL(`../src/components/admin/${name}.tsx`,import.meta.url),"utf8");
    vm.runInNewContext(ts.transpileModule(source,{ compilerOptions:{ target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX } }).outputText,{
      ...environment,module:loaded,exports:loaded.exports,
      require:(dependency) => {
        if (dependency === "react/jsx-runtime") return { jsx,jsxs:jsx };
        if (dependency === "react") return hooks;
        if (dependency === "next/link") return { __esModule:true,default:Link };
        if (dependency === "next/navigation") return { useSearchParams:()=>new URLSearchParams(history[historyIndex]) };
        if (dependency === "@/data/admin-workspace-navigation") return workspaceNavigation;
        if (dependency === "./admin-frame") return { AdminFrame: ({ children, hasUnsavedChanges, navigationBusy }) => jsx("div", { children, "data-unsaved": hasUnsavedChanges, "data-navigation-busy": navigationBusy }) };
        if (dependency === "@/data/admin-operations") return operations;
        if (dependency === "@/data/admin-course-impact") return impact;
        if (dependency === "./course-impact.module.css") return { default: {} };
        if (dependency === "@/data/catalog-navigation") return navigation;
        if (dependency === "@/lib/admin/preview-operations-store") return preview;
        if (dependency.startsWith("./operations-")) return load(dependency.slice(2));
        throw new Error(`Unexpected admin dependency: ${dependency}`);
      },
    });
    cache.set(name,loaded.exports); return loaded.exports;
  }
  const dashboardModule=load("admin-operations-dashboard");
  const root=dashboardModule.AdminOperationsDashboard({ catalog,user,mode });
  async function flush() {
    for (let attempt=0;attempt<12;attempt++) {
      if (dirty) { dirty=false; cursor=0; rawTree=root.type(root.props); }
      const effects=pending; pending=[]; for (const effect of effects) effect();
      await new Promise((resolve) => setImmediate(resolve));
      if (!dirty && !pending.length) break;
    }
    return expanded(rawTree);
  }
  const tree=() => expanded(rawTree);
  const named=(type,label) => items(tree(),(item) => item.type === type && text(item) === label)[0];
  return { flush,tree,named,items:predicate=>items(tree(),predicate),snapshot:()=>stored,fetches,previewWrites,listeners,
    search:()=>history[historyIndex],
    focusLog, moveFocus:target=>{ environment.document.activeElement=target; },
    async visibility(state) {
      environment.document.visibilityState=state;
      listeners.get("visibilitychange")?.();
      await flush();
    },
    async back() { historyIndex=Math.max(0,historyIndex-1); listeners.get("popstate")?.(); dirty=true; await flush(); },
    async forward() { historyIndex=Math.min(history.length-1,historyIndex+1); listeners.get("popstate")?.(); dirty=true; await flush(); },
    setPostStatus:(value,code="unavailable")=>{ currentPostStatus=value; postCode=code; },
    setPublishedCourses:value=>{publishedCourses=value;},wrapper:dashboardModule.AdminOperationsDashboard,component:load,
    async click(type,label) { const target=named(type,label); assert.ok(target,`${type} '${label}' exists`); assert.notEqual(target.props.disabled,true,`${label} is enabled`); target.props.onClick({ detail: 1 }); await flush(); },
    async change(id,value) { const field=items(tree(),(item) => item.props.id === id)[0]; assert.ok(field,`${id} exists`); field.props.onChange({ target:{ value } }); await flush(); },
  };
}
function fieldsetFor(ui,legend) { return ui.items((item) => item.type === "fieldset" && text(item).includes(legend))[0]; }
test("the impact handoff expands the read-only review, leaving both catalog and drafts untouched", async () => {
  const ui = runtime({ search: "?check=coverage" });
  await ui.flush();
  const review = ui.items(item => item.type === "details" && text(item).includes("수강 영향 점검"))[0];
  assert.equal(review.props.open, true);
  assert.match(text(review), /로컬 예시/);
  assert.match(text(review), /실제 재생이나 게시 승인을 뜻하지 않습니다/);
  const rows = items(review, item => item.type === "details" && item !== review);
  assert.match(text(rows[0]), /소개 영상만/);
  const yale = rows.find(item => text(item).includes("PSYC 110"));
  assert.match(text(yale), /일부 연결 · 6\/20회차/);
  const links = items(yale, item => item.type === "a");
  assert.deepEqual(links.map(item => item.props.href), [
    catalog.courses.find(item => item.id === "yale-psyc-110").sourceUrl,
    "/courses/yale-psyc-110",
  ]);
  assert.ok(links.every(item => item.props.target === "_blank" && item.props.rel === "noreferrer"));
  assert.equal(items(review, item => item.type === "button" || item.type === "form").length, 0);
  assert.equal(ui.previewWrites.length, 0);
  assert.equal(ui.fetches.length, 0);
});
test("review never substitutes fixture or stale rows for a missing or unauthorized live publication", async () => {
  for (const [status, published] of [[403, catalog.courses], [200, null], [200, []]]) {
    const ui = runtime({ mode: "live", search: "?check=coverage", status });
    ui.setPublishedCourses(published);
    await ui.flush();
    assert.doesNotMatch(text(ui.tree()), /수강 영향 점검|심리학 입문/);
    assert.equal(ui.fetches.length, 1);
    assert.equal(ui.fetches[0].options.method, undefined);
  }
});
test("healthy operations snapshot does not unlock an unknown or confirmed empty publication; retry recovers without submitting", async () => {
  for (const [value, label] of [[null,"게시 목록을 확인할 수 없습니다"],[[], "게시된 과정이 없습니다"],[[{id:"only-a-slug"}], "게시 목록을 확인할 수 없습니다"],[[{...course,catalogBinding:{learningObjectId:1}}], "게시 목록을 확인할 수 없습니다"],[[{...course,reviewSourceVersion:"a",catalogBinding:{learningObjectId:1}}], "게시 목록을 확인할 수 없습니다"]]) {
    const ui=runtime({mode:"live",search:"?view=catalog"});
    ui.setPublishedCourses(value); await ui.flush();
    assert.ok(text(ui.tree()).includes("읽기 전용 · "+label));
    assert.equal(ui.named("button","초안 저장"),undefined);
    await ui.click("button","변경 이력"); assert.match(text(ui.tree()),/변경 작업 기록/);
    ui.setPublishedCourses([{...course,reviewSourceVersion:"a".repeat(64),catalogBinding:{learningObjectId:1}}]);
    await ui.click("button","게시 목록 다시 확인"); await ui.click("button","강의 편집");
    assert.equal(fieldsetFor(ui,"표시명과 분류 수정").props.disabled,false);
    assert.equal(ui.fetches.some(r=>r.options.method==="POST"), false);
  }
});
test("losing publication before a command locks editing but retains the input and does not replay the command on recovery", async () => {
  const ui=runtime({mode:"live"}); ui.setPostStatus(503,"publication_unavailable"); await savedDraft(ui);
  assert.equal(fieldsetFor(ui,"표시명과 분류 수정").props.disabled,true);
  assert.equal(ui.named("button","입력 되돌리기").props.disabled,true);
  assert.equal(valueFor(ui,"admin-ops-korean-title"),"실제 운영용 한국어 제목");
  ui.items(i=>i.type==="form")[0].props.onSubmit({preventDefault(){}}); await ui.flush();
  await ui.click("button","게시 목록 다시 확인");
  assert.equal(fieldsetFor(ui,"표시명과 분류 수정").props.disabled,false);
  assert.equal(valueFor(ui,"admin-ops-korean-title"),"실제 운영용 한국어 제목");
  assert.equal(ui.fetches.filter(r=>r.options.method==="POST").length,1);
  assert.equal(ui.snapshot().drafts.length,0);
});
const valueFor=(ui,id)=>ui.items((item)=>item.props.id===id)[0]?.props.value;

test("course and tab location survives history navigation and fresh URL entry without leaking edits", async()=>{
  const ui=runtime({search:`?view=catalog&course=${catalog.courses[1].id}`}); await ui.flush();
  const initialTitle=valueFor(ui,"admin-ops-korean-title"); assert.ok(initialTitle);
  await ui.change("admin-ops-korean-title","저장하지 않은 로컬 입력");
  await ui.click("button","변경 이력");
  assert.match(ui.search(),/view=history/); assert.ok(ui.search().includes(catalog.courses[1].id));
  assert.ok(!ui.search().includes("로컬"));
  await ui.back(); assert.equal(valueFor(ui,"admin-ops-korean-title"),"저장하지 않은 로컬 입력");
  await ui.forward(); assert.ok(ui.items(item=>item.props.id==="admin-ops-panel-history").length);
  await ui.back();
  const reloaded=runtime({search:ui.search()}); await reloaded.flush();
  assert.equal(valueFor(reloaded,"admin-ops-korean-title"),initialTitle);
  assert.equal(ui.previewWrites.length,0); assert.equal(ui.fetches.length,0);
});

test("input reset requires confirmation and preserves saved drafts, audit history and other course buffers",async()=>{
  const ui=runtime(); await savedDraft(ui);
  const stored=JSON.stringify(ui.snapshot()); const writes=ui.previewWrites.length;
  await ui.change("admin-ops-korean-title","버릴 임시 입력");
  await ui.click("button","입력 되돌리기");
  assert.match(text(ui.tree()),/현재 과정의 입력을 되돌릴까요/);
  await ui.click("button","계속 편집"); assert.equal(valueFor(ui,"admin-ops-korean-title"),"버릴 임시 입력");
  const other=ui.items(item=>item.type==="button" && item.props["aria-pressed"]===false)[0];
  assert.ok(other); const otherLabel=text(other);
  await ui.click("button",otherLabel); await ui.change("admin-ops-change-reason","다른 과정의 입력은 남습니다");
  await ui.back(); assert.equal(valueFor(ui,"admin-ops-korean-title"),"버릴 임시 입력");
  await ui.click("button","입력 되돌리기"); await ui.click("button","마지막 저장 상태로 되돌리기");
  assert.equal(valueFor(ui,"admin-ops-korean-title"),"실제 운영용 한국어 제목");
  assert.equal(ui.named("button","입력 되돌리기").props.disabled,true);
  await ui.click("button",otherLabel); assert.equal(valueFor(ui,"admin-ops-change-reason"),"다른 과정의 입력은 남습니다");
  assert.equal(JSON.stringify(ui.snapshot()),stored); assert.equal(ui.previewWrites.length,writes); assert.equal(ui.fetches.length,0);
});

test("a completed command restores lost keyboard focus to its result, never to the publish action or over a new focus",async()=>{
  const ui=runtime({mode:"live"}); await approvedDraft(ui);
  assert.deepEqual(ui.focusLog.slice(-3),["admin-ops-saved-diff","admin-ops-review-title","admin-ops-review-result"]);
  assert.equal(ui.items(node=>node.props.id==="admin-ops-review-result")[0].props.tabIndex,-1);
  await ui.change("admin-ops-withdraw-note","변경 범위 재검토");
  await ui.click("button","승인 철회 및 수정 요청");
  assert.equal(ui.focusLog.at(-1),"admin-ops-review-result");
  assert.equal(text(ui.items(node=>node.props.id==="admin-ops-review-result")[0]),"수정 요청 사유");
  const other=runtime();await savedDraft(other);
  const previous=other.focusLog.length;
  other.moveFocus({id:"admin-ops-tab-history"});await other.click("button","검토 요청");
  assert.equal(other.focusLog.length,previous);
});

test("review URL restores the selected draft and selection does not clear the current queue filter",async()=>{
  const ui=runtime(); await savedDraft(ui); await ui.click("button","검토 요청");
  const draft=ui.snapshot().drafts[0];
  assert.ok(ui.search().includes(`draft=${draft.id}`));
  const loaded=runtime({snapshot:ui.snapshot(),search:ui.search()}); await loaded.flush();
  assert.ok(loaded.items(item=>item.props.id==="admin-ops-panel-review").length);
  await loaded.change("admin-ops-review-filter","in_review");
  const selected=loaded.items(item=>item.type==="button" && item.props["aria-pressed"]===true)[0];
  selected.props.onClick(); await loaded.flush();
  assert.equal(valueFor(loaded,"admin-ops-review-filter"),"in_review");
});

test("a stale draft URL never silently opens another revision and offers explicit recovery",async()=>{
  const ui=runtime(); await savedDraft(ui); await ui.click("button","검토 요청");
  const stale=runtime({snapshot:ui.snapshot(),search:"?view=review&draft=20000000-0000-4000-8000-999999999999"}); await stale.flush();
  assert.match(text(stale.tree()),/선택한 수정본이 현재 검수 목록에 없습니다/);
  assert.equal(stale.items(item=>item.type==="button" && item.props["aria-pressed"]===true).length,0);
  await stale.click("button","검수 목록 다시 보기");
  assert.equal(stale.items(item=>item.type==="button" && item.props["aria-pressed"]===true).length,1);
  assert.equal(stale.previewWrites.length,0);
});
async function savedDraft(ui) {
  await ui.flush(); await ui.click("button","강의 편집");
  await ui.change("admin-ops-korean-title","실제 운영용 한국어 제목");
  await ui.change("admin-ops-change-reason","공식 출처를 확인하고 번역 표현을 보완했습니다.");
  const form=ui.items((item) => item.type === "form")[0]; form.props.onSubmit({ preventDefault(){} }); await ui.flush();
}
async function approvedDraft(ui) {
  await savedDraft(ui); await ui.click("button","검토 요청");
  for (const checkbox of ui.items((item) => item.type === "input" && item.props.type === "checkbox")) checkbox.props.onChange({ target:{ checked:true } });
  await ui.flush(); await ui.change("admin-ops-review-note","공식 출처와 번역·분류를 검수했습니다."); await ui.click("button","게시 승인");
}

const publishLabel="공개 카탈로그에 게시";
const publicationCheck=ui=>ui.items(item=>item.type==="input" && item.props.type==="checkbox")[0];
async function tryPublish(ui) {
  await approvedDraft(ui);
  publicationCheck(ui).props.onChange({target:{checked:true}}); await ui.flush();
  await ui.click("button",publishLabel);
}
const posts=ui=>ui.fetches.filter(entry=>entry.options.method==="POST");
test("a replaced recording stops a write, preserves the input, and requires a new explicit decision", async()=>{
  const ui=runtime({mode:"live"});
  ui.setPostStatus(409,"source_changed");
  await savedDraft(ui);
  assert.match(text(ui.tree()), /목차.*영상/);
  assert.equal(posts(ui)[0].options.headers["X-Openbound-Source-Version"],"a".repeat(64));
  assert.equal(fieldsetFor(ui,"표시명과 분류 수정").props.disabled,true);
  ui.setPublishedCourses([{...course,edition:"Spring 2026",reviewSourceVersion:"c".repeat(64),catalogBinding:{learningObjectId:1}}]);
  ui.setPostStatus(200);
  await ui.click("button","최신 작업 다시 불러오기");
  assert.equal(posts(ui).length,1);
  assert.match(text(ui.tree()),/이 탭에서 직전에 본 원본과 다릅니다/);
  assert.match(text(ui.tree()),/개설 정보: .*Spring 2026/);
  assert.equal(valueFor(ui,"admin-ops-korean-title"),"실제 운영용 한국어 제목");
  ui.items(i=>i.type==="form")[0].props.onSubmit({preventDefault(){}});
  await ui.flush();
  assert.equal(posts(ui).length,2);
  assert.equal(posts(ui)[1].options.headers["X-Openbound-Source-Version"],"c".repeat(64));
  assert.notEqual(posts(ui)[1].options.headers["Idempotency-Key"],posts(ui)[0].options.headers["Idempotency-Key"]);
  assert.equal(ui.snapshot().drafts.length,1);
});

test("a lost approval response resolves against the submitted source without granting a newer one",async()=>{
  const ui=runtime({mode:"live",failure:"approve-stored"});await approvedDraft(ui);
  ui.setPublishedCourses([{...course,reviewSourceVersion:"b".repeat(64),catalogBinding:{learningObjectId:1}}]);
  await ui.click("button","최신 작업 다시 불러오기");
  assert.match(text(ui.tree()),/요청을 다시 보내지 않았습니다/);
  assert.equal(posts(ui).length,3);
  assert.equal(ui.snapshot().drafts[0].approvalSourceVersion, "a".repeat(64));
  assert.equal(publicationCheck(ui),undefined);
  assert.equal(ui.named("button",publishLabel),undefined);
  assert.match(text(ui.tree()),/재검수 필요/);
});

test("a lost publish response locks every mutation until a fresh read, without replaying even an accepted command",async()=>{
  for (const failure of ["offline","stored","malformed","stale","conflict","down","timeout"]) {
    const ui=runtime({mode:"live",failure}); await tryPublish(ui);
    assert.match(text(ui.tree()),/최신 작업 다시 불러오기/);
    assert.doesNotMatch(text(ui.tree()),/PRIVATE|변경을 게시했습니다/);
    assert.equal(ui.named("button",publishLabel).props.disabled,true, failure);
    assert.equal(publicationCheck(ui).props.checked,false);
    assert.equal(publicationCheck(ui).props.disabled,true);
    assert.equal(posts(ui).at(-1).options.headers["X-Openbound-Operator"],user.id);
    assert.ok(ui.fetches.every(p=>p.options.headers?.["X-Openbound-Operator"]===user.id));
    assert.ok(posts(ui).every(p=>p.options.headers["X-Openbound-Source-Version"]==="a".repeat(64)));
    await ui.click("button","강의 편집");
    assert.equal(fieldsetFor(ui,"표시명과 분류 수정").props.disabled,true);
    await ui.click("button","검수·게시");
    await ui.click("button","최신 작업 다시 불러오기");
    assert.equal(posts(ui).length,4);
    if (failure==="stored") {
      assert.equal(ui.named("button",publishLabel),undefined);
      assert.equal(ui.snapshot().publications.length,1);
      assert.match(text(ui.tree()),/요청을 다시 보내지 않았습니다/);
      await ui.click("button","변경 이력");
      assert.equal(ui.snapshot().audit.filter(e=>e.action==="publish").length,1);
    } else {
      assert.equal(publicationCheck(ui).props.checked,false);
      assert.equal(publicationCheck(ui).props.disabled,false);
      assert.equal(ui.named("button",publishLabel).props.disabled,true);
    }
  }
});

test("first read of a new session gates legacy and mismatched approvals without losing the memo or requiring a POST",async()=>{
  const first=runtime({mode:"live"});await approvedDraft(first);
  for (const evidence of [null,undefined,"c".repeat(64),"a".repeat(64)]) {
    const snapshot=structuredClone(first.snapshot()),draft=snapshot.drafts[0];
    draft.approvalSourceVersion=evidence;
    const ui=runtime({mode:"live",snapshot,search:"?view=review&draft="+draft.id});await ui.flush();
    const holding=evidence!=="a".repeat(64);
    assert.equal(posts(ui).length,0);
    assert.equal(text(ui.tree()).includes("재검수 필요"),holding);
    assert.match(text(ui.tree()),/공식 출처와 번역·분류를 검수했습니다/);
    if (holding) {
      assert.equal(ui.named("button",publishLabel),undefined);
      assert.equal(publicationCheck(ui),undefined);
      assert.match(text(ui.tree()),evidence ? /승인 당시 원본과 현재 강의/ : /승인 당시 원본 기록이 없습니다/);
      assert.equal(ui.items(node=>node.props.id==="admin-ops-withdraw-note")[0].props["aria-describedby"],"admin-ops-approval-hold");
      await ui.click("button","강의 편집");assert.match(text(ui.tree()),/재검수 필요/);
    } else {
      assert.equal(ui.named("button",publishLabel).props.disabled,true);
      assert.equal(publicationCheck(ui).props.checked,false);
    }
    assert.equal(posts(ui).length,0);
  }
});

test("source conflict invalidates the exact approval; only a new review after withdrawal can proceed",async()=>{
  for (const [reason,version] of [["source_changed","b"],["source_changed","a"],["version_conflict","b"]]) {
    const ui=runtime({mode:"live"});await approvedDraft(ui);
    ui.setPostStatus(409,reason);
    publicationCheck(ui).props.onChange({target:{checked:true}});await ui.flush();await ui.click("button",publishLabel);
    ui.setPublishedCourses([{...course,reviewSourceVersion:version.repeat(64),catalogBinding:{learningObjectId:1}}]);
    ui.setPostStatus(200);await ui.click("button","최신 작업 다시 불러오기");
    assert.match(text(ui.tree()),/원본을 다시 검수해야 합니다/);
    assert.equal(ui.named("button",publishLabel),undefined);
    assert.equal(publicationCheck(ui),undefined);
    await ui.click("button","강의 편집");await ui.click("button","검수·게시");
    assert.equal(ui.named("button",publishLabel),undefined);
    await ui.change("admin-ops-withdraw-note","원본 영상과 목차 재확인 필요");
    await ui.click("button","승인 철회 및 수정 요청");
    assert.equal(ui.snapshot().drafts[0].state,"changes_requested");
    await ui.click("button","강의 편집에서 수정하기");
    await ui.change("admin-ops-change-reason","교체된 영상과 목차를 대조하고 같은 제목을 제안합니다.");
    ui.items(item=>item.type==="form")[0].props.onSubmit({preventDefault(){}});await ui.flush();
    await ui.click("button","검토 요청");
    for (const checkbox of ui.items(item=>item.type==="input" && item.props.type==="checkbox")) checkbox.props.onChange({target:{checked:true}});
    await ui.flush();await ui.change("admin-ops-review-note","새 기준에 따라 검수했습니다.");await ui.click("button","게시 승인");
    assert.equal(ui.snapshot().drafts[0].state,"approved");
    assert.equal(publicationCheck(ui).props.checked,false);
    assert.equal(ui.named("button",publishLabel).props.disabled,true);
    assert.equal(ui.snapshot().publications.length,0);
    assert.equal(posts(ui).filter(p=>JSON.parse(p.options.body).action==="publish").length,1);
  }
});

test("a conflict in one tab must not put a later, independently approved revision on hold",async()=>{
  const ui=runtime({mode:"live",failure:"conflict"});await tryPublish(ui);
  const record=ui.snapshot().drafts[0];
  // A different workspace withdrew version 3, edited, submitted and approved version 7.
  record.approvalSourceVersion="d".repeat(64);
  record.version=7;
  record.reviewNote="개정된 목차 검수 완료";
  ui.setPublishedCourses([{...course,reviewSourceVersion:record.approvalSourceVersion,catalogBinding:{learningObjectId:1}}]);
  await ui.click("button","최신 작업 다시 불러오기");
  assert.match(text(ui.tree()),/개정된 목차 검수 완료/);
  assert.doesNotMatch(text(ui.tree()),/재검수 필요/);
  assert.equal(publicationCheck(ui).props.checked,false);
  assert.equal(ui.named("button",publishLabel).props.disabled,true);
  assert.equal(posts(ui).length,4);
});

test("another tab's approval cannot consume or repurpose this revision's unsaved reason", async () => {
  for (const decision of ["게시 승인", "수정 요청"]) {
    const ui=runtime({mode:"live"}); await savedDraft(ui); await ui.click("button","검토 요청");
    for (const field of ui.items(item=>item.type==="input"&&item.props.type==="checkbox")) {
      field.props.onChange({target:{checked:true}});
    }
    await ui.flush();
    await ui.change("admin-ops-review-note","이 탭의 메모");
    assert.ok(ui.listeners.has("beforeunload"));
    ui.setPostStatus(409,"version_conflict");
    await ui.click("button",decision);
    const saved=ui.snapshot(), row=saved.drafts[0];
    const other=operations.executeAdminMetadataCommand(catalog,saved,{
      action:"approve",draftId:row.id,courseId:row.courseId,requestId:"eaf6dace-1758-4b27-8e89-35eca0428d24",
      expectedVersion:row.version,expectedPublishedRevision:row.baseRevision,canonicalTitleAtReview:row.canonicalTitleAtReview,
      note:"다른 탭에서 승인",checks:{source:true,title:true,classification:true},
    },"2026-10-28T12:00:00.000Z");
    other.drafts[0].approvalSourceVersion="a".repeat(64);
    Object.assign(saved,other);
    await ui.click("button","최신 작업 다시 불러오기");
    assert.doesNotMatch(text(ui.tree()),/처리를 확인했습니다/);
    assert.match(text(ui.tree()),/이전 수정본의 메모/);
    assert.match(text(ui.tree()),/이 탭의 메모/);
    assert.equal(valueFor(ui,"admin-ops-withdraw-note"),"");
    assert.equal(ui.named("button","승인 철회 및 수정 요청").props.disabled,true);
    assert.equal(publicationCheck(ui).props.checked,false);
    assert.ok(ui.listeners.has("beforeunload"));
    assert.equal(posts(ui).length,3);
  }
});

test("writing a withdrawal reason disarms publication until it is cleared and explicitly checked again",async()=>{
  const ui=runtime({mode:"live"});await approvedDraft(ui);
  publicationCheck(ui).props.onChange({target:{checked:true}});await ui.flush();
  await ui.change("admin-ops-withdraw-note","보완 필요");
  assert.equal(publicationCheck(ui).props.disabled,true);
  assert.equal(publicationCheck(ui).props.checked,false);
  assert.equal(ui.named("button",publishLabel).props.disabled,true);
  await ui.change("admin-ops-withdraw-note","");
  assert.equal(publicationCheck(ui).props.disabled,false);
  assert.equal(ui.named("button",publishLabel).props.disabled,true);
  assert.equal(ui.listeners.has("beforeunload"),false);
});

test("an old DB pauses operations instead of asking to withdraw approvals",async()=>{
  const initial=runtime({mode:"live",failure:"old-db",search:"?view=review"});await initial.flush();
  assert.match(text(initial.tree()),/승인본 보호 기능을 확인할 수 없어/);
  assert.doesNotMatch(text(initial.tree()),/재검수 필요|승인 철회 및 수정 요청|PRIVATE/);
  assert.equal(posts(initial).length,0);
  const ui=runtime({mode:"live"});await approvedDraft(ui);
  publicationCheck(ui).props.onChange({target:{checked:true}}); await ui.flush();
  ui.setPostStatus(503,"approval_guard_unavailable");
  await ui.click("button",publishLabel);
  assert.match(text(ui.tree()),/승인본 보호 기능을 확인할 수 없어/);
  assert.equal(publicationCheck(ui).props.checked,false);
  assert.equal(ui.named("button",publishLabel).props.disabled,true);
  const attempts=posts(ui).length;
  await ui.click("button","최신 작업 다시 불러오기");
  assert.equal(posts(ui).length,attempts);
  assert.equal(publicationCheck(ui).props.checked,false);
  assert.doesNotMatch(text(ui.tree()),/승인본 보호 기능을 확인할 수 없어/);
});

test("an unavailable source is not a revoked approval and never shows a cleared confirmation",async()=>{
  const seed=runtime({mode:"live"});await approvedDraft(seed);
  const snapshot=structuredClone(seed.snapshot());
  for (const unavailable of [null,[]]) {
    const ui=runtime({mode:"live",snapshot,search:"?view=review"});
    ui.setPublishedCourses(unavailable);await ui.flush();
    assert.match(text(ui.tree()),/원본 확인 대기/);
    assert.doesNotMatch(text(ui.tree()),/재검수 필요/);
    assert.equal(ui.named("button",publishLabel),undefined);
    ui.setPublishedCourses([{...course,reviewSourceVersion:"a".repeat(64),catalogBinding:{learningObjectId:1}}]);
    await ui.click("button","게시 목록 다시 확인");
    assert.equal(publicationCheck(ui).props.checked,false);
    assert.equal(ui.named("button",publishLabel).props.disabled,true);
    assert.equal(posts(ui).length,0);
  }
});

test("the queue separates held and confirmed approvals and recovers from an empty filter",async()=>{
  const seed=runtime({mode:"live"});await approvedDraft(seed);
  const snapshot=structuredClone(seed.snapshot());
  const legacy=snapshot.drafts[0];
  delete legacy.approvalSourceVersion;
  const held=runtime({mode:"live",snapshot,search:"?view=review"});await held.flush();
  await held.change("admin-ops-review-filter","approved");
  assert.match(text(held.tree()),/이 상태의 수정본이 없습니다/);
  assert.ok(items(held.tree(),(el)=>el.props?.role==="status"&&text(el)==="수정본 0개").length);
  assert.equal(held.named("button",publishLabel),undefined);
  await held.click("button","검수 목록 다시 보기");
  assert.equal(valueFor(held,"admin-ops-review-filter"),"all");
  const valid={...legacy,courseId:catalog.courses[1].id,canonicalTitleAtReview:catalog.courses[1].title,
    after:{...legacy.after,koreanTitle:"정상 확인본"},approvalSourceVersion:"b".repeat(64),id:"88888888-9999-4777-8777-777777777777"};
  const ui=runtime({mode:"live",snapshot:{...snapshot,drafts:[legacy,valid]},search:"?view=review"});await ui.flush();
  await ui.change("admin-ops-review-filter","held");
  assert.equal(valueFor(ui,"admin-ops-review-filter"),"held");
  assert.match(text(ui.tree()),/승인 당시 원본 기록이 없습니다/);
  assert.ok(items(ui.tree(),(el)=>el.props?.role==="status"&&text(el)==="수정본 1개").length);
  assert.equal(ui.named("button",publishLabel),undefined);
  await ui.change("admin-ops-review-filter","approved");
  assert.equal(valueFor(ui,"admin-ops-review-filter"),"approved");
  assert.equal(publicationCheck(ui).props.checked,false);
  assert.equal(ui.named("button",publishLabel).props.disabled,true);
  assert.equal(posts(ui).length+posts(held).length,0);
});

test("an approved revision without a current source cannot be acted upon or silently switched",async()=>{
  const ui = runtime({mode:"live",failure:"conflict"});
  await tryPublish(ui);
  ui.setPublishedCourses([{...catalog.courses[1],reviewSourceVersion:"c".repeat(64),catalogBinding:{learningObjectId:2}}]);
  await ui.click("button","최신 작업 다시 불러오기");
  assert.match(text(ui.tree()), /수정본에 연결된 강의를 확인할 수 없습니다/);
  assert.equal(ui.named("button",publishLabel),undefined);
  assert.equal(posts(ui).length,4);
});

test("a read deadline leaves no editable controls until a deliberate fresh read succeeds",async()=>{
  const ui=runtime({mode:"live",failure:"read-timeout",search:"?view=catalog"});
  await ui.flush();
  assert.match(text(ui.tree()),/최신 작업을 확인할 수 없습니다/);
  assert.equal(valueFor(ui,"admin-ops-korean-title"),undefined);
  await ui.click("button","최신 작업 다시 불러오기");
  assert.equal(fieldsetFor(ui,"표시명과 분류 수정").props.disabled,false);
  assert.equal(posts(ui).length,0);
});

test("a lost grant or changed actor removes prior protected data, including earlier edits and history",async()=>{
  for (const failure of ["forbidden","signed-out","auth_unknown","different","expired-on-reload","denied-no-body","redirected","manual-redirect","read-redirect"]) {
    const ui=runtime({mode:"live",failure}); await tryPublish(ui);
    if(["expired-on-reload","read-redirect"].includes(failure))await ui.click("button","최신 작업 다시 불러오기");
    for(const tab of ["검수·게시","강의 편집","변경 이력","대시보드"]){
      if(tab!=="검수·게시")await ui.click("button",tab);
      assert.doesNotMatch(text(ui.tree()),/실제 운영용 한국어 제목|공식 출처를 확인하고|PRIVATE|공식 출처와 번역|운영 담당자/,failure);
      assert.equal(ui.named("button",publishLabel),undefined);
      assert.equal(valueFor(ui,"admin-ops-review-filter"),undefined);
      assert.equal(valueFor(ui,"admin-ops-korean-title"),undefined);
    }
    assert.equal(posts(ui).length,4);
    assert.equal(ui.previewWrites.length,0);
  }
});

test("an approval with an unknown outcome cannot be retried without rereading, but the reviewer's note survives",async()=>{
  const ui=runtime({mode:"live",failure:"approve-offline"});await approvedDraft(ui);
  assert.equal(ui.named("button","게시 승인").props.disabled,true);
  await ui.click("button","최신 작업 다시 불러오기");
  assert.equal(valueFor(ui,"admin-ops-review-note"),"공식 출처와 번역·분류를 검수했습니다.");
  assert.equal(posts(ui).length,3);
  assert.equal(ui.snapshot().drafts[0].state,"in_review");
  assert.equal(ui.named("button","게시 승인").props.disabled,true);
  assert.ok(ui.items(item=>item.props.type==="checkbox").every(item=>!item.props.checked));
});

test("tab return rechecks an armed publication once, preserving isolation without replay",async()=>{
  const ui=runtime({mode:"live"}); await approvedDraft(ui);
  const reads=()=>ui.fetches.length-posts(ui).length;
  const before=reads();
  await ui.visibility("hidden");await ui.visibility("visible");
  assert.equal(reads(),before);
  publicationCheck(ui).props.onChange({target:{checked:true}}); await ui.flush();
  await ui.visibility("hidden");
  assert.equal(reads(),before);
  ui.moveFocus({closest:()=>true});
  const loading=ui.visibility("visible");
  ui.moveFocus(null);await loading;await ui.visibility("visible");
  assert.equal(reads(),before+1);
  assert.equal(publicationCheck(ui).props.checked,false);
  assert.equal(ui.named("button",publishLabel).props.disabled,true);
  assert.match(text(ui.tree()),/게시 확인을 해제했습니다/);
  assert.equal(ui.focusLog.at(-1),"admin-ops-review-result");
  const focusCount=ui.focusLog.length;
  publicationCheck(ui).props.onChange({target:{checked:true}});await ui.flush();
  await ui.visibility("hidden");
  ui.setPublishedCourses([{...course,reviewSourceVersion:"c".repeat(64),catalogBinding:{learningObjectId:1}}]);
  ui.moveFocus({closest:()=>true});
  const changed=ui.visibility("visible");ui.moveFocus({closest:()=>false});await changed;
  assert.equal(ui.focusLog.length,focusCount);
  assert.equal(reads(),before+2);
  assert.equal(ui.named("button",publishLabel),undefined);
  assert.match(text(ui.tree()),/재검수 필요/);
  assert.equal(posts(ui).length,3);
});

test("Back and Forward invalidate publication confirmation, requiring a fresh deliberate check",async()=>{
  const ui=runtime(); await approvedDraft(ui);
  ui.items(item=>item.type==="input" && item.props.type==="checkbox")[0].props.onChange({target:{checked:true}}); await ui.flush();
  assert.equal(ui.named("button","미리보기 게시").props.disabled,false);
  await ui.back(); await ui.forward();
  assert.equal(ui.named("button","미리보기 게시").props.disabled,true);
  assert.equal(ui.snapshot().publications.length,0);
});

test("history restores the explicit draft even when a later queue filter excludes its state",async()=>{
  const ui=runtime(); await approvedDraft(ui);
  await ui.click("button","강의 편집");
  const other=ui.items(item=>item.type==="button" && item.props["aria-pressed"]===false)[0];
  await ui.click("button",text(other));
  await ui.change("admin-ops-korean-title","두 번째 검토 대기 과정");
  await ui.change("admin-ops-change-reason","두 번째 과정의 원문 번역을 확인했습니다.");
  ui.items(item=>item.type==="form")[0].props.onSubmit({preventDefault(){}}); await ui.flush();
  await ui.click("button","검토 요청");
  const reviewUrl=ui.search();
  await ui.change("admin-ops-review-filter","approved");
  assert.equal(valueFor(ui,"admin-ops-review-filter"),"approved");
  await ui.back();
  assert.equal(ui.search(),reviewUrl); assert.equal(valueFor(ui,"admin-ops-review-filter"),"all");
  assert.match(text(ui.items(item=>item.type==="button" && item.props["aria-pressed"]===true)[0]),/두 번째 검토 대기 과정/);
  await ui.forward(); assert.equal(valueFor(ui,"admin-ops-review-filter"),"approved");
  await ui.back();
  const approved=ui.items(item=>item.type==="button" && item.props["aria-pressed"]===false)[0];
  await ui.click("button",text(approved));
  assert.equal(valueFor(ui,"admin-ops-review-filter"),"all");
  assert.equal(ui.items(item=>item.type==="button" && typeof item.props["aria-pressed"]==="boolean").length,2);
});

test("dashboard uses actual queue counts and unknown live counts are not fabricated zeros", async () => {
  const preview=runtime(); await preview.flush();
  assert.deepEqual(preview.items((item) => item.type === "dd").map((item) => text(item)),["0","0","0","0"]);
  assert.match(text(preview.tree()),/실제 공개 카탈로그와 관리자 권한은 바뀌지 않습니다/);
  for (const status of [401,403,503]) {
    const live=runtime({ mode:"live",status }); await live.flush();
    assert.deepEqual(live.items((item) => item.type === "dd").map((item) => text(item)),["—","—","—","—"]);
    await live.click("button","강의 편집");
    assert.equal(fieldsetFor(live,"표시명과 분류 수정"),undefined);
    assert.equal(live.previewWrites.length,0); assert.equal(live.fetches.length,1);
    assert.equal(text(live.tree()).includes(course.title),false, "no learner fallback is shown as an operator record");
  }
});

test("actual controller preserves unsaved edits between tabs and executes preview review/publish end to end", async () => {
  const ui=runtime(); await ui.flush(); await ui.click("button","강의 편집");
  await ui.change("admin-ops-korean-title","실제 운영용 한국어 제목");
  assert.ok(ui.listeners.has("beforeunload"));
  assert.equal(ui.items((item) => item.props["data-unsaved"] === true).length, 1);
  await ui.click("button","변경 이력"); await ui.click("button","강의 편집");
  assert.equal(ui.items((item) => item.props.id === "admin-ops-korean-title")[0].props.value,"실제 운영용 한국어 제목");
  await ui.change("admin-ops-change-reason","원문을 확인한 한국어 표시명입니다.");
  ui.items((item) => item.type === "form")[0].props.onSubmit({ preventDefault(){} }); await ui.flush();
  assert.equal(ui.snapshot().drafts[0].state,"draft"); assert.equal(ui.snapshot().publications.length,0);
  assert.equal(ui.listeners.has("beforeunload"),false);
  assert.equal(ui.items((item) => item.props["data-unsaved"] === true).length, 0);
  await ui.click("button","검토 요청");
  assert.equal(ui.snapshot().drafts[0].state,"in_review");
  assert.equal(ui.named("button","게시 승인").props.disabled,true);
  assert.match(text(ui.tree()),/독립 검수가 아니며/);
  for (const checkbox of ui.items((item) => item.type === "input" && item.props.type === "checkbox")) checkbox.props.onChange({ target:{ checked:true } });
  await ui.flush(); await ui.change("admin-ops-review-note","원제·한국어 표시명·공식 분류를 모두 확인했습니다.");
  await ui.click("button","게시 승인");
  assert.equal(ui.snapshot().drafts[0].state,"approved"); assert.equal(ui.named("button","미리보기 게시").props.disabled,true);
  const confirmation=ui.items((item) => item.type === "input" && item.props.type === "checkbox")[0];
  confirmation.props.onChange({ target:{ checked:true } }); await ui.flush(); await ui.click("button","미리보기 게시");
  assert.equal(ui.snapshot().publications[0].metadata.koreanTitle,"실제 운영용 한국어 제목");
  assert.match(text(ui.tree()),/실제 공개 사이트는 변경되지 않았습니다/);
  assert.deepEqual(ui.previewWrites.map((command) => command.action),["save","submit","approve","publish"]);
  assert.equal(ui.fetches.length,0);
  await ui.click("button","변경 이력"); assert.equal(ui.items((item) => item.type === "details").length,4);
});

test("approved review exposes a real withdrawal path with a mandatory new reason", async () => {
  const ui=runtime(); await approvedDraft(ui);
  assert.equal(ui.named("button","승인 철회 및 수정 요청").props.disabled,true);
  await ui.change("admin-ops-withdraw-note","게시 전에 학업 단계의 근거를 다시 확인해야 합니다.");
  await ui.click("button","승인 철회 및 수정 요청");
  assert.equal(ui.snapshot().drafts[0].state,"changes_requested");
  assert.equal(ui.snapshot().publications.length,0);
  assert.match(ui.snapshot().drafts[0].reviewNote,/다시 확인/);
});

test("a competing save opens the current draft, keeps earlier text separate, and never resends it",async()=>{
  const ui=runtime({mode:"live",postStatus:409});
  await savedDraft(ui);
  const local=JSON.parse(posts(ui)[0].options.body),stored=ui.snapshot();
  const other=operations.executeAdminMetadataCommand(catalog,stored,{
    ...local,metadata:{...local.metadata,koreanTitle:"다른 탭에서 저장한 제목"},reason:"상대방의 수정 사유",
    requestId:"05ee003a-c562-46cf-b26a-000000000001",
  },"2026-10-28T12:00:00.000Z");
  Object.assign(stored,other);
  ui.setPostStatus(200);
  await ui.click("button","최신 작업 다시 불러오기");
  assert.equal(posts(ui).length,1);
  assert.doesNotMatch(text(ui.tree()),/처리를 확인했습니다/);
  assert.equal(valueFor(ui,"admin-ops-korean-title"),"다른 탭에서 저장한 제목");
  assert.equal(valueFor(ui,"admin-ops-change-reason"),"상대방의 수정 사유");
  assert.equal(ui.named("button","초안 저장").props.disabled,true);
  assert.match(text(ui.tree()),/내 이전 입력 비교/);
  assert.ok(text(ui.tree()).includes(local.metadata.koreanTitle));
  assert.ok(text(ui.tree()).includes(local.reason));
  assert.ok(ui.listeners.has("beforeunload"));
  await ui.change("admin-ops-korean-title","후속 편집 제목");
  ui.items(item=>item.type==="form")[0].props.onSubmit({preventDefault(){}}); await ui.flush();
  const final=JSON.parse(posts(ui)[1].options.body);
  assert.equal(final.draftId,other.drafts[0].id);
  assert.equal(final.expectedVersion,1);
  assert.equal(final.reason,"상대방의 수정 사유");
  assert.equal(ui.snapshot().drafts[0].version,2);
  assert.ok(text(ui.tree()).includes(local.reason));
  assert.equal(ui.snapshot().publications.length,0);
});

test("an official rename without a draft separates the old title and never assigns it to the new save",async()=>{
  const ui=runtime({mode:"live"});
  ui.setPostStatus(409,"source_changed");
  await savedDraft(ui);
  const local=JSON.parse(posts(ui)[0].options.body);
  const replacement={...course,title:course.title+" · 새 원제",reviewSourceVersion:"d".repeat(64),catalogBinding:{learningObjectId:1}};
  ui.setPublishedCourses([replacement]);
  await ui.click("button","최신 작업 다시 불러오기");
  assert.match(text(ui.tree()),/내 이전 입력 비교/);
  assert.notEqual(valueFor(ui,"admin-ops-korean-title"),local.metadata.koreanTitle);
  assert.equal(valueFor(ui,"admin-ops-change-reason"),"");
  await ui.change("admin-ops-korean-title","새 원제 기준 제목");
  await ui.change("admin-ops-change-reason","새 출처 반영");
  ui.setPostStatus(403,"operator_changed");
  ui.items(item=>item.type==="form")[0].props.onSubmit({preventDefault(){}});await ui.flush();
  assert.equal(JSON.parse(posts(ui)[1].options.body).canonicalTitleAtReview,replacement.title);
  assert.ok(!text(ui.tree()).includes(local.reason));
  assert.doesNotMatch(text(ui.tree()),/내 이전 입력 비교/);
  assert.ok(!ui.listeners.has("beforeunload"));
});

test("a lost draft acknowledgement refreshes only the confirmed base while preserving later input",async()=>{
  for (const [lostVersion, editBeforeRead] of [[0,false],[0,true],[1,true]]) {
    const ui=runtime({mode:"live",failure:"save-stored-"+lostVersion});
    const save=async()=>{ ui.items(item=>item.type==="form")[0].props.onSubmit({preventDefault(){}}); await ui.flush(); };
    await savedDraft(ui);
    if(lostVersion===1) {
      await ui.change("admin-ops-korean-title","두 번째 수정");
      await save();
    }
    const current=ui.snapshot().drafts[0];
    assert.equal(current.version,lostVersion+1);
    assert.match(text(ui.tree()),/초안 저장 결과를 확인하지 못했습니다/);
    const latest="답변 대기 중 보완한 제목";
    if(editBeforeRead) await ui.change("admin-ops-korean-title", latest);
    await ui.click("button","최신 작업 다시 불러오기");
    assert.equal(posts(ui).length,current.version);
    assert.equal(valueFor(ui,"admin-ops-korean-title"),editBeforeRead ? latest : current.after.koreanTitle);
    assert.equal(ui.named("button","검토 요청").props.disabled,editBeforeRead);
    if(!editBeforeRead) await ui.change("admin-ops-korean-title", latest);
    await save();
    const last=JSON.parse(posts(ui).at(-1).options.body);
    assert.equal(last.expectedVersion,current.version);
    assert.equal(last.draftId,current.id);
    assert.equal(ui.snapshot().drafts.length,1);
    assert.equal(ui.snapshot().drafts[0].version,current.version+1);
    assert.equal(ui.snapshot().drafts[0].after.koreanTitle, latest);
    assert.equal(ui.snapshot().publications.length,0);
  }
});

test("live mutation errors keep the draft input and retry the same idempotency key without preview fallback", async () => {
  const ui=runtime({ mode:"live",postStatus:503 }); await savedDraft(ui);
  assert.equal(ui.snapshot().drafts.length,0); assert.equal(ui.previewWrites.length,0);
  assert.match(text(ui.tree()),/초안 저장 결과를 확인하지 못했습니다/);
  assert.equal(ui.items((item) => item.props.id === "admin-ops-korean-title")[0].props.value,"실제 운영용 한국어 제목");
  const first=ui.fetches.find((request) => request.options.method === "POST");
  ui.setPostStatus(200); ui.items((item) => item.type === "form")[0].props.onSubmit({ preventDefault(){} }); await ui.flush();
  const posts=ui.fetches.filter((request) => request.options.method === "POST");
  assert.equal(posts.length,2); assert.equal(posts[1].options.headers["Idempotency-Key"],first.options.headers["Idempotency-Key"]);
  assert.equal(posts[1].options.credentials,"same-origin"); assert.equal(posts[1].options.cache,"no-store");
  assert.equal(ui.snapshot().drafts.length,1); assert.equal(ui.previewWrites.length,0);
});

test("a stale approved draft is locked until explicit source rebasing and new review starts", async () => {
  let sequence=300;
  const id=()=>`30000000-0000-4000-8000-${String(++sequence).padStart(12,"0")}`;
  const metadata={ ...operations.getInitialCourseMetadata(course),koreanTitle:"이전 원본 기준 제목" };
  const oldCourse={ ...course,title:`${course.title}: previous` };
  const oldCatalog={ ...catalog,courses:[oldCourse] };
  let snapshot=operations.createAdminOperationsSnapshot(actor);
  const run=(action,extra={})=>{ const draft=snapshot.drafts[0]; snapshot=operations.executeAdminMetadataCommand(oldCatalog,snapshot,{ action,requestId:id(),courseId:course.id,canonicalTitleAtReview:oldCourse.title,expectedVersion:draft?.version ?? 0,expectedPublishedRevision:0,...(draft ? { draftId:draft.id } : {}),...extra }); };
  run("save",{ metadata,reason:"이전 공식 원본" }); run("submit"); run("approve",{ note:"이전 검수",checks:{ source:true,title:true,classification:true } });
  const ui=runtime({ snapshot }); await ui.flush(); await ui.click("button","강의 편집");
  assert.equal(fieldsetFor(ui,"표시명과 분류 수정").props.disabled,true);
  await ui.click("button","최신 원본 기준으로 다시 작성");
  assert.equal(fieldsetFor(ui,"표시명과 분류 수정").props.disabled,false);
  assert.equal(ui.items((item) => item.props.id === "admin-ops-change-reason")[0].props.value,"");
  assert.equal(ui.items((item) => item.props.id === "admin-ops-korean-title")[0].props.value,operations.getInitialCourseMetadata(course).koreanTitle);
  await ui.change("admin-ops-change-reason","최신 공식 원본 기준으로 다시 검수합니다.");
  ui.items((item) => item.type === "form")[0].props.onSubmit({ preventDefault(){} }); await ui.flush();
  assert.equal(ui.snapshot().drafts[0].state,"draft"); assert.equal(ui.snapshot().drafts[0].reviewerId,null);
  assert.equal(ui.snapshot().drafts[0].canonicalTitleAtReview,course.title);
});

test("live descending audit stays newest-first and identity changes create a fresh workspace boundary", async () => {
  const seed=runtime(); await approvedDraft(seed);
  const snapshot=structuredClone(seed.snapshot()); snapshot.actor={ id:user.id,role:"lead_curator" };
  snapshot.audit[0].occurredAt="2026-10-27T09:00:00.000Z";
  snapshot.audit[1].occurredAt="2026-10-27T10:00:00.000Z";
  snapshot.audit[2].occurredAt="2026-10-27T11:00:00.000Z";
  snapshot.audit.reverse();
  const ui=runtime({ mode:"live",snapshot }); await ui.flush(); await ui.click("button","변경 이력");
  const rows=ui.items((item) => item.type === "tbody")[0].props.children;
  assert.match(text(rows[0]),/게시 승인/); assert.match(text(rows.at(-1)),/초안 저장/);
  const one=ui.wrapper({ catalog,user,mode:"live" });
  const two=ui.wrapper({ catalog,user:{ ...user,id:"another-operator" },mode:"live" });
  assert.notEqual(one.key,two.key);
});
