import type { EvidenceStep } from "../../../shared/browser-evidence";
export type { EvidenceStep, EvidencePage } from "../../../shared/browser-evidence";

export function evidencePath(threadId: string, after = 0): string {
  return `/api/threads/${encodeURIComponent(threadId)}/evidence?limit=100&after=${after}`;
}

/** Never fetch an image outside the conversation and generation being reviewed. */
export function evidenceImagePath(threadId: string, step: EvidenceStep): string | null {
  const base = `/api/threads/${encodeURIComponent(threadId)}/evidence/${encodeURIComponent(step.generation)}/`;
  if (!step.imageUrl?.startsWith(base)) return null;
  return /^step-\d{6,12}\.(?:png|jpg)$/u.test(step.imageUrl.slice(base.length)) ? step.imageUrl : null;
}

export function groupEvidence(steps: readonly EvidenceStep[]): Array<{ generation: string; steps: EvidenceStep[] }> {
  const runs = new Map<string, EvidenceStep[]>();
  for (const step of steps) {
    const group = runs.get(step.generation);
    if (group) group.push(step);
    else runs.set(step.generation, [step]);
  }
  return [...runs].map(([generation, steps]) => ({ generation, steps }));
}
