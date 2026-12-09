import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { Parser } from "tar";
import { BrowserEvidence, EVIDENCE_LIMITS } from "../browser-evidence.ts";
import { readTestRun, testRunAttachmentRoot, testRunFile, testRunStatus, TestRunEvidence, type TestRunManifest } from "./test-run-evidence.ts";

const dirs: string[] = [];
const id = "testrun-11111111-1111-4111-8111-111111111111";
const threadId = "thread-1";
const generation = "11111111-1111-4111-8111-222222222222";
const manifest = (): TestRunManifest => ({ v:1,testRunId:id,threadId,botId:"fixture",generations:[generation],origins:["http://127.0.0.1:5000"],startedAt:1,endedAt:null,state:"recording",outcome:null,reason:null,frames:0,durationMs:0,checkpoints:[],video:null });
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir,{recursive:true,force:true}); });

function fixture(free=100*1024**3) {
  const root=mkdtempSync(join(tmpdir(),"omb-test-run-")); dirs.push(root);
  const evidence=new BrowserEvidence({root:join(root,"evidence"),statfs:async()=>({bavail:free/4096,bsize:4096})});
  const runs=new TestRunEvidence(evidence);
  const video=join(root,"encoded.webm");
  writeFileSync(video,Buffer.from("synthetic bytes for storage test only"));
  return {root,evidence,runs,video};
}
describe("test run evidence as a separate namespace", () => {
  it("references the original legacy step and image exactly once; exports both layouts and removes the thread", async () => {
    const {evidence,runs,video}=fixture();
    const step=evidence.nextStep();
    const slot=evidence.imageTarget(threadId,generation,step,"png");
    if (!("path" in slot)) throw new Error(slot.skipped);
    writeFileSync(slot.path,"fixture png");
    const legacy=await evidence.commit({v:1,threadId,generation,step,at:1,image:null,kind:"verification",action:"verify"},slot.path);
    const run=manifest();
    await runs.start(run);
    const ref={generation,step,at:1,kind:"verification",action:"verify",caseId:"fixture",status:"PASS",image:legacy.image!,sha256:legacy.sha256,videoTimeMs:500};
    await runs.finish({...run,state:"stopped",outcome:"COMPLETE",reason:"agent stopped",checkpoints:[ref]},[ref],video);
    expect(evidence.list(threadId).steps).toHaveLength(1);
    expect(evidence.list(threadId).steps[0]).toMatchObject({generation,image:legacy.image,sha256:legacy.sha256});
    expect(readTestRun(evidence.root,threadId,id)).toMatchObject({state:"stopped",checkpoints:[ref]});
    const path=testRunFile(evidence.root,threadId,id,"recording.webm")!;
    expect(readFileSync(path)).toEqual(readFileSync(video));
    expect(testRunAttachmentRoot(evidence.root,threadId,"fixture",path)).toBe(join(evidence.root,threadId,id));
    expect(testRunAttachmentRoot(evidence.root,threadId,"other",path)).toBeNull();
    expect(testRunAttachmentRoot(evidence.root,"other","fixture",path)).toBeNull();
    expect(testRunFile(evidence.root,threadId,id,"../recording.webm")).toBeNull();
    const stream=new PassThrough(), chunks:Buffer[]=[];
    stream.on("data",chunk=>chunks.push(chunk));
    await evidence.exportTar(threadId,stream); stream.end();
    const names:string[]=[];
    await new Promise<void>((resolve,reject)=>{
      const parser=new Parser({onReadEntry(entry){names.push(entry.path);entry.resume();}});
      parser.on("end",resolve); parser.on("error",reject); parser.end(Buffer.concat(chunks));
    });
    expect(names.sort()).toEqual(["index.json",`${generation}/${legacy.image}`,`${id}/manifest.json`,`${id}/steps.jsonl`,`${id}/images/references.json`,`${id}/recording.webm`].sort());
    expect(testRunStatus(evidence,readTestRun(evidence.root,threadId,id)!).checkpoints[0]?.imageAvailable).toBe(true);
    rmSync(slot.path);
    expect(testRunStatus(evidence,readTestRun(evidence.root,threadId,id)!).checkpoints[0]?.imageAvailable).toBe(false);
    evidence.removeThread(threadId);
    expect(existsSync(join(evidence.root,threadId))).toBe(false);
  });
  it("counts test run media against the legacy quota and respects disk low and retention",async()=>{
    const low=fixture(512*1024**2);
    await expect(low.runs.start(manifest())).rejects.toThrow(/storage/);
    const {evidence,runs,video}=fixture();
    await runs.start(manifest());
    const legacy=join(evidence.root,threadId,generation);
    mkdirSync(legacy,{recursive:true});
    const slot=evidence.imageTarget(threadId,generation,1);
    if (!("path" in slot)) throw new Error(slot.skipped);
    const {truncateSync}=await import("node:fs");
    truncateSync(slot.path,EVIDENCE_LIMITS.threadBytes-1);
    await expect(runs.finish({...manifest(),state:"stopped",outcome:"COMPLETE"},[],video)).rejects.toThrow(/storage/);
    const dir=join(evidence.root,threadId,id);
    const old=new Date(Date.now()-EVIDENCE_LIMITS.retentionMs-60000);
    utimesSync(join(dir,"steps.jsonl"),old,old);utimesSync(dir,old,old);
    await evidence.sweep();
    expect(existsSync(dir)).toBe(false);
    expect(existsSync(legacy)).toBe(true);
  });
});
