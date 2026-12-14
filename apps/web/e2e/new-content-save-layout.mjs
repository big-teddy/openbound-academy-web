import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.OPENBOUND_INTERFACE_ORIGIN ?? "http://127.0.0.1:44381");
assert.ok(origin.protocol === "http:" && ["localhost","127.0.0.1","[::1]"].includes(origin.hostname)
  && !origin.username && !origin.password, "Use a credential-free loopback fixture server");
const browser = await chromium.launch({channel:"chrome",args:["--disable-background-networking"]});
const diagnose = process.env.OPENBOUND_DIAGNOSE === "1";
const evidence = process.env.OPENBOUND_SAVE_EVIDENCE_DIR;

function checkInvariant(before, after, label) {
  const changes = Object.entries(before).flatMap(([name,n]) =>
    Math.abs(n-after[name]) > 1 ? [name+": "+n.toFixed(1)+" → "+after[name].toFixed(1)] : []);
  console.log(label+": "+(changes.length ? changes.join(", ") : "geometry unchanged"));
  if (!diagnose) assert.deepEqual(changes, [], label);
}

try {
  for (const [width,theme] of [[320,"dark"],[390,"light"],[820,"dark"],[1440,"dark"],[1440,"light"]]) {
    const context = await browser.newContext({viewport:{width,height:900},colorScheme:theme,locale:"ko-KR",reducedMotion:"reduce",serviceWorkers:"block"});
    await context.addCookies([{name:"openbound-theme",value:theme,url:origin.origin}]);
    await context.route(url=>url.origin!==origin.origin,r=>r.abort());
    await context.route(url=>url.origin===origin.origin&&url.pathname.startsWith("/api/"),r=>["GET","HEAD"].includes(r.request().method()) ? r.continue() : r.abort());
    const page = await context.newPage(), errors=[];
    page.setDefaultTimeout(8000);
    page.on("pageerror", error=>errors.push(error.message));
    try {
      const res=await page.goto(new URL("/new",origin).href,{waitUntil:"domcontentloaded",timeout:25000});
      assert.equal(res?.ok(),true);
      const main=page.locator("main");
      await main.getByRole("heading",{name:"새 콘텐츠",exact:true}).waitFor();
      await page.waitForFunction(t=>document.documentElement.dataset.theme===t,theme);
      const launcher = main.locator(".new-updated-header").getByRole("link",{name:"저장한 강의",exact:true});
      if(!diagnose) await launcher.waitFor();
      if(!diagnose) assert.match(
        (await main.locator(".new-content-card.is-featured .new-content-runtime").innerText()).trim(),
        /^영상 /, "runtime rendered on its own line must not start with a separator",
      );
      for(const [variant, css] of [["featured",".is-featured"],["poster",".is-poster"]]) {
        const card=main.locator(".new-content-card"+css).first(), key=await card.getAttribute("id");
        const save=card.locator(".new-content-save");
        const capture=()=>card.evaluate(el=>{
          const rect=s=>el.querySelector(s)?.getBoundingClientRect(), box=el.getBoundingClientRect(),
            action=rect(".new-content-cta, .new-content-poster"), button=rect(".new-content-save"),
            following=document.querySelector(".new-content-context")?.getBoundingClientRect();
          return {height:box.height,w:box.width,actionX:action.left-box.left,actionY:action.top-box.top,
            buttonX:button.left-box.left,buttonY:button.top-box.top,followingY:following.top+window.scrollY};
        });
        await save.waitFor();
        await page.waitForFunction(id=>document.getElementById(id)?.querySelector("button.new-content-save")?.disabled===false,key);
        await page.evaluate(async()=>{await document.fonts.ready;});
        await save.focus();
        const before=await capture();
        if (evidence && variant==="featured" && width===320) await card.screenshot({path:evidence+"/featured-320-"+(diagnose?"before":"after")+"-unsaved.png",style:"nextjs-portal{visibility:hidden!important}"});
        const pressedStart=await save.getAttribute("aria-pressed");
        const pressed=pressedStart==="true"?"false":"true";
        await page.keyboard.press("Enter");
        await page.waitForFunction(({id,pressed})=>document.getElementById(id)?.querySelector("button.new-content-save")?.getAttribute("aria-pressed")===pressed,{id:key,pressed});
        const after=await capture();
        checkInvariant(before,after,width+"/"+theme+"/"+variant+" save");
        assert.ok(await save.evaluate(b=>document.activeElement===b),"save focus must remain");
        const notice=page.getByRole("status").filter({hasText:/이 기기의 내 학습에 저장했습니다|저장 목록에서 제거했습니다/});
        await notice.waitFor();
        if (evidence && variant==="featured" && width===320) await card.screenshot({path:evidence+"/featured-320-"+(diagnose?"before":"after")+"-saved.png",style:"nextjs-portal{visibility:hidden!important}"});
        await page.keyboard.press("Enter");
        await page.waitForFunction(({id,pressed})=>document.getElementById(id)?.querySelector("button.new-content-save")?.getAttribute("aria-pressed")===pressed,{id:key,pressed:pressedStart});
        checkInvariant(before,await capture(),width+"/"+theme+"/"+variant+" remove");
        assert.ok(await save.evaluate(b=>document.activeElement===b),"undo focus must remain");
        assert.ok(await card.evaluate(el=>el.querySelectorAll('img[data-thumbnail-kind="youtube-original"]').length===0 ||
          [...el.querySelectorAll('img[data-thumbnail-kind="youtube-original"]')].every(img=>getComputedStyle(img).objectFit==="contain")));
      }
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"no horizontal overflow");
      if(!diagnose) {
        await launcher.click();
        await page.waitForURL(url=>url.pathname==="/my-learning"&&url.searchParams.get("tab")==="saved");
        await page.getByRole("heading",{name:"내 학습",exact:true}).first().waitFor();
      }
      assert.deepEqual(errors, []);
    } finally {
      if (!page.isClosed()) {
        await page.goto("about:blank",{waitUntil:"commit",timeout:4000}).catch(()=>{});
        await page.close({runBeforeUnload:false});
      }
      await context.unrouteAll({behavior:"ignoreErrors"});
      await context.close();
    }
  }
} finally {await browser.close();}
