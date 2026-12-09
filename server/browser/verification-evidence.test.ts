import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BrowserEvidence } from "../browser-evidence.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { recordVerification, type CaseRecord } from "./verification-evidence.ts";

const dirs: string[] = [];
afterEach(async()=>{await Promise.all(dirs.splice(0).map(removeTempDir));});
const image = Buffer.from("fixture");
const report: CaseRecord = {caseId:"QA-01",status:"PASS",results:[{index:1,status:"PASS",actual:true}],evidenceStatus:"captured",frameId:createHash("sha256").update(image).digest("hex").slice(0,20),capturedAtMs:50};
const run = {botId:"bot",botName:"Tester",threadId:"thread-1",generation:"run-000001",turnId:()=>"turn",record:true};

function setup() {
  const root=mkdtempSync(join(tmpdir(),"omb-verify-evidence-")); dirs.push(root);
  return new BrowserEvidence({root});
}

describe("native verification evidence",()=>{
  it("stores the original frame and result by conversation and run, with existing quotas and export routes",async()=>{
    const store=setup();
    const one=await recordVerification(store,run,report,image);
    expect(one).toMatchObject({caseId:"QA-01",runId:run.generation,status:"PASS",image:expect.stringMatching(/\.png$/)});
    const file=store.imageFile(run.threadId,run.generation,one!.image!);
    expect(file).not.toBeNull(); expect(readFileSync(file!)).toEqual(image);
    // Windows reports writable files as 0666; POSIX mode bits do not describe its ACLs.
    if (process.platform !== "win32") expect(statSync(file!).mode&0o777).toBe(0o600);
    const two=await recordVerification(store,run,{...report,caseId:"QA-02"},image);
    expect(two?.sameAsStep).toBe(one!.step);
    const reopened=new BrowserEvidence({root:store.root});
    const steps=reopened.list(run.threadId,{generation:run.generation}).steps;
    expect(steps.map(step=>step.caseId)).toEqual(["QA-01","QA-02"]);
    expect(steps.every(step=>step.imageUrl?.includes(run.threadId))).toBe(true);
    expect(reopened.list("other").steps).toEqual([]);
    reopened.removeThread(run.threadId);
    expect(existsSync(join(store.root,run.threadId))).toBe(false);
  });
  it("does not write when recording is off and reports failure independent of missing image",async()=>{
    const store=setup();
    expect(await recordVerification(store,{...run,record:false},report,image)).toBeNull();
    expect(store.list(run.threadId).steps).toEqual([]);
    const kept=await recordVerification(store,run,{...report,status:"FAIL",frameId:undefined,evidenceStatus:"capture failed"});
    expect(kept).toMatchObject({status:"FAIL",image:null,imageSkipped:"capture failed"});
  });
  it("rejects a mismatched source frame without changing the assertion result", async () => {
    const kept = await recordVerification(setup(), run, report, Buffer.from("wrong"));
    expect(kept).toMatchObject({ status: "PASS", image: null, imageSkipped: "frame-mismatch" });
  });
  it("keeps the case when its image exceeds the quota",async()=>{
    const store=setup();
    const oversized=Buffer.alloc(1_500_001);
    const kept=await recordVerification(store,run,{...report,frameId:createHash("sha256").update(oversized).digest("hex").slice(0,20)},oversized);
    expect(kept).toMatchObject({status:"PASS",image:null,imageSkipped:"too-large"});
  });
});
