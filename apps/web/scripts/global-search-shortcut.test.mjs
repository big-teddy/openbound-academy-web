import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { isGlobalSearchShortcut } from "../src/lib/search-shortcut.ts";

const event=(patch={})=>({key:"/",metaKey:false,ctrlKey:false,altKey:false,shiftKey:false,isComposing:false,repeat:false,defaultPrevented:false,...patch});
test("the same accelerator supports slash, Command K and Control K without stealing modified or composing input",()=>{
  for(const patch of [{},{key:"k",metaKey:true},{key:"K",ctrlKey:true},{shiftKey:true}]) assert.equal(isGlobalSearchShortcut(event(patch)),true);
  for(const patch of [{key:"k"},{key:"k",metaKey:true,shiftKey:true},{metaKey:true},{ctrlKey:true},{altKey:true},{repeat:true},{isComposing:true},{defaultPrevented:true}]) assert.equal(isGlobalSearchShortcut(event(patch)),false);
});

test("the real shared hook respects editor/modal guards, prevents handled defaults and cleans its listener",()=>{
  const source=readFileSync(new URL("../src/components/navigation/use-global-search-shortcut.ts",import.meta.url),"utf8");
  const hookModule={exports:{}}; const listeners=new Map(); let cleanup; let modal=false; let opened=0; let prevented=0;
  class Element { constructor(editable=false){this.editable=editable;} closest(selector){assert.match(selector,/input.*textarea.*select.*contenteditable.*textbox.*combobox/); return this.editable ? this : null;} }
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{
    module:hookModule,exports:hookModule.exports,Element,
    window:{addEventListener:(key,handler)=>listeners.set(key,handler),removeEventListener:(key,handler)=>{assert.equal(listeners.get(key),handler);listeners.delete(key);}},
    require(name){
      if(name==="react")return{useEffect:(effect)=>{cleanup=effect();}};
      if(name==="@/components/ui/use-accessible-dialog")return{hasOpenModalDialog:()=>modal};
      if(name==="@/lib/search-shortcut")return{isGlobalSearchShortcut};
      throw new Error(`Unexpected hook import: ${name}`);
    },
  });
  hookModule.exports.useGlobalSearchShortcut(value=>{assert.equal(value,true);opened++;});
  const send=(patch={})=>listeners.get("keydown")({...event(),target:new Element(),preventDefault(){prevented++;},...patch});
  send({key:"k",metaKey:true}); assert.equal(opened,1); assert.equal(prevented,1);
  send({target:new Element(true)}); assert.equal(opened,1);
  modal=true; send(); assert.equal(opened,1);
  modal=false; send({isComposing:true}); send({defaultPrevented:true}); assert.equal(opened,1);
  send(); assert.equal(opened,2); assert.equal(prevented,2);
  cleanup(); assert.equal(listeners.size,0);
});

test("every shared-shell family uses the common shortcut hook rather than separate keyboard logic",()=>{
  for(const path of ["discovery/discovery-shell","home/home-experience","course/course-detail","learning/my-learning-experience","account/account-experience"]){
    const source=readFileSync(new URL(`../src/components/${path}.tsx`,import.meta.url),"utf8");
    assert.match(source,/useGlobalSearchShortcut\(setSearchOpen\)/,path);
    assert.doesNotMatch(source,/event\.key === "\/"/,path);
  }
});
