import type { EvidenceReference } from "../../../shared/browser-evidence";
import { canvasPng, decodeVerificationFrame, type VerificationPointer } from "./verification-frame";
import type { PreviewStreamPointer, PreviewStreamViewport } from "@/lib/browser-stream-client";

const FPS = 15;
const MAX_MS = 5 * 60_000;
const MAX_BYTES = 128 * 1024 * 1024;
const POINTER_MS = 700;
const MAX_EVIDENCE = 100;
const MAX_EVIDENCE_BYTES = 32 * 1024 * 1024;

type Size = { width: number; height: number };
export type RecordedPointer = PreviewStreamPointer & { viewport: PreviewStreamViewport; at: number };

export function fittedFrame(source: Size, target: Size) {
  const scale = Math.min(target.width / source.width, target.height / source.height);
  const width = source.width * scale, height = source.height * scale;
  return { width, height, x: (target.width - width) / 2, y: (target.height - height) / 2 };
}

export function recordedPoint(pointer: RecordedPointer | null, viewport: PreviewStreamViewport | null, frame: ReturnType<typeof fittedFrame>, now: number) {
  if (!pointer || !viewport || now - pointer.at > POINTER_MS || pointer.viewport.width !== viewport.width || pointer.viewport.height !== viewport.height) return null;
  if (!Number.isFinite(pointer.x) || !Number.isFinite(pointer.y) || viewport.width <= 0 || viewport.height <= 0 || pointer.x < 0 || pointer.y < 0 || pointer.x >= viewport.width || pointer.y >= viewport.height) return null;
  return { x: frame.x + pointer.x * frame.width / viewport.width, y: frame.y + pointer.y * frame.height / viewport.height };
}

