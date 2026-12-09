import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BrowserEvidence } from "../browser-evidence.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { hostTimeout } from "../testing/host-timeout.ts";
import { FixtureServer } from "./cdp/testing/fixtures.ts";
import { CHROME } from "./cdp/testing/real-chrome.ts";
import { readTestRun, testRunAttachmentRoot, testRunFile } from "./test-run-evidence.ts";
import { startService } from "./testing/real-service.ts";

(CHROME ? describe : describe.skip)("agent-controlled video on real Chrome", () => {
  it("records several real page changes, links verification to the run and finalizes a playable file", async () => {
    const root = mkdtempSync(join(tmpdir(), "omb-agent-recording-"));
    const fx = await FixtureServer.start();
    const shop = await FixtureServer.start();
    const evidence = new BrowserEvidence({ root: join(root, "evidence") });
    let allowed = true;
    const real = await startService({ evidence, recordingAllowed: () => allowed, screen: {width: 1024,height: 768,deviceScaleFactor: 1} });
    const target = { session: "bot-fixture", key: "bot:fixture" };
    const run = { botId: "fixture", botName: "Fixture", threadId: "recording-thread", generation: "fixture-generation", turnId: () => "fixture-turn", record: true };
    const trace: unknown[] = [];
    const call = async (name: string, args: Record<string, unknown>, owner = run) => {
      const result = await real.service.agentRpc(target, "tools/call", { name, arguments: args }, undefined, owner.botId, owner) as Awaited<ReturnType<typeof real.call>>;
      trace.push({ name, args, result });
      return result;
    };
    const record = async (action: string, origins?: string[], owner = run) => {
      const result = await call("agent_browser_recording", {action, ...(origins ? { origins,caseIds:["search","first","second","landing"] } : {})}, owner);
      expect(result.isError, real.text(result)).toBeUndefined();
      return JSON.parse(result.content[0]!.text!);
    };
    const shopUrl = shop.page("/shop", '<!doctype html><h1 id="shop">Shopee fixture</h1>');
    const url = fx.page("/recording", '<!doctype html><style>body{font:40px sans-serif;background:#eee}button{font:40px sans-serif;padding:20px}#status{padding:40px;background:#ccc}</style><input id="query"><button id="search" onclick="statusBox.textContent=\'Search results\'">Search</button><button id="first" onclick="statusBox.textContent=\'First completed\';statusBox.style.background=\'#48c\'">First</button><button id="second" onclick="statusBox.textContent=\'Second completed\';statusBox.style.background=\'#9d4\'">Second</button><div id="status">Ready</div><script>const statusBox=document.querySelector("#status")</script>');
    try {
      expect((await call("agent_browser_open", {url})).isError).toBeUndefined();
      const origin = new URL(url).origin;
      const origins = [origin, new URL(shopUrl).origin];
      const denied = await call("agent_browser_recording", {action:"start", origins:[origin]}, {...run, record:false});
      expect(denied.isError).toBe(true);
      const start = await record("start", origins);
      expect(start).toMatchObject({state:"recording", frames:1});
      expect(await record("start", origins)).toMatchObject({recordingId:start.recordingId});
      const framesBefore = (await record("status")).frames;
      const motionAt = (Date.now() - start.startedAt) / 1000;
      const motion = await call("agent_browser_eval", { script: "new Promise(resolve => { let tick = 0; const timer = setInterval(() => { document.body.style.background = ++tick % 2 ? '#f00' : '#00f'; }, 180); setTimeout(() => { clearInterval(timer); resolve('motion complete'); }, 3000); })" });
      expect(motion.isError, real.text(motion)).toBeUndefined();
      expect((await record("status")).frames - framesBefore).toBeGreaterThanOrEqual(3);
      expect((await call("agent_browser_fill", {selector:"#query",text:"shopee"})).isError).toBeUndefined();
      expect((await call("agent_browser_click", {selector:"#search"})).isError).toBeUndefined();
      const search = await call("agent_browser_verify", {caseId:"search",assertions:[{selector:"#status",check:"text",expected:"Search results"},{selector:"#query",check:"value",expected:"shopee"}],timeoutMs:800});
      expect(JSON.parse(search.content[0]!.text!)).toMatchObject({status:"PASS",recordedStep:expect.any(Number)});
      for (const [selector, expected] of [["#first", "First completed"], ["#second", "Second completed"]]) {
        expect((await call("agent_browser_click", {selector})).isError).toBeUndefined();
        expect(await real.peek(target, "document.querySelector('#status').textContent")).toBe(expected);
        const verification = await call("agent_browser_verify", {caseId:selector.slice(1), assertions:[{selector:"#status",check:"text",expected}],timeoutMs:800});
        expect(JSON.parse(verification.content[0]!.text!)).toMatchObject({status:"PASS",runId:run.generation,recordedStep:expect.any(Number)});
        expect(await record("status")).toMatchObject({state:"recording"});
      }
      expect(await real.peek(target, "location.href")).toBe(url);
      expect((await call("agent_browser_navigate",{url:shopUrl})).isError).toBeUndefined();
      const landing = await call("agent_browser_verify",{caseId:"landing",assertions:[{selector:"#shop",check:"text",expected:"Shopee fixture"}],timeoutMs:800});
      expect(JSON.parse(landing.content[0]!.text!)).toMatchObject({status:"PASS",recordedStep:expect.any(Number)});
      const stopped = await record("stop");
      expect(stopped).toMatchObject({state:"stopped",reason:"agent stopped",recordingId:start.recordingId,frames:expect.any(Number)});
      expect(stopped.frames).toBeGreaterThanOrEqual(10);
      expect(stopped.checkpoints.map((checkpoint: {caseId:string}) => checkpoint.caseId)).toEqual(["search","first","second","landing"]);
      expect(stopped.outcome).toBe("COMPLETE");
      expect(stopped.testOutcome).toBe("PASS");
      expect(stopped.testRunId).not.toBe(run.generation);
      expect(readTestRun(evidence.root,run.threadId,stopped.testRunId)).toMatchObject({state:"stopped",testRunId:stopped.testRunId,generations:[run.generation],video:{bytes:stopped.bytes}});
      expect(testRunFile(evidence.root,run.threadId,stopped.testRunId,"recording.webm")).toBe(stopped.path);
      expect(testRunAttachmentRoot(evidence.root,run.threadId,run.botId,stopped.path)).not.toBeNull();
      expect(testRunAttachmentRoot(evidence.root,"another",run.botId,stopped.path)).toBeNull();
      expect(testRunAttachmentRoot(evidence.root,run.threadId,"another",stopped.path)).toBeNull();
      expect(await record("stop")).toEqual(stopped);
      expect(await record("status", undefined, {...run,generation:"other"})).toEqual({state:"idle"});
      const historical = await call("agent_browser_recording",{action:"status",testRunId:stopped.testRunId},{...run,generation:"other"});
      expect(JSON.parse(historical.content[0]!.text!)).toMatchObject({state:"stopped",testRunId:stopped.testRunId});
      expect(existsSync(stopped.path)).toBe(true);
      expect(readFileSync(stopped.path).subarray(0,4).toString("hex")).toBe("1a45dfa3");
      const probe = JSON.parse(execFileSync("ffprobe", ["-v","error","-show_streams","-show_format","-of","json",stopped.path],{encoding:"utf8",timeout:20000}));
      expect(probe.streams[0]).toMatchObject({codec_name:"vp9",width:960,height:540});
      expect(Number(probe.format.duration)).toBeGreaterThan(0.5);
      expect(Math.abs(Number(probe.format.duration) * 1000 - (stopped.endedAt - stopped.startedAt))).toBeLessThan(600);
      execFileSync("ffmpeg", ["-v","error","-i",stopped.path,"-f","null","-"],{timeout:20000});
      const motionFrames = execFileSync("ffmpeg", ["-v","error","-ss",String(motionAt + 0.5),"-i",stopped.path,"-t","2","-f","framemd5","-"], {encoding:"utf8",timeout:20000});
      const frameHashes = motionFrames.split("\n").filter(line => line && !line.startsWith("#")).map(line => line.split(",").at(-1)!.trim());
      expect(new Set(frameHashes).size).toBeGreaterThanOrEqual(2);
      const output = process.env.OMB_RECORDING_TEST_OUTPUT;
      if (output) {
        mkdirSync(output,{recursive:true});
        copyFileSync(stopped.path,join(output,"agent-recording.webm"));
        const runDir = join(output,stopped.testRunId);
        mkdirSync(join(runDir,"images"),{recursive:true});
        for (const name of ["manifest.json","steps.jsonl","images/references.json","recording.webm"]) copyFileSync(testRunFile(evidence.root,run.threadId,stopped.testRunId,name)!,join(runDir,name));
        const journal = evidence.list(run.threadId);
        for (const step of journal.steps.filter(step => step.kind === "verification")) {
          expect(step.image).toBeTruthy();
          const source = join(evidence.root, run.threadId, run.generation, step.image!);
          expect(createHash("sha256").update(readFileSync(source)).digest("hex")).toBe(step.sha256);
          copyFileSync(source, join(output, step.image!));
        }
        writeFileSync(join(output,"agent-recording.json"),JSON.stringify({outcome:"PASS",trace,probe,journal},null,2));
      }
      const second = await record("start", origins);
      expect(second.recordingId).not.toBe(start.recordingId);
      const blockedUrl = shop.page("/sensitive-form", '<!doctype html><input type="password" value="fixture-only">');
      await call("agent_browser_navigate",{url:blockedUrl});
      expect(await record("status")).toMatchObject({state:"stopped",outcome:"BLOCKED",reason:"authentication or navigation"});
      expect((await call("agent_browser_navigate",{url:shopUrl})).isError).toBeUndefined();
      await record("start", origins);
      const captchaUrl = shop.page("/verify/captcha", "<h1>Human check fixture</h1>");
      await call("agent_browser_navigate",{url:captchaUrl});
      expect(await record("stop")).toMatchObject({state:"stopped",outcome:"BLOCKED",reason:"human check",testOutcome:"BLOCKED"});
      expect((await call("agent_browser_navigate",{url:shopUrl})).isError).toBeUndefined();
      await record("start", origins);
      const profile = real.service.profile(target);
      await profile.control.take("fixture-person");
      const taken = await record("stop");
      expect(taken).toMatchObject({state:"stopped",outcome:"BLOCKED",reason:"control changed"});
      await profile.control.release("fixture-person", async () => true);
      await record("start", origins);
      allowed = false;
      await real.service.finishEvidenceRun(run);
      expect(await record("status")).toMatchObject({state:"stopped",reason:"turn released"});
      expect((await call("agent_browser_recording",{action:"start",origins:[origin]})).isError).toBe(true);
    } finally {
      await real.close();
      await fx.close();
      await shop.close();
      await removeTempDir(root);
    }
  }, hostTimeout(180_000));
});
