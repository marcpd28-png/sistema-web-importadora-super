// Run with Playwright and a disposable Chrome for Testing profile. All web traffic is mocked.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const extension = fileURLToPath(new URL("./extension", import.meta.url));
const context = await chromium.launchPersistentContext("", {
  channel: "chromium", headless: true, serviceWorkers: "allow",
  args: ["--host-resolver-rules=MAP * ~NOTFOUND", "--no-proxy-server",
    "--disable-extensions-except=" + extension, "--load-extension=" + extension],
});
const pdf = "%PDF-1.4\nPRUEBA\n%%EOF";
const filename = "Cotizacion-COTW-DEMO.pdf";
const site = "https://tiendavirtualsuper.com";
const href = "/api/admin/quotes/demo/document";
const quote = '<section class="admin-quote-detail"><div class="admin-quote-detail-top"><a href="' + href + '">PDF</a></div>' +
  '<div class="admin-quote-detail-hero"><h1>COTW-DEMO</h1></div><div class="admin-quote-detail-card"><dt>Teléfono</dt><dd>900 000 001</dd></div></section>';
let scenario;
let total = 0;
function chat() {
  const name = scenario === "saved" || scenario === "drawer" ? "Cliente" :
    scenario === "wrong" ? "+51 900 000 002" : "+51 900 000 001";
  return '<div id="main"><header><span dir="auto" title="' + name + '">' + name + '</span></header>' +
    (scenario === "saved" ? '<div data-id="false_51900000001@c.us_msg"></div>' : "") +
    (scenario === "group" ? '<div data-id="true_12345@g.us_msg"></div>' : "") +
    '<footer><button data-icon="plus-rounded">+</button><div role="textbox" contenteditable="true">' +
    (scenario === "draft" ? "Borrador" : scenario === "greeting" ? "Hola, te comparto la cotización COTW-DEMO en PDF." :
      scenario === "another" ? "Hola, te comparto la cotización COTW-OTRA en PDF." : "") + '</div></footer></div>' +
    '<script>const scenario=' + JSON.stringify(scenario) + ';' + `
    window.files=[]; window.sends=0;
    const header=document.querySelector("header span");
    header.onclick=()=>{if(scenario==="drawer")document.body.insertAdjacentHTML("beforeend",'<div data-testid="drawer-right">Cliente <span dir="auto">+51 900 000 001</span></div>')};
    const plus=document.querySelector("footer button");
    if(scenario==="remount") setTimeout(()=>{
      const editor=document.querySelector('footer [role="textbox"]');
      const fresh=editor.cloneNode(true);
      fresh.setAttribute("data-lexical-editor","true");
      editor.replaceWith(fresh);
    },300);
    plus.onclick=()=>{
      if (scenario==="change") header.title="+51 900 000 002";
      if (scenario!=="paste") document.body.insertAdjacentHTML("beforeend",'<input type="file" accept="image/*" hidden><input type="file" accept="*" hidden>');
    };
    async function preview(list){
      for (const file of list) window.files.push([file.name,file.type,await file.text()]);
      if(scenario==="remount"){
        document.body.insertAdjacentHTML("beforeend",'<div role="tab" aria-selected="true" aria-label="Abrir documento, '+list[0].name+', elemento 1 de 1">PDF</div><div role="button" aria-label="Enviar 1 seleccionado" onclick="window.sends++">1</div>');
        return;
      }
      document.body.insertAdjacentHTML("beforeend",'<div role="dialog"><span dir="auto">'+list[0].name+'</span><button aria-label="Enviar" onclick="window.sends++">Enviar</button></div>');
    }
    document.addEventListener("change",event=>{if(event.target.accept==="*")preview(event.target.files)});
    document.addEventListener("paste",event=>preview(event.clipboardData.files));
    </script>`;
}
try {
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin === site && url.pathname === href) return route.fulfill({
      status: scenario === "denied" ? 403 : 200,
      contentType: "application/pdf", headers: { "content-disposition": 'inline; filename="' + filename + '"' },
      body: scenario === "bad" ? "<html>login</html>" : pdf,
    });
    if (url.origin === site && /^\/(admin\/quotes|asesor\/cotizaciones)\/demo/.test(url.pathname)) {
      const ui = process.env.QUOTE_UI;
      const body = ui ? '<style>' + readFileSync(ui + ".css", "utf8") +
        '</style><main id="app" class="admin-shell"></main><script>window.process={env:{}}</script><script src="/test.js"></script>' : quote;
      return route.fulfill({ contentType: "text/html; charset=utf-8", body });
    }
    if (url.origin === site && url.pathname === "/test.js" && process.env.QUOTE_UI)
      return route.fulfill({ contentType: "text/javascript", path: process.env.QUOTE_UI + ".js" });
    if (url.origin === "https://web.whatsapp.com" && url.pathname === "/send") {
      total++;
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: chat() });
    }
    return route.abort();
  });
  const page = context.pages()[0];
  // Chrome may begin an extension-created tab's first navigation before Playwright can
  // intercept it. DNS is disabled. Replay that navigation once routing is attached.
  context.on("page", async tab => {
    const count = total;
    await tab.waitForLoadState("domcontentloaded").catch(() => {});
    if (total === count && !tab.isClosed() && !await tab.locator("#main").count())
      await tab.goto("https://web.whatsapp.com/send?phone=51900000001");
  });
  const button = page.getByRole("button",{name:"Adjuntar en WhatsApp Web"});
  const status = page.locator(".admin-quote-detail-top > small");
  for (scenario of ["ok", "saved", "drawer", "paste", "remount", "wrong", "draft", "greeting", "another", "change", "group", "denied", "bad"]) {
    await page.setViewportSize({width:1600,height:900});
    await page.goto(site + (scenario === "saved" ? "/asesor/cotizaciones/demo" : "/admin/quotes/demo"));
    await page.addStyleTag({content:":root{--font-body:Arial;--font-display:Arial}#app.admin-shell{display:block;padding:16px;width:100%}"});
    await button.waitFor({timeout:5000});
    const before = total;
    if (scenario === "ok" && process.env.QUOTE_UI) await page.screenshot({path:".next/output/playwright/automatic.png",clip:{x:0,y:0,width:1100,height:245}});
    await button.click();
    await page.waitForFunction(()=>!document.querySelector(".admin-quote-detail-top > button")?.disabled,null,{timeout:12000,polling:100}).catch(async error=>{
      console.log(await status.textContent());
      for (const tab of context.pages()) console.log(tab.url(), (await tab.locator("body").innerText()).slice(0,150));
      throw error;
    });
    const text = await status.textContent();
    console.log(scenario,text);
    if (["denied","bad"].includes(scenario)) {
      assert.equal(total,before);
      assert.match(text,/No se pudo/);
      continue;
    }
    assert.equal(total,before+1);
    const target=context.pages().find(t=>t!==page);
    assert.equal(target.url(),"https://web.whatsapp.com/send?phone=51900000001");
    const ok = ["ok","saved","drawer","paste","remount","greeting"].includes(scenario);
    if (scenario === "greeting") assert.equal(await target.locator("footer [role=textbox]").innerText(), "Hola, te comparto la cotización COTW-DEMO en PDF.");
    assert.equal(await target.evaluate(()=>window.sends),0);
    assert.deepEqual(await target.evaluate(()=>window.files),ok?[[filename,"application/pdf",pdf]]:[]);
    if(ok) assert.match(text,/PDF preparado/);
    await target.close();
  }
} finally { await context.close(); }
