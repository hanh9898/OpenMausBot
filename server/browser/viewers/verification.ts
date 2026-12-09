import type { RecordingRun } from "../../../shared/browser-evidence.ts";
import type { PointerReporter } from "../cdp/actions.ts";
import type { Tab } from "../tabs.ts";
import type { Viewer, ViewerOutput } from "./core.ts";

const MOVE_MS = 160;
const CLICK_LEAD_MS = 40;
const MAX_IMAGE_BYTES = 1024 * 1024;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
type Size = { width: number; height: number };
type Marker = Extract<ViewerOutput, { type: "verification" }>;
type Pointer = NonNullable<Marker["pointer"]> & { at: number; loader: string | null };

export class VerificationFeed {
  #sequence = 0;
  #run: RecordingRun | null = null;

  setRun(run: RecordingRun | null, viewers: Iterable<Viewer>): void {
    if (this.#run?.runId !== run?.runId || this.#run?.threadId !== run?.threadId) this.#recording = new WeakSet<Viewer>();
    this.#run = run;
    for (const viewer of viewers) this.syncRun(viewer);
  }

  syncRun(viewer: Viewer): void {
    if (viewer.options.canOperate && viewer.options.frames && viewer.options.pointer) viewer.push({ type: "recordingRun", run: this.#run });
  }
  readonly #recent = new WeakMap<Tab, Pointer>();
  #recording = new WeakSet<Viewer>();

  setRecording(viewer: Viewer, enabled: boolean): void {
    if (enabled) this.#recording.add(viewer);
    else this.#recording.delete(viewer);
  }

  pointer(tab: Tab, drawing: () => Viewer[], viewport: () => Size | null): PointerReporter | undefined {
    if (drawing().length === 0) return undefined;
    return async ({x,y}, phase) => {
      const show = (next: "move" | "click") => {
        const sequence = ++this.#sequence;
        const size = viewport();
        if (size) this.#recent.set(tab, {x,y,width:size.width,height:size.height,phase:next,at:performance.now(),loader:tab.page.lifecycle.loaderId});
        for (const viewer of drawing()) viewer.push({type:"pointer",phase:next,x,y,sequence});
      };
      show("move");
      await sleep(MOVE_MS);
      if (phase !== "click") return;
      show("click");
      await sleep(CLICK_LEAD_MS);
    };
  }

  verification(tab: Tab, result: Marker, viewers: Iterable<Viewer>, visible: (viewer: Viewer) => boolean, png?: Buffer, region?: Size): void {
    // Source pixels are private to a viewer that explicitly opted into recording and is still authorized.
    const image = png && png.length <= MAX_IMAGE_BYTES ? png.toString("base64") : undefined;
    const last = this.#recent.get(tab);
    const pointer = last && region && performance.now() - last.at <= 700 && last.loader === tab.page.lifecycle.loaderId && last.width === region.width && last.height === region.height
      ? {x:last.x,y:last.y,width:last.width,height:last.height,phase:last.phase} : undefined;
    for (const viewer of viewers) {
      if (viewer.tab !== tab || !viewer.options.pointer || !visible(viewer)) continue;
      viewer.push(this.#recording.has(viewer) && viewer.options.frames && image ? {...result,png:image,...(pointer ? {pointer} : {})} : result);
    }
  }
}