function drawPointer(ctx: CanvasRenderingContext2D, point: { x: number; y: number }, phase: RecordedPointer["phase"]) {
  const { x, y } = point;
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = "#087fda";
  ctx.fillStyle = "#ffffff";
  ctx.lineWidth = 2;
  if (phase === "click") {
    ctx.beginPath(); ctx.arc(0, 0, 13, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(4, 18); ctx.lineTo(9, 12); ctx.lineTo(16, 9); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
}

export function canRecordPreview(): boolean {
  return typeof MediaRecorder !== "undefined" && typeof HTMLCanvasElement !== "undefined" && typeof HTMLCanvasElement.prototype.captureStream === "function";
}

export type VerificationMarker = { caseId: string; status: "PASS" | "FAIL" | "ERROR"; frameId: string | null; reference?: EvidenceReference; timeMs: number; frameSource?: "verified-compositor" | "receipt-only"; image?: Blob; pointerIncluded?: boolean };
export type PreviewRecording = { stop: () => void; markPointer: () => void; markVerification?: (marker: Omit<VerificationMarker, "timeMs" | "image" | "frameSource">, png?: string, pointer?: VerificationPointer) => void };
export type RecordingClick = { sequence: number; timeMs: number; x: number; y: number };
export type RecordingEvidence = { click: RecordingClick; image: Blob };
export type RecordedSession = { file: Blob; clicks: RecordingClick[]; evidence: RecordingEvidence[]; durationMs: number; name: string; verifications: VerificationMarker[] };

/** Merge overlapping click windows to make a compact review timeline without modifying the original video. */
export function reviewWindows(clicks: Array<Pick<RecordingClick, "timeMs">>, durationMs: number, paddingMs = 1000) {
  const windows: { startMs: number; endMs: number }[] = [];
  for (const click of [...clicks].sort((a, b) => a.timeMs - b.timeMs)) {
    if (!Number.isFinite(click.timeMs) || click.timeMs < 0 || click.timeMs > durationMs) continue;
    const startMs = Math.max(0, click.timeMs - paddingMs), endMs = Math.min(durationMs, click.timeMs + paddingMs);
    const previous = windows.at(-1);
    if (previous && startMs <= previous.endMs) previous.endMs = Math.max(previous.endMs, endMs);
    else windows.push({ startMs, endMs });
  }
  return windows;
}

/** Captures only the already-authorized visible canvas; never reads a page, credential or another browser session. */
export function startPreviewRecording(options: {
  source: HTMLCanvasElement;
  viewport: () => PreviewStreamViewport | null;
  pointer: () => RecordedPointer | null;
  allowed: () => boolean;
  complete: (file: Blob | null, clicks: RecordingClick[], evidence: RecordingEvidence[], durationMs: number, verifications: VerificationMarker[]) => void;
}): PreviewRecording {
  const output = document.createElement("canvas");
  const frame = fittedFrame(options.source, { width: 1280, height: 720 });
  output.width = Math.max(2, 2 * Math.floor(frame.width / 2));
  output.height = Math.max(2, 2 * Math.floor(frame.height / 2));
  const ctx = output.getContext("2d");
  if (!ctx || !canRecordPreview() || !options.allowed()) throw new Error("Recording is unavailable.");
  const chunks: Blob[] = [];
  const clicks: RecordingClick[] = [];
  const evidence: RecordingEvidence[] = [];
  const verifications: VerificationMarker[] = [];
  const pendingEvidence = new Set<Promise<void>>();
  let evidenceBytes = 0;
  let evidenceCount = 0;
  const startedAt = performance.now();
  const queue: Array<{ marker: VerificationMarker; image: ImageBitmap; pointer?: VerificationPointer }> = [];
  let heldUntil = 0;
  let decodes = 0;
  let verificationOrder = Promise.resolve();
  let bytes = 0, failed = false, stopped = false;
  let interval: ReturnType<typeof setInterval> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const stream = output.captureStream(FPS);
  const mimeType = ["video/webm;codecs=vp8", "video/webm", "video/mp4"].find(type => MediaRecorder.isTypeSupported(type));
  let recorder: MediaRecorder;
  try { recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: 1_500_000 }); }
  catch (cause) { stream.getTracks().forEach(track => track.stop()); throw cause; }
  const stop = () => {
    if (stopped) return;
    stopped = true;
    for (const entry of queue.splice(0)) entry.image.close();
    clearInterval(interval); clearTimeout(timeout);
    if (recorder.state !== "inactive") recorder.stop();
  };
  const saveFrame = (save: (image: Blob) => void) => {
    if (evidenceCount + pendingEvidence.size >= MAX_EVIDENCE || evidenceBytes >= MAX_EVIDENCE_BYTES || typeof output.toBlob !== "function") return;
    const pending = canvasPng(output).then(image => {
      if (image && image.size + evidenceBytes <= MAX_EVIDENCE_BYTES) {
        evidenceBytes += image.size;
        evidenceCount++;
        save(image);
      }
    });
    pendingEvidence.add(pending);
    void pending.finally(() => pendingEvidence.delete(pending));
  };
  const paint = () => {
    if (stopped) return;
    if (!options.allowed()) { stop(); return; }
    const now = performance.now();
    // Keep the identical composited evidence on the recording canvas for several encoder ticks.
    // Live viewing is not frozen; only the explicitly requested recording contains the anchor.
    if (now < heldUntil) return;
    const anchor = queue.shift();
    if (anchor) {
      const shown = fittedFrame(anchor.image, output);
      ctx.fillStyle = "#202020";
      ctx.fillRect(0, 0, output.width, output.height);
      ctx.drawImage(anchor.image, shown.x, shown.y, shown.width, shown.height);
      anchor.image.close();
      // Only the server's capture-associated pointer belongs on this frame.
      if (anchor.pointer) {
        const p = anchor.pointer;
        drawPointer(ctx, { x: shown.x + p.x * shown.width / p.width, y: shown.y + p.y * shown.height / p.height }, p.phase);
        anchor.marker.pointerIncluded = true;
      }
      anchor.marker.timeMs = Math.max(0, Math.round(now - startedAt));
      anchor.marker.frameSource = "verified-compositor";
      heldUntil = now + 250;
      (stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined)?.requestFrame?.();
      saveFrame(image => { anchor.marker.image = image; });
      return;
    }
    if (!(options.source.width > 0 && options.source.height > 0)) return;
    const shown = fittedFrame(options.source, output);
    ctx.fillStyle = "#202020";
    ctx.fillRect(0, 0, output.width, output.height);
    ctx.drawImage(options.source, shown.x, shown.y, shown.width, shown.height);
    const pointer = options.pointer();
    const point = recordedPoint(pointer, options.viewport(), shown, performance.now());
    if (pointer && point) drawPointer(ctx, point, pointer.phase);
    const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
    track?.requestFrame?.();
  };
  const markPointer = () => {
    if (stopped || !options.allowed()) return;
    const pointer = options.pointer();
    const point = recordedPoint(pointer, options.viewport(), fittedFrame(options.source, output), performance.now());
    const isClick = pointer?.phase === "click" && point && clicks.at(-1)?.sequence !== pointer.sequence;
    paint();
    if (!isClick || !pointer || !point || stopped) return;
    const click = { sequence: pointer.sequence, timeMs: Math.max(0, Math.round(performance.now() - startedAt)), x: Math.round(point.x), y: Math.round(point.y) };
    clicks.push(click);
    if (performance.now() >= heldUntil) saveFrame(image => evidence.push({ click, image }));
  };
  recorder.ondataavailable = (event) => {
    if (event.data.size === 0 || failed) return;
    bytes += event.data.size;
    if (bytes > MAX_BYTES) { failed = true; stop(); return; }
    chunks.push(event.data);
  };
  recorder.onerror = () => { failed = true; stop(); };
  recorder.onstop = () => {
    clearInterval(interval); clearTimeout(timeout);
    stream.getTracks().forEach(track => track.stop());
    const file = !failed && chunks.length ? new Blob(chunks, { type: recorder.mimeType || mimeType || "video/webm" }) : null;
    const durationMs = Math.round(performance.now() - startedAt);
    const finish = () => options.complete(file, clicks, evidence.sort((a, b) => a.click.timeMs - b.click.timeMs), durationMs, verifications);
    if (pendingEvidence.size) void Promise.allSettled(pendingEvidence).then(finish);
    else finish();
  };
  try { paint(); recorder.start(1_000); }
  catch (cause) { stream.getTracks().forEach(track => track.stop()); throw cause; }
  interval = setInterval(paint, 1000 / FPS);
  timeout = setTimeout(stop, MAX_MS);
  return { stop, markPointer, markVerification: (marker, png, pointer) => {
    if (stopped || !options.allowed() || verifications.length >= 1000) return;
    const item: VerificationMarker = { ...marker, timeMs: Math.max(0, Math.round(performance.now() - startedAt)) };
    verifications.push(item);
    if (!png || !marker.frameId || decodes + queue.length >= 4) return;
    decodes++;
    verificationOrder = verificationOrder.then(async () => {
      try {
        if (stopped || !options.allowed()) return;
        const image = await decodeVerificationFrame(png);
        if (stopped || !options.allowed()) { image.close(); return; }
        queue.push({ marker: item, image, pointer });
        paint();
      } catch { /* Receipt-only marker: never claim this was a rendered evidence frame. */ }
      finally { decodes--; }
    });
  } };
}

