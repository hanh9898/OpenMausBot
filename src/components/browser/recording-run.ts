import type { EvidenceReference, RecordingRun } from "../../../shared/browser-evidence";
import type { PreviewStreamControl } from "@/lib/browser-stream-client";

const ID = /^[\w-]{1,128}$/u;

export function recordingRunFor(value: unknown, threadId: string | undefined): RecordingRun | null {
  if (!value || typeof value !== "object" || !threadId) return null;
  const candidate = value as Partial<RecordingRun>;
  return candidate.threadId === threadId && typeof candidate.runId === "string" && ID.test(candidate.runId)
    ? { threadId, runId: candidate.runId } : null;
}

export function recordingReference(value: unknown, run: RecordingRun | null): EvidenceReference | undefined {
  if (!value || typeof value !== "object" || !run) return undefined;
  const candidate = value as Partial<EvidenceReference>;
  if (candidate.runId !== run.runId || !Number.isSafeInteger(candidate.recordedStep) || candidate.recordedStep! < 1) return undefined;
  return { runId: run.runId, recordedStep: candidate.recordedStep! };
}

export function recordingControlAllowed(control: PreviewStreamControl | null): boolean {
  return Boolean(control?.canOperate && !control.dialog && !control.owned && !control.stale && (control.controller === "agent" || control.controller === "unclaimed"));
}

export function recordingOrigin(url: unknown): string | null {
  if (typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : null;
  } catch { return null; }
}
