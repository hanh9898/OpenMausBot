import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BrowserEvidence } from "../browser-evidence.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { hostTimeout } from "../testing/host-timeout.ts";
import { CHROME } from "./cdp/testing/real-chrome.ts";
import { startService } from "./testing/real-service.ts";

(CHROME && process.env.OMB_PUBLIC_RECORDING_E2E === "1" ? describe : describe.skip)("public Google to Shopee recording", () => {
  it("attempts the public search without solving sign-in or human checks", async () => {
    const root = mkdtempSync(join(tmpdir(), "omb-public-recording-"));
    const real = await startService({ evidence: new BrowserEvidence({root:join(root,"journal")}), screen: {width:1280,height:800,deviceScaleFactor:1} });
    const target = { session:"bot-public-fixture", key:"bot:public-fixture" };
    const owner = { botId:"public-fixture",botName:"Public fixture",threadId:"public-fixture-thread",generation:"public-fixture-run",turnId:()=>"fixture",record:true };
    const trace: unknown[] = [];
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await real.service.agentRpc(target,"tools/call",{name,arguments:args},undefined,owner.botId,owner) as Awaited<ReturnType<typeof real.call>>;
      const text = real.text(result);
      const safeText = text.replace(/https?:\/\/[^\s<>"']+/g, value => {
        const url = URL.parse(value);
        if (!url) return value;
        const query = url.searchParams.get("q");
        return url.origin + url.pathname + (query === "shopee" ? "?q=shopee" : "");
      });
      trace.push({name,args,error:result.isError === true,text:safeText});
      return {text,error:result.isError === true};
    };
    const record = async (action: string, origins?: string[]) => {
      const result = await call("agent_browser_recording",{action,...(origins ? {origins,caseIds:["google-search","shopee-landing"]} : {})});
      try { return JSON.parse(result.text.split("\n")[0]!); } catch { return {state:"failed",error:result.text}; }
    };
    let outcome = "BLOCKED";
    let reason = "Unknown public page state";
    let started = false;
    try {
      const opened = await call("agent_browser_open",{url:"https://www.google.com/"});
      if (opened.error || /human check|captcha|sign.in required/i.test(opened.text)) { reason = "Google did not open normally or required human control"; return; }
      const start = await record("start",["https://www.google.com","https://shopee.vn","https://www.shopee.vn"]);
      if (start.state !== "recording") { reason = start.reason ?? start.error ?? "Recorder refused the page"; return; }
      started = true;
      if (!await real.peek(target, "Boolean(document.querySelector('textarea[name=q],input[name=q]'))")) { reason = "Google did not show the search field"; return; }
      const filled = await call("agent_browser_fill",{selector:"textarea[name=q],input[name=q]",text:"shopee",submit:true});
      if (filled.error || /human check|captcha/i.test(filled.text) || (await record("status")).state !== "recording") { reason = "Google search blocked or recorder stopped"; return; }
      const search = await call("agent_browser_verify",{caseId:"google-search",assertions:[{check:"url_contains",expected:"/search"}],timeoutMs:3000});
      if (search.error || !search.text.includes('"status":"PASS"')) { reason = "Search results not verified"; return; }
      const snapshot = await call("agent_browser_snapshot",{});
      if (snapshot.error || /human check|captcha/i.test(snapshot.text)) { reason = "Search results required human control"; return; }
      const href = await real.peek<string|null>(target, "Array.from(document.querySelectorAll('a[href]')).find(a => a.querySelector('h3') && ['https://shopee.vn','https://www.shopee.vn'].includes(new URL(a.href).origin))?.getAttribute('href') ?? null");
      if ((await record("status")).state !== "recording") { reason = "Recorder stopped after Google search"; return; }
      const clicked = href
        ? await call("agent_browser_click",{selector:`a[href=${JSON.stringify(href)}]:has(h3)`})
        : await call("agent_browser_navigate",{url:"https://shopee.vn/"});
      if (clicked.error || /human check|captcha|access denied|403|429/i.test(clicked.text) || (await record("status")).state !== "recording") { reason = "Shopee required human control or navigation left the scope"; return; }
      const visible = await call("agent_browser_snapshot",{});
      if (visible.error || /human check|captcha|access denied|403|429/i.test(visible.text)) { reason = "Shopee landing blocked"; return; }
      const landing = await call("agent_browser_verify",{caseId:"shopee-landing",assertions:[{check:"url_contains",expected:"shopee.vn"}],timeoutMs:3000});
      if (landing.error || !landing.text.includes('"status":"PASS"') || !["https://shopee.vn","https://www.shopee.vn"].includes(await real.peek<string>(target,"location.origin"))) { reason = "Shopee landing not verified"; return; }
      outcome = "PASS"; reason = "Search and landing verified";
    } catch (error) {
      outcome = "FAIL";
      reason = String(error);
    } finally {
      const stopped = started ? await record("stop") : null;
      if (outcome === "PASS" && stopped?.outcome !== "COMPLETE") { outcome = "BLOCKED"; reason = "Video did not finalize as complete"; }
      const out = process.env.OMB_RECORDING_TEST_OUTPUT;
      if (out) {
        mkdirSync(out,{recursive:true});
        if (stopped?.path) copyFileSync(stopped.path,join(out,"public-google-shopee.webm"));
        writeFileSync(join(out,"public-google-shopee.json"),JSON.stringify({outcome,reason,stopped,trace},null,2));
      }
      console.log("PUBLIC RECORDING",JSON.stringify({outcome,reason,stopped}));
      await real.close();
      await removeTempDir(root);
      expect(["PASS","BLOCKED"]).toContain(outcome);
    }
  },hostTimeout(180_000));
});
