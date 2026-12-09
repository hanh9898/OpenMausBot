// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fittedFrame, recordedPoint, reviewWindows, startPreviewRecording } from "./preview-recording";

const viewport = { width: 1000, height: 800 };
const click = { phase: "click" as const, sequence: 2, x: 500, y: 400, viewport, at: 100 };

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("browser recording", () => {
  it("maps the actual page point through letterboxing without moving it to the center of a target", () => {
    const frame = fittedFrame({ width: 1000, height: 800 }, { width: 1280, height: 720 });
    expect(frame).toEqual({ width: 900, height: 720, x: 190, y: 0 });
    expect(recordedPoint(click, viewport, frame, 200)).toEqual({ x: 640, y: 360 });
    expect(recordedPoint(click, viewport, frame, 801)).toBeNull();
    expect(recordedPoint(click, { width: 900, height: 800 }, frame, 200)).toBeNull();
    expect(recordedPoint({ ...click, x: -1 }, viewport, frame, 200)).toBeNull();
  });

  it("merges nearby click segments and bounds them to the original duration", () => {
    const points = [400, 1400, 4500, 9000].map((timeMs, sequence) => ({sequence, timeMs, x: 1, y: 1}));
    expect(reviewWindows(points, 5000)).toEqual([{startMs:0,endMs:2400},{startMs:3500,endMs:5000}]);
  });

  it("records only the painted preview and pointer; stops on loss of permission and releases media tracks", async () => {
    vi.useFakeTimers();
    const ctx = { fillRect: vi.fn(), drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), stroke: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), fill: vi.fn() };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => callback(new Blob(["png"],{type:"image/png"})));
    const track = { stop: vi.fn(), requestFrame: vi.fn() };
    const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
    vi.stubGlobal("MediaRecorder", class {
      static isTypeSupported() { return true; }
      state = "inactive"; mimeType = "video/webm";
      ondataavailable?: (event: { data: Blob }) => void; onstop?: () => void;
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["fixture"]) }); this.onstop?.(); }
    });
    Object.defineProperty(HTMLCanvasElement.prototype, "captureStream", { configurable:true, value: () => stream });
    try {
      const source = document.createElement("canvas"); source.width=1000; source.height=800;
      let allowed = true;
      const complete = vi.fn();
      const recording = startPreviewRecording({ source, viewport: () => viewport, pointer: () => ({...click, at: performance.now()}), allowed: () => allowed, complete });
      recording.markPointer();
      recording.markVerification?.({caseId:"QA-01",status:"PASS",frameId:"frame123"});
      const verifiedImage = {width:1000,height:800, close:vi.fn()};
      vi.stubGlobal("createImageBitmap",vi.fn().mockResolvedValue(verifiedImage));
      recording.markVerification?.({caseId:"QA-02",status:"PASS",frameId:"frame456"}, btoa("fixture"), {x:200,y:400,width:1000,height:800,phase:"click"});
      await vi.advanceTimersByTimeAsync(0);
      expect(ctx.drawImage).toHaveBeenCalledWith(verifiedImage,0,0,900,720);
      expect(ctx.translate).toHaveBeenCalledWith(180,360);
      expect(verifiedImage.close).toHaveBeenCalledOnce();
      expect(ctx.drawImage).toHaveBeenCalledWith(source,0,0,900,720);
      expect(ctx.translate).toHaveBeenCalledWith(450,360);
      expect(track.requestFrame).toHaveBeenCalled();
      allowed = false; await vi.advanceTimersByTimeAsync(100);
      expect(track.stop).toHaveBeenCalledOnce();
      expect(complete).toHaveBeenCalledOnce();
      expect(complete.mock.calls[0]?.[0]?.type).toBe("video/webm");
      expect(complete.mock.calls[0]?.[4]).toEqual([{caseId:"QA-01",status:"PASS",frameId:"frame123",timeMs:expect.any(Number)},{caseId:"QA-02",status:"PASS",frameId:"frame456",timeMs:expect.any(Number),frameSource:"verified-compositor",pointerIncluded:true,image:expect.any(Blob)}]);
      expect(complete.mock.calls[0]?.[2]).toEqual([{click:{sequence:2,timeMs:expect.any(Number),x:450,y:360},image:expect.any(Blob)}]);
      expect(complete.mock.calls[0]?.[1]).toEqual([{sequence:2,timeMs:expect.any(Number),x:450,y:360}]);
      recording.stop(); expect(complete).toHaveBeenCalledOnce();
    } finally { Reflect.deleteProperty(HTMLCanvasElement.prototype,"captureStream"); }
  });
});
