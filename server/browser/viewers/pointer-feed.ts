import type { PointerReporter } from "../cdp/actions.ts";
import type { Viewer } from "./core.ts";

const MOVE_MS = 160;
const CLICK_LEAD_MS = 40;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export class PointerFeed {
  #sequence = 0;

  pointer(drawing: () => Viewer[]): PointerReporter | undefined {
    if (drawing().length === 0) return undefined;
    return async ({x,y}, phase) => {
      const show = (next: "move" | "click") => {
        const sequence = ++this.#sequence;
        for (const viewer of drawing()) viewer.push({type:"pointer",phase:next,x,y,sequence});
      };
      show("move");
      await sleep(MOVE_MS);
      if (phase !== "click") return;
      show("click");
      await sleep(CLICK_LEAD_MS);
    };
  }
}
