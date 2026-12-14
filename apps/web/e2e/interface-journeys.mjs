import assert from "node:assert/strict";
import { chromium } from "playwright";

// A local, credential-free release candidate. This test never sends an email,
// plays media, submits an account form, or invokes a write API.
const origin = new URL(process.env.OPENBOUND_INTERFACE_ORIGIN ?? "http://127.0.0.1:44381");
if (origin.protocol !== "http:" || !["127.0.0.1","localhost","[::1]"].includes(origin.hostname) || origin.username || origin.password) throw Error("loopback origin required");
const browser = await chromium.launch({channel:"chrome"});
const verified = [];
async function run(label, fn) {
  await fn();
  verified.push(label);
  console.log("PASS", label);
}
try {
  for (const width of [1440,390]) {
    const ctx=await browser.newContext({viewport:{width,height:820},locale:"ko-KR",reducedMotion:"reduce"});
    await ctx.route(url=>url.origin!==origin.origin, route=>route.abort());
    await ctx.route(url=>url.origin===origin.origin && url.pathname.startsWith("/api/"),
      route=>["GET","HEAD"].includes(route.request().method()) ? route.continue() : route.abort());
    const page=await ctx.newPage();
    page.setDefaultTimeout(9000);
    const route=async path=>{
      await page.goto(new URL(path,origin).href,{waitUntil:"domcontentloaded"});
      await page.locator("main").waitFor();
      await page.waitForFunction(()=>Object.keys(document.querySelector("main") ?? {}).some(k=>k.startsWith("__reactFiber$")));
    };
    try {
      await route("/");
      const opener=page.locator(".spotlight-slide.is-active .primary-action").first(),dialog=page.getByRole("dialog");
      await run(width+"/받침 조합 확정과 검색 닫기",async()=>{
        await opener.focus(); assert(await opener.evaluate(e=>e===document.activeElement)); await page.keyboard.press("Control+k"); await dialog.waitFor();
        const input=dialog.locator("input[type=search]");await input.focus();
        const cdp=await ctx.newCDPSession(page);
        await input.evaluate(e=>{e.dataset.qaComposition="";e.addEventListener("compositionstart",()=>{e.dataset.qaComposition="active"},{once:true});});
        await cdp.send("Input.imeSetComposition",{text:"선형",selectionStart:2,selectionEnd:2});
        assert.equal(await input.getAttribute("data-qa-composition"),"active");
        await cdp.send("Input.dispatchKeyEvent",{type:"rawKeyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:229,nativeVirtualKeyCode:229});
        await cdp.send("Input.insertText",{text:"선형"});
        await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
        await dialog.waitFor(); assert.equal(new URL(page.url()).pathname,"/");assert.equal(await input.inputValue(),"선형");await dialog.locator("[data-quick-search-result]").first().waitFor();
        await dialog.getByRole("button",{name:"검색 닫기"}).click();await dialog.waitFor({state:"hidden"});
        await page.waitForFunction(()=>document.activeElement?.matches(".spotlight-slide.is-active .primary-action"));
        await cdp.detach();
      });
      await run(width+"/Escape 정상 복귀",async()=>{
        await page.keyboard.press("Control+k");await dialog.waitFor();await page.keyboard.press("Escape");
        await dialog.waitFor({state:"hidden"});await page.waitForFunction(()=>document.activeElement?.matches(".spotlight-slide.is-active .primary-action"));
      });
      if(process.env.OPENBOUND_INTERFACE_CORE_ONLY)continue;
      await run(width+"/문서 실제 소제목으로 이동",async()=>{
        await route("/privacy"); const nav=page.getByRole("navigation",{name:"이 문서의 내용"});
        await nav.locator("summary").focus();await page.keyboard.press("Enter");const link=nav.locator('a[href="#external-media"]');await link.focus();await page.keyboard.press("Enter");
        await page.waitForFunction(()=>location.hash==="#external-media"&&document.activeElement?.id==="external-media");
      });
      await run(width+"/복구 화면에서 검색으로 이동",async()=>{
        await route("/ux-check-missing");const action=page.locator(".catalog-empty-actions").locator("a,button").first();
        assert.equal(await action.getAttribute("href"),"/search");await action.click();await page.waitForURL("**/search");await page.locator("main input[type=search]").waitFor();
      });
      await run(width+"/하단 학습 복귀",async()=>{
        await route("/about");await page.getByRole("navigation",{name:"학습 바로가기"}).getByRole("link",{name:"내 학습"}).click();await page.waitForURL("**/my-learning");await page.locator("main h1").waitFor();
      });
      await run(width+"/짧은 창 모달 키보드 스크롤",async()=>{
        await page.setViewportSize({width,height:480});await route("/");await opener.focus();await page.keyboard.press("Control+k");await dialog.waitFor();const close=dialog.getByRole("button",{name:"검색 닫기"});await close.focus();await page.keyboard.press("Shift+Tab");
        assert(await dialog.evaluate(e=>e.contains(document.activeElement)&&document.activeElement!==e));const rect=await dialog.boundingBox();assert(rect&&rect.height<=480&&rect.y>=-2);
        await page.keyboard.press("Escape");await page.waitForFunction(()=>document.activeElement?.matches(".spotlight-slide.is-active .primary-action"));
      });
      await run(width+"/강제 대비·감소 모션",async()=>{
        await page.emulateMedia({forcedColors:"active",reducedMotion:"reduce"});await route("/privacy");
        assert.equal(await page.locator(".trust-navigation [aria-current=page]").evaluate(e=>getComputedStyle(e).outlineStyle),"solid");
        assert.equal(await page.locator(".document-outline").evaluate(e=>getComputedStyle(e).scrollBehavior),"auto");
      });
    } finally {
      // Leave the development event stream before draining the temporary profile.
      if (!page.isClosed()) {
        await page.goto("about:blank",{waitUntil:"commit",timeout:4000}).catch(()=>{});
        await page.close({runBeforeUnload:false});
      }
      await ctx.unrouteAll({behavior:"ignoreErrors"});
      await ctx.close();
    }
  }
} finally { await browser.close(); }
console.log(verified.length+" interface checks passed.");
