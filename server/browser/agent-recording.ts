import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import type { StepContext } from "../browser-steps.ts";
import type { StepRecord } from "../browser-evidence.ts";
import { TestRunEvidence, testRunStatus, type TestRunManifest, type TestRunStep } from "./test-run-evidence.ts";

const exec = promisify(execFile);
const MAX_MS = 120_000;
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_FRAMES = 240;

export async function checkRecordingEncoder(): Promise<void> {
  await exec("ffmpeg", ["-version"], { timeout: 5000, windowsHide: true });
}

export class AgentRecording {
  readonly id = `testrun-${randomUUID()}`;
  readonly startedAt = Date.now();
  readonly #startedMonotonic = performance.now();
  readonly origins: ReadonlySet<string>;
  readonly owner: StepContext;
  readonly tabId: string;
  readonly evidence: TestRunEvidence;
  readonly #steps: { record: StepRecord; timeMs: number }[] = [];
  readonly #frames: { name: string; at: number }[] = [];
  readonly #dir: string;
  #bytes = 0;
  #consecutiveFailures = 0;
  #manifest: TestRunManifest;
  #finish: Promise<void> | undefined;
  #dispose: () => void = () => {};

  constructor(owner: StepContext, origins: string[], tabId: string, evidence: TestRunEvidence, caseIds?: string[]) {
    this.owner = owner;
    this.tabId = tabId;
    this.evidence = evidence;
    this.origins = new Set(origins);
    this.#dir = mkdtempSync(join(tmpdir(), "omb-browser-recording-"));
    this.#manifest = {v:1,testRunId:this.id,threadId:owner.threadId,botId:owner.botId,generations:[owner.generation],origins,...(caseIds ? {caseIds:[...new Set(caseIds)]} : {}),startedAt:this.startedAt,endedAt:null,
      state:"recording",outcome:null,reason:null,frames:0,durationMs:0,checkpoints:[],video:null};
  }

  async begin(): Promise<void> {
    try { await this.evidence.start(this.#manifest); }
    catch (error) { rmSync(this.#dir,{recursive:true,force:true}); throw error; }
  }

  matches(owner: StepContext): boolean {
    return this.owner.botId === owner.botId && this.owner.threadId === owner.threadId && this.owner.generation === owner.generation;
  }

  get active(): boolean { return this.#manifest.state === "recording"; }
  get expired(): boolean { return performance.now() - this.#startedMonotonic >= MAX_MS || this.#frames.length >= MAX_FRAMES || this.#bytes >= MAX_BYTES; }

  disposeWith(dispose: () => void): void { this.#dispose = dispose; }

  async captureFailed(): Promise<void> {
    if (++this.#consecutiveFailures >= 3) await this.finish("capture failed");
  }

  add(data: Buffer): void {
    if (!this.active || this.expired) return;
    if (this.#bytes + data.length > MAX_BYTES) { void this.finish("recording limit"); return; }
    const name = `frame-${this.#frames.length}.jpg`;
    writeFileSync(join(this.#dir, name), data, { mode: 0o600, flag: "wx" });
    this.#frames.push({ name, at: performance.now() - this.#startedMonotonic });
    this.#bytes += data.length;
    this.#consecutiveFailures = 0;
    this.#manifest.frames = this.#frames.length;
  }

  note(record: StepRecord): void {
    if (this.active && this.#steps.length < 500) this.#steps.push({record,timeMs:performance.now() - this.#startedMonotonic});
  }

  status() { return testRunStatus(this.evidence.store, this.#manifest); }

  finish(reason: string): Promise<void> {
    if (this.#finish) return this.#finish;
    this.#manifest.state = "finalizing";
    this.#manifest.reason = reason;
    this.#manifest.durationMs = performance.now() - this.#startedMonotonic;
    this.#manifest.endedAt = this.startedAt + this.#manifest.durationMs;
    this.#dispose();
    return this.#finish = this.#encode();
  }

  async #encode(): Promise<void> {
    const output = join(this.#dir, "video.webm");
    const manifest = this.#manifest;
    const frames = this.#frames.flatMap((frame, i) => {
      const start = i === 0 ? 0 : frame.at;
      const duration = Math.max(0.001, ((this.#frames[i + 1]?.at ?? manifest.durationMs) - start) / 1000);
      return [`file '${frame.name}'`,`duration ${duration.toFixed(3)}`];
    });
    const steps: TestRunStep[] = this.#steps.map(({record,timeMs}) => ({
      generation:record.generation,step:record.step,at:record.at,kind:String(record.kind ?? "browser_action"),action:String(record.action ?? ""),
      ...(typeof record.caseId === "string" ? {caseId:record.caseId} : {}),
      ...(typeof record.status === "string" ? {status:record.status} : {}),
      ...(typeof record.ok === "boolean" ? {ok:record.ok} : {}),
      ...(typeof record.frameId === "string" ? {frameId:record.frameId} : {}),
      ...(record.image ? {image:record.image,sha256:record.sha256} : {}),
      videoTimeMs:Math.round(timeMs),
    }));
    manifest.checkpoints = steps.filter(step => step.kind === "verification");
    manifest.durationMs = Math.round(manifest.durationMs);
    manifest.outcome = manifest.reason === "agent stopped" ? "COMPLETE" : manifest.reason === "turn released" || manifest.reason === "recording limit" ? "PARTIAL" : "BLOCKED";
    manifest.testOutcome = manifest.outcome !== "COMPLETE" ? "BLOCKED" : manifest.checkpoints.some(step => step.status === "FAIL") ? "FAIL" : manifest.caseIds?.length && manifest.caseIds.every(caseId => manifest.checkpoints.some(step => step.caseId === caseId && step.status === "PASS")) && manifest.checkpoints.every(step => step.status === "PASS") && !steps.some(step => step.ok === false) ? "PASS" : "BLOCKED";
    try {
      if (frames.length) {
        frames.push(`file '${this.#frames.at(-1)!.name}'`);
        writeFileSync(join(this.#dir, "frames.txt"), frames.join("\n") + "\n", {mode: 0o600});
        await exec("ffmpeg", ["-nostdin", "-v", "error", "-protocol_whitelist", "file", "-f", "concat", "-safe", "1", "-i", "frames.txt",
          "-vf", "scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:(ow-iw)/2:(oh-ih)/2,fps=5",
          "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "6", "-b:v", "700k", "-an", "-fs", "50000000", "video.webm"],
          { cwd: this.#dir, timeout: 60_000, windowsHide: true });
      } else if (manifest.outcome === "COMPLETE") throw new Error("No safe frames.");
      const finalized: TestRunManifest = {...manifest,state:"stopped"};
      await this.evidence.finish(finalized, steps, frames.length ? output : undefined);
      this.#manifest = finalized;
    } catch {
      manifest.state = "failed";
      manifest.outcome = "FAILED";
      manifest.testOutcome = "BLOCKED";
      manifest.video = null;
      manifest.error = "Could not finalize the recording (encoder or evidence storage failed).";
      await this.evidence.finish(manifest, steps).catch(() => undefined);
    } finally {
      rmSync(this.#dir, { recursive: true, force: true });
    }
  }
}
