import { describe, expect, it } from "vitest";
import { evidenceImagePath, evidencePath, groupEvidence, type EvidenceStep } from "./evidence-review";

const step: EvidenceStep = { step: 1, at: 0, generation: "run-123456", kind: "verification", caseId: "QA-1", status: "PASS", imageUrl: "/api/threads/thread-1/evidence/run-123456/step-000001.png" };
describe("conversation evidence review", () => {
  it("groups checkpoints by generation and preserves step order", () => {
    const next = { ...step, step: 2, generation: "run-654321" };
    expect(groupEvidence([step, next, { ...step, step: 3 }])).toEqual([
      { generation: step.generation, steps: [step, { ...step, step: 3 }] },
      { generation: next.generation, steps: [next] },
    ]);
  });
  it("fetches bounded pages and restricts image requests to the current conversation and run", () => {
    expect(evidencePath("thread-1", 100)).toBe("/api/threads/thread-1/evidence?limit=100&after=100");
    expect(evidenceImagePath("thread-1", step)).toBe(step.imageUrl);
    expect(evidenceImagePath("other", step)).toBeNull();
    expect(evidenceImagePath("thread-1", { ...step, generation: "run-654321" })).toBeNull();
    expect(evidenceImagePath("thread-1", { ...step, imageUrl: step.imageUrl + "?x=1" })).toBeNull();
    expect(evidenceImagePath("thread-1", { ...step, imageUrl: "https://example.com/step-000001.png" })).toBeNull();
  });
});
