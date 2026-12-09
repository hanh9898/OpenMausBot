import type { BrowserEvidence, StepRecord } from "../browser-evidence.ts";
import type { StepContext } from "../browser-steps.ts";
import type { RecordingRun } from "../../shared/browser-evidence.ts";
import type { TurnOwner } from "../turn-resources.ts";

export type NativeStep = { kind: "run_start" | "run_end" | "browser_action"; action: string; ok?: boolean; imageSkipped?: string };
const keyOf = (owner: TurnOwner) => `${owner.threadId}/${owner.generation}`;

export async function writeNativeStep(store: BrowserEvidence, run: StepContext, info: NativeStep): Promise<StepRecord | null> {
  if (!store.accepts(run.threadId)) return null;
  try {
    return await store.commit({
      v: 1, step: store.nextStep(), at: Date.now(), threadId: run.threadId, generation: run.generation, runId: run.generation,
      botId: run.botId, turnId: run.turnId(), ...info, image: null,
    }, null);
  } catch { return null; }
}

export class NativeEvidenceRuns {
  readonly #active = new Map<string, { run: StepContext; notify: (run: RecordingRun | null) => void }>();
  readonly store: BrowserEvidence;
  constructor(store: BrowserEvidence) { this.store = store; }

  async begin(run: StepContext, notify: (run: RecordingRun | null) => void = () => {}): Promise<void> {
    const key = keyOf(run);
    if (!run.record || this.#active.has(key)) return;
    this.#active.set(key, { run, notify });
    const kept = await writeNativeStep(this.store, run, { kind: "run_start", action: "start" });
    if (kept && this.#active.get(key)?.run === run) { try { notify({ threadId: run.threadId, runId: run.generation }); } catch {} }
  }

  async finish(owner: TurnOwner): Promise<void> {
    const key = keyOf(owner);
    const entry = this.#active.get(key);
    if (!entry) return;
    this.#active.delete(key);
    try { entry.notify(null); } catch {}
    await writeNativeStep(this.store, entry.run, {kind:"run_end",action:"released"});
  }

  active(owner: TurnOwner): boolean { return this.#active.has(keyOf(owner)); }
}

export const RECORDED_NATIVE_ACTIONS = new Set(["agent_browser_open","agent_browser_navigate","agent_browser_click","agent_browser_fill","agent_browser_type","agent_browser_press","agent_browser_select","agent_browser_check","agent_browser_hover","agent_browser_drag","agent_browser_scroll","agent_browser_upload","agent_browser_dialog","agent_browser_tabs","agent_browser_close"]);
