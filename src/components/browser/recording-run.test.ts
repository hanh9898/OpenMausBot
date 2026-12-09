import { describe, expect, it } from "vitest";
import { recordingControlAllowed, recordingOrigin, recordingReference, recordingRunFor } from "./recording-run";
import type { PreviewStreamControl } from "@/lib/browser-stream-client";

const run = { threadId: "thread-1", runId: "run-123456" };
const control = { controller: "agent", canOperate: true, generation: 1, dialog: null } satisfies PreviewStreamControl;
describe("a visible test recording's scope", () => {
  it("requires the current conversation and only matches checkpoint references from its run", () => {
    expect(recordingRunFor(run, run.threadId)).toEqual(run);
    expect(recordingRunFor(run, "other")).toBeNull();
    expect(recordingRunFor(null, run.threadId)).toBeNull();
    expect(recordingReference({ runId: run.runId, recordedStep: 9 }, run)).toEqual({ runId: run.runId, recordedStep: 9 });
    expect(recordingReference({ runId: "other", recordedStep: 9 }, run)).toBeUndefined();
    expect(recordingReference({ runId: run.runId, recordedStep: -1 }, run)).toBeUndefined();
  });
  it("stops at human control and isolates origins", () => {
    expect(recordingControlAllowed(control)).toBe(true);
    expect(recordingControlAllowed({ ...control, controller: "unclaimed" })).toBe(true);
    expect(recordingControlAllowed({ ...control, owned: true })).toBe(false);
    expect(recordingControlAllowed({ ...control, controller: "you" })).toBe(false);
    expect(recordingControlAllowed({ ...control, stale: true })).toBe(false);
    expect(recordingOrigin("https://test.example/page")).toBe("https://test.example");
    expect(recordingOrigin("file:///tmp/report.html")).toBeNull();
    expect(recordingOrigin("about:blank")).toBeNull();
  });
});
