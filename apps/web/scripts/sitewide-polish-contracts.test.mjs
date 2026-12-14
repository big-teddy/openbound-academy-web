import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css=readFileSync(new URL("../src/styles/design-system-v2.css",import.meta.url),"utf8");
const legacy=readFileSync(new URL("../src/app/globals.css",import.meta.url),"utf8");
function tokens(selector) {
  const start=css.indexOf(`${selector} {`);
  assert.ok(start>=0,selector);
  const body=css.slice(start,css.indexOf("}",start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([,key,value])=>[key,value.trim()]));
}
function luminance(hex) {
  assert.match(hex,/^#[0-9a-f]{6}$/i);
  return [1,3,5].map(offset=>parseInt(hex.slice(offset,offset+2),16)/255)
    .map(value=>value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4)
    .reduce((total,value,index)=>total+value*[0.2126,0.7152,0.0722][index],0);
}
function contrast(left,right) {
  const values=[luminance(left),luminance(right)].sort((a,b)=>b-a);
  return (values[0]+0.05)/(values[1]+0.05);
}

// Palette contracts supplement, not replace, real computed-style checks.
test("filled-control, hint and focus tokens retain contrast on their solid theme surfaces",()=>{
  const base=tokens('html[data-design-system="v2"]');
  const light=tokens('html[data-design-system="v2"][data-theme="light"]');
  const dark=tokens('html[data-design-system="v2"][data-theme="dark"]');
  assert.ok(contrast("#ffffff",base["--ob-accent-fill"])>=4.5);
  assert.equal(base["--ob-input-hint"],"var(--ob-ink-3)");
  assert.equal(dark["--ob-input-hint"],"var(--ob-ink-2)");
  for(const theme of [light,dark]) {
    const focus=theme["--ob-focus"]??base["--ob-focus"];
    const hint=theme===dark?theme["--ob-ink-2"]:theme["--ob-ink-3"];
    for(const surface of ["--ob-canvas","--ob-canvas-raised","--ob-surface-1","--ob-surface-2","--ob-surface-3"]) {
      assert.ok(contrast(focus,theme[surface])>=3,`${surface}: focus`);
      assert.ok(contrast(hint,theme[surface])>=4.5,`${surface}: hint`);
    }
  }
});

test("system and account reduced-motion paths cover the same components without a universal duration kill",()=>{
  assert.doesNotMatch(css+legacy,/0\.01ms/);
  const marker=css.indexOf("/* The account preference has the same scope as the system setting");
  assert.ok(marker>0);
  const system=css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)",marker),marker);
  const account=css.slice(marker,css.indexOf("@media (forced-colors: active)",marker));
  const rules=source=>[...source.matchAll(/:is\(([^)]+)\)\s*\{([^}]+)\}/g)];
  const first=rules(system),second=rules(account);
  assert.equal(first.length,2); assert.equal(second.length,2);
  for(let index=0;index<first.length;index++) {
    const normalize=value=>value.replace(/\s+/g," ").trim();
    assert.equal(normalize(first[index][1]),normalize(second[index][1]));
    assert.match(first[index][1],/\.editorial-start-art,/);
  }
  assert.match(first[0][2],/animation: none/);
  assert.match(first[0][2],/transition-property: color, background-color, border-color, opacity/);
  assert.match(first[1][2],/transform: none/);
});