export function downloadBlob(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.rel = "noopener";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function recordingFilename(file: Blob): string {
  return `browser-recording-${new Date().toISOString().replace(/[:.]/g, "-")}.${file.type.startsWith("video/mp4") ? "mp4" : "webm"}`;
}

export function downloadRecordingClicks(video: string, clicks: RecordingClick[], durationMs?: number, evidence: RecordingEvidence[] = [], verifications: VerificationMarker[] = []): void {
  const manifest = { video, durationMs, verifications: verifications.map(({image, ...marker}) => ({...marker, frameSource: marker.frameSource ?? "receipt-only", ...(image ? {file: verificationFilename(video, marker)} : {})})), verificationTiming: "Verified-compositor markers are recorded when the original server PNG is painted; receipt-only markers are approximate. Encoded video PTS is not guaranteed.", evidence: evidence.map(item => ({ sequence: item.click.sequence, file: evidenceFilename(video, item.click) })), timing: "Approximate milliseconds from recording start, measured in the viewer; not frame-accurate proof of click delivery.", clicks };
  downloadBlob(new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" }), video.replace(/\.[^.]+$/, ".clicks.json"));
}

export function evidenceFilename(video: string, click: RecordingClick): string {
  return `${video.replace(/\.[^.]+$/, "")}-click-${click.sequence}.png`;
}

export function verificationFilename(video: string, marker: VerificationMarker): string { return `${video.replace(/\.[^.]+$/, "")}-case-${marker.caseId}-${marker.frameId ?? "none"}-${marker.timeMs}.png`; }
