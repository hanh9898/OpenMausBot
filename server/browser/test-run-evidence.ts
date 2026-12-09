import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { writeFileAtomic } from "../atomic.ts";
import type { BrowserEvidence } from "../browser-evidence.ts";

export const TEST_RUN_ID = /^testrun-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const THREAD = /^[\w-]{1,128}$/u;
const FILES = ["manifest.json", "recording.webm", "steps.jsonl", "images/references.json"] as const;
export type TestRunFile = typeof FILES[number];

export interface TestRunStep {
  generation: string;
  step: number;
  at: number;
  kind: string;
  action: string;
  caseId?: string;
  status?: string;
  ok?: boolean;
  frameId?: string;
  image?: string;
  sha256?: string;
  videoTimeMs: number;
}

export interface TestRunManifest {
  v: 1;
  testRunId: string;
  threadId: string;
  botId: string;
  generations: string[];
  origins: string[];
  caseIds?: string[];
  startedAt: number;
  endedAt: number | null;
  state: "recording" | "finalizing" | "stopped" | "failed";
  outcome: "COMPLETE" | "BLOCKED" | "PARTIAL" | "FAILED" | null;
  testOutcome?: "PASS" | "FAIL" | "BLOCKED";
  reason: string | null;
  frames: number;
  durationMs: number;
  checkpoints: TestRunStep[];
  video: { bytes: number; sha256: string } | null;
  error?: string;
}

export function testRunFile(root: string, thread: string, id: string, name: string): string | null {
  if (!THREAD.test(thread) || !TEST_RUN_ID.test(id) || !FILES.includes(name as TestRunFile)) return null;
  try {
    const path = join(realpathSync(root), thread, id, name);
    return lstatSync(path).isFile() && !relative(path, realpathSync(path)) ? path : null;
  } catch { return null; }
}

export function readTestRun(root: string, thread: string, id: string): TestRunManifest | null {
  const path = testRunFile(root, thread, id, "manifest.json");
  if (!path) return null;
  try {
    const run = JSON.parse(readFileSync(path, "utf8")) as TestRunManifest;
    return run.v === 1 && run.threadId === thread && run.testRunId === id ? run : null;
  } catch { return null; }
}

export function testRunStatus(store: BrowserEvidence, run: TestRunManifest) {
  const path = run.video && testRunFile(store.root,run.threadId,run.testRunId,"recording.webm");
  const base = `/api/threads/${run.threadId}/evidence/${run.testRunId}`;
  return {
    ...run, recordingId:run.testRunId, runId:run.testRunId, manifestUrl:`${base}/manifest.json`, videoAvailable:Boolean(path),
    ...(path ? {path,bytes:run.video!.bytes,videoUrl:`${base}/recording.webm`} : {}),
    checkpoints:run.checkpoints.map(step => ({
      ...step,
      imageAvailable:Boolean(step.image && store.imageFile(run.threadId,step.generation,step.image)),
      ...(step.image ? {imageUrl:`/api/threads/${run.threadId}/evidence/${step.generation}/${step.image}`} : {}),
    })),
  };
}

export function testRunAttachmentRoot(root: string, thread: string, botId: string, requested: string): string | null {
  if (!isAbsolute(requested) || basename(requested) !== "recording.webm") return null;
  const id = basename(dirname(requested));
  const manifest = readTestRun(root, thread, id);
  if (!manifest?.video || manifest.botId !== botId || manifest.state !== "stopped") return null;
  const path = testRunFile(root, thread, id, "recording.webm");
  return path && !relative(requested, path) ? dirname(path) : null;
}

export function testRunMedia(root: string, thread: string, id: string): string[] {
  return FILES.filter(name => name !== "steps.jsonl").flatMap(name => {
    const path = testRunFile(root, thread, id, name);
    return path ? [path] : [];
  });
}

export function testRunExport(root: string, thread: string, id: string): Array<[string, string]> {
  return FILES.flatMap(name => {
    const path = testRunFile(root, thread, id, name);
    return path ? [[`${id}/${name}`, path]] : [];
  });
}

const json = (data: unknown) => JSON.stringify(data, null, 2) + "\n";

export class TestRunEvidence {
  readonly store: BrowserEvidence;
  constructor(store: BrowserEvidence) { this.store = store; }

  async start(run: TestRunManifest): Promise<void> {
    const manifest = json(run);
    await this.store.keepTestRun(run.threadId, run.testRunId, Buffer.byteLength(manifest) + 3, 0, () => {
      const parent = join(this.store.root, run.threadId);
      mkdirSync(parent, { recursive:true, mode:0o700 });
      if (relative(join(realpathSync(this.store.root),run.threadId),realpathSync(parent))) throw new Error("Invalid evidence directory.");
      const dir = join(parent, run.testRunId);
      mkdirSync(dir, { mode:0o700 });
      mkdirSync(join(dir,"images"), {mode:0o700});
      writeFileSync(join(dir,"steps.jsonl"), "", {mode:0o600});
      writeFileSync(join(dir,"images","references.json"), "[]\n", {mode:0o600});
      writeFileSync(join(dir,"manifest.json"), manifest, {mode:0o600,flag:"wx"});
    });
  }

  async finish(run: TestRunManifest, steps: TestRunStep[], videoPath?: string): Promise<void> {
    const manifestPath = testRunFile(this.store.root, run.threadId, run.testRunId, "manifest.json");
    if (!manifestPath) throw new Error("Test run no longer exists.");
    const video = videoPath ? readFileSync(videoPath) : null;
    if (video && (!video.length || video.length >= 50_000_000)) throw new Error("Invalid video size.");
    run.video = video ? {bytes:video.length,sha256:createHash("sha256").update(video).digest("hex")} : null;
    const references = json(steps.filter(step => step.image).map(step => ({
      generation:step.generation, step:step.step, image:step.image, sha256:step.sha256,
      imageUrl:`/api/threads/${run.threadId}/evidence/${step.generation}/${step.image}`, videoTimeMs:step.videoTimeMs,
    })));
    const journal = steps.map(step => JSON.stringify(step)).join("\n") + (steps.length ? "\n" : "");
    const manifest = json(run);
    const bytes = Buffer.byteLength(manifest) - statSync(manifestPath).size + Buffer.byteLength(references) - 3 + (video?.length ?? 0);
    await this.store.keepTestRun(run.threadId, run.testRunId, bytes, Buffer.byteLength(journal), () => {
      const dir = join(this.store.root,run.threadId,run.testRunId);
      if (!testRunFile(this.store.root,run.threadId,run.testRunId,"manifest.json") || !testRunFile(this.store.root,run.threadId,run.testRunId,"images/references.json")) throw new Error("Test run was removed.");
      if (video) writeFileSync(join(dir,"recording.webm"),video,{mode:0o600,flag:"wx"});
      writeFileAtomic(join(dir,"steps.jsonl"), journal, {mode:0o600});
      writeFileAtomic(join(dir,"images","references.json"), references, {mode:0o600});
      writeFileAtomic(manifestPath, manifest, {mode:0o600});
    });
  }
}
