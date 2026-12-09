/** Optional original server PNG for an opted-in visible QA recording.
 * This never reads another tab, fetches a URL, or asks the model to inspect pixels. */
export const MAX_VERIFICATION_IMAGE_BYTES = 1024 * 1024;
export async function decodeVerificationFrame(base64: string): Promise<ImageBitmap> {
  if (!base64 || base64.length > Math.ceil(MAX_VERIFICATION_IMAGE_BYTES / 3) * 4) throw new Error("Frame exceeds budget");
  const decoded = atob(base64);
  if (decoded.length > MAX_VERIFICATION_IMAGE_BYTES) throw new Error("Frame exceeds budget");
  const bytes = Uint8Array.from(decoded, ch => ch.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes], {type:"image/png"}));
  if (!image.width || !image.height || image.width * image.height > 5_000_000) {
    image.close(); throw new Error("Frame dimensions exceed budget");
  }
  return image;
}

export type VerificationPointer = { x: number; y: number; width: number; height: number; phase: "move" | "click" };
export function verificationPointer(value: unknown): VerificationPointer | undefined {
  if (!value || typeof value !== "object") return;
  const {x,y,width,height,phase} = value as Partial<VerificationPointer>;
  if (typeof x !== "number" || typeof y !== "number" || typeof width !== "number" || typeof height !== "number" || ![x,y,width,height].every(Number.isFinite) || x < 0 || y < 0 || x >= width || y >= height || (phase !== "move" && phase !== "click")) return;
  return {x,y,width,height,phase};
}

export function canvasPng(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), 2000);
    try { canvas.toBlob(image => { clearTimeout(timer); resolve(image); }, "image/png"); }
    catch { clearTimeout(timer); resolve(null); }
  });
}
