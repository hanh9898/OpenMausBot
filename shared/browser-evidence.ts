export type AssertionResult = { index: number; status: "PASS" | "FAIL" | "ERROR"; actual: string | number | boolean };

/** The existing browser evidence response, including older steps without a kind. */
export interface EvidenceStep {
  step: number;
  at: number;
  generation: string;
  kind?: "run_start" | "run_end" | "browser_action" | "verification";
  action?: string;
  caseId?: string;
  status?: "PASS" | "FAIL" | "ERROR";
  ok?: boolean;
  imageUrl: string | null;
  imageGone?: "evicted";
  imageSkipped?: string | null;
  frameId?: string;
  results?: AssertionResult[];
}

export interface EvidencePage {
  steps: EvidenceStep[];
  nextAfter: number | null;
}

export type CaseRecord = {
  caseId: string;
  status: "PASS" | "FAIL" | "ERROR";
  results: AssertionResult[];
  evidenceStatus: string;
  frameId?: string;
  capturedAtMs?: number;
};

/** A checkpoint in the durable journal, not an encoded video frame. */
export type EvidenceReference = { runId: string; recordedStep: number };
export type RecordingRun = { threadId: string; runId: string };
