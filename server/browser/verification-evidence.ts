import { createHash } from "node:crypto";
import { writeFileSync, unlinkSync } from "node:fs";
import type { BrowserEvidence, StepRecord } from "../browser-evidence.ts";
import type { StepContext } from "../browser-steps.ts";
import type { AssertionResult } from "./verify.ts";

export type CaseRecord = {
  caseId: string;
  status: "PASS" | "FAIL" | "ERROR";
  results: AssertionResult[];
  evidenceStatus: string;
  frameId?: string;
  capturedAtMs?: number;
};

export async function recordVerification(store: BrowserEvidence, run: StepContext, report: CaseRecord, png?: Buffer): Promise<StepRecord | null> {
  if (!run.record || !store.accepts(run.threadId)) return null;
  const step = store.nextStep();
  let path: string | null = null;
  let imageSkipped: string | undefined;
  if (png && report.frameId && createHash("sha256").update(png).digest("hex").slice(0, 20) === report.frameId) {
    const target = store.imageTarget(run.threadId, run.generation, step, "png");
    if ("path" in target) {
      try { writeFileSync(target.path, png, { mode: 0o600 }); path = target.path; }
      catch { try { unlinkSync(target.path); } catch {} imageSkipped = "capture-failed"; }
    } else imageSkipped = target.skipped;
  } else imageSkipped = png ? "frame-mismatch" : report.evidenceStatus;
  try {
    return await store.commit({
      v: 1, kind: "verification", action: "verify", step, at: Date.now(), threadId: run.threadId,
      generation: run.generation, turnId: run.turnId(), botId: run.botId, runId: run.generation,
      caseId: report.caseId, status: report.status, results: report.results, evidenceStatus: report.evidenceStatus,
      ...(report.frameId ? { frameId: report.frameId, capturedAtMs: report.capturedAtMs } : {}),
      image: null, ...(imageSkipped ? { imageSkipped } : {}),
    }, path);
  } catch {
    if (path) { try { unlinkSync(path); } catch {} }
    return null;
  }
}
