import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import * as security from "../src/lib/account/account-action-security.ts";

const source=readFileSync(new URL("../src/app/api/account/export/route.ts",import.meta.url),"utf8");
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function run(owner, interruption) {
  const calls=[], signals=[], abort=new AbortController();
  const request=new Request("https://test.invalid/api/account/export",{method:"POST",signal:abort.signal,
    headers:{Origin:"https://test.invalid","Idempotency-Key":"10000000-0000-4000-8000-000000000001",...(owner?{"X-Openbound-Export-Owner":owner}:{})}});
  if(interruption==="before") abort.abort();
  const user={id:"actor-a",last_sign_in_at:new Date().toISOString()};
  const modules={
    "@/lib/account/account-action-security":security,
    "@/lib/observability/server-events":{requestEventFields:()=>({}),writeServerEvent(){}},
    "@/lib/supabase/admin":{createAdminClient(){calls.push("admin");return {async rpc(name,args){
      calls.push(name==="finish_account_export" ? JSON.stringify([name,args.requested_succeeded]) : name);
      if(interruption==="receipt" && name==="finish_account_export") abort.abort();
      return {data:"receipt",error:null};
    }}}},
    "@/lib/supabase/server":{createClient:async()=>({auth:{getUser:async()=>({data:{user}})},from(table){
      calls.push("read:"+table);
      const q={select:()=>q,eq:(_key,value)=>{assert.equal(value,user.id);return q;},order:()=>q,range:()=>q,
        abortSignal(s){signals.push(s);return q;},maybeSingle:()=>q,
        then(resolve){if(interruption==="read" && table==="notes") abort.abort();
          resolve({data:table==="profiles"?{}:interruption==="read"&&table==="notes"?Array(500).fill({}):[],error:null});}};
      return q;
    }})},
  };
  const exports={};vm.runInNewContext(compiled,{exports,crypto:webcrypto,Response,require:k=>modules[k]});
  return { promise:exports.POST(request),calls,signals,request };
}
test("export checks server identity before creating any receipt or reading any account row",async()=>{
  for (const owner of [undefined,"actor-b"]) {
    const h=run(owner); const r=await h.promise;
    assert.equal(r.status,409);assert.equal((await r.json()).code,"account_changed");
    assert.deepEqual(h.calls,[]);assert.equal(r.headers.get("content-disposition"),null);
  }
});
test("cancelled export stops pagination, settles a started receipt and never returns an attachment",async()=>{
  for (const stage of ["before","read","receipt"]) {
    const h=run("actor-a",stage);const r=await h.promise;
    assert.equal(r.status,409);assert.equal((await r.json()).code,"export_cancelled");
    assert.equal(r.headers.get("content-disposition"),null);
    if(stage==="before") assert.deepEqual(h.calls,[]);
    else {
      assert.equal(h.calls.filter(x=>x.startsWith('["finish_account_export"')).length,1);
      if(stage==="read") assert.ok(h.calls.includes('["finish_account_export",false]'));
      assert.equal(h.calls.filter(x=>x==="read:notes").length,1);
      assert.ok(h.signals.every(s=>s===h.request.signal));
    }
  }
});
test("a same-owner completed export has private cache headers and confirms its owner before download",async()=>{
  const h=run("actor-a");const r=await h.promise;
  assert.equal(r.status,200);assert.equal((await r.json()).account.id,"actor-a");
  assert.equal(r.headers.get("X-Openbound-Export-Owner"),"actor-a");
  assert.match(r.headers.get("cache-control"),/no-store/);assert.match(r.headers.get("content-disposition"),/attachment/);
  assert.ok(h.calls.includes('["finish_account_export",true]'));assert.equal(h.signals.length,6);
});
