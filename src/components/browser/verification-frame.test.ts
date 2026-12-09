// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { canvasPng, decodeVerificationFrame, verificationPointer } from "./verification-frame";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("verification frames", () => {
  it("rejects out-of-viewport and invalid pointer metadata", () => {
    expect(verificationPointer({ x: 20, y: 30, width: 100, height: 100, phase: "click" })).toEqual({ x: 20, y: 30, width: 100, height: 100, phase: "click" });
    expect(verificationPointer({ x: 100, y: 30, width: 100, height: 100, phase: "click" })).toBeUndefined();
    expect(verificationPointer({ x: 1, y: 2, width: 0, height: 100, phase: "move" })).toBeUndefined();
  });
  it("bounds a stalled canvas encoder instead of hanging the recording", async () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype,"toBlob").mockImplementation(()=>{});
    const image=canvasPng(document.createElement("canvas"));
    await vi.advanceTimersByTimeAsync(2000);
    await expect(image).resolves.toBeNull();
  });
  it("rejects oversized frames before decoding or painting", async () => {
    const decode = vi.fn();
    vi.stubGlobal("createImageBitmap", decode);
    await expect(decodeVerificationFrame("A".repeat(1_500_000))).rejects.toThrow("budget");
    expect(decode).not.toHaveBeenCalled();
  });
});
