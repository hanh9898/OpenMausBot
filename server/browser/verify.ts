// Deterministic functional UI checks. No browser actions, network, arbitrary JS, or image inputs.
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { Document as TestDocument, ShadowRoot, Element, HTMLElement, HTMLInputElement as InputElementType, HTMLSelectElement as SelectElementType, HTMLTextAreaElement as TextAreaElementType, Window } from "happy-dom";
// These names are supplied by Chrome's isolated world when the fixed function runs there.
declare const document: TestDocument;
declare const location: { href: string };
declare const getComputedStyle: Window["getComputedStyle"];
declare const HTMLInputElement: { new (...args: never[]): InputElementType };
declare const HTMLTextAreaElement: { new (...args: never[]): TextAreaElementType };
declare const HTMLSelectElement: { new (...args: never[]): SelectElementType };
import type { ToolInput } from "./tools.ts";

type Input = ToolInput<"agent_browser_verify">;
type Assertion = Input["assertions"][number];
import type { AssertionResult } from "../../shared/browser-evidence.ts";
export type { AssertionResult } from "../../shared/browser-evidence.ts";
export type VerificationSample = { sensitive: boolean; results: AssertionResult[] };
export type VerificationEvidence = { data: Buffer; path: string; frameId: string; capturedAtMs: number };
type Capture = { data: Buffer; capturedAtMs: number };

export function validateAssertions(assertions: Assertion[]): string | null {
  for (const [index, a] of assertions.entries()) {
    if (a.check === "url_contains" ? a.selector !== undefined : !a.selector) return `Assertion ${index + 1}: selector required for element checks only.`;
    if (["text", "text_contains", "value", "url_contains"].includes(a.check) && a.expected === undefined) return `Assertion ${index + 1}: expected is required.`;
    if (a.check === "count" && a.count === undefined) return `Assertion ${index + 1}: count is required.`;
    if (a.check === "ordered_text" && a.ordered === undefined) return `Assertion ${index + 1}: ordered is required.`;
  }
  return null;
}

/** Runs synchronously within one isolated-world DOM reading. No page values are returned for input or URL assertions. */
export function sampleAssertions(assertions: Assertion[]): VerificationSample {
  const sensitiveSelector = 'input[type="password"],input[autocomplete="one-time-code"],input[autocomplete^="cc-"],input[name*="password" i],input[name*="otp" i],input[name*="secret" i]';
  // Conservatively refuse unknown frame contents and inspect open shadow roots.
  const containsSensitive = (root: TestDocument | ShadowRoot): boolean => {
    if (root.querySelector(sensitiveSelector) || root.querySelector("iframe,frame")) return true;
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot && containsSensitive(el.shadowRoot)) return true;
    }
    return false;
  };
  const sensitive = containsSensitive(document);
  if (sensitive) return { sensitive: true, results: [] };
  const normalize = (text: string) => text.replace(/\s+/gu, " ").trim();
  const isVisible = (el: Element) => {
    const style = getComputedStyle(el);
    return el.getClientRects().length > 0 && style.visibility !== "hidden" && style.visibility !== "collapse" && style.display !== "none";
  };
  const disabled = (el: Element) => el.matches(":disabled") || !!el.closest('[aria-disabled="true"],[inert]');
  const results = assertions.map((a, index): AssertionResult => {
    const result = (ok: boolean, actual: AssertionResult["actual"]): AssertionResult => ({ index: index + 1, status: ok ? "PASS" : "FAIL", actual });
    const error = (actual: string): AssertionResult => ({ index: index + 1, status: "ERROR", actual });
    try {
      if (a.check === "url_contains") {
        const ok = location.href.includes(a.expected!);
        return result(ok, ok ? "matches" : "does not match");
      }
      const elements = document.querySelectorAll(a.selector!);
      if (a.check === "count") return result(elements.length === a.count, elements.length);
      if (a.check === "ordered_text") {
        if (elements.length !== a.ordered!.length) return result(false, elements.length);
        const match = Array.from(elements).every((el, i) => isVisible(el) && normalize((el as HTMLElement).innerText ?? "") === normalize(a.ordered![i]!));
        return result(match, match ? "matches" : "order or text differs");
      }
      if (elements.length === 0) return result(a.check === "hidden", "missing");
      if (elements.length !== 1) return error("selector is ambiguous");
      const el = elements[0]!;
      const visible = isVisible(el);
      if (a.check === "visible") return result(visible, visible);
      if (a.check === "hidden") return result(!visible, visible);
      if (a.check === "enabled" || a.check === "disabled") {
        const off = disabled(el);
        return result(a.check === "enabled" ? !off : off, off ? "disabled" : "enabled");
      }
      if (!visible) return result(false, "not visible");
      if (a.check === "value") {
        if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) return error("not a form value");
        if (el instanceof HTMLInputElement && ["password", "hidden", "file"].includes(el.type)) return error("sensitive or unsupported field");
        const ok = el.value === a.expected;
        return result(ok, ok ? "matches" : "does not match");
      }
      const actual = normalize((el as HTMLElement).innerText ?? "");
      const expected = normalize(a.expected!);
      const ok = a.check === "text" ? actual === expected : actual.includes(expected);
      return result(ok, ok ? "matches" : "text differs");
    } catch { return error("invalid selector or unsupported check"); }
  });
  return { sensitive: false, results };
}

/** Code is fixed; only JSON literals come from the bounded schema. */
export const sampleExpression = (assertions: Assertion[]) => `(${sampleAssertions.toString()})(${JSON.stringify(assertions)})`;

export async function verifyBatch(options: {
  sample: () => Promise<VerificationSample>;
  capture?: () => Promise<Capture>;
  save?: (data: Buffer) => string;
  timeoutMs: number;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}) {
  const now = options.now ?? (() => performance.now());
  const wait = options.wait ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const deadline = now() + options.timeoutMs;
  const isPass = (sample: VerificationSample) => sample.results.length > 0 && sample.results.every(r => r.status === "PASS");
  const same = (a: VerificationSample, b: VerificationSample) => JSON.stringify(a) === JSON.stringify(b);
  let current = await options.sample();
  if (current.sensitive) return { status: "ERROR", results: [], evidence: null, evidenceStatus: "sensitive page" };
  let settled = options.timeoutMs === 0 && isPass(current);
  while (now() < deadline) {
    if (current.results.some(r => r.status === "ERROR")) break;
    await wait(Math.min(100, Math.max(0, deadline - now())));
    const next = await options.sample();
    if (next.sensitive) return { status: "ERROR", results: [], evidence: null, evidenceStatus: "sensitive page" };
    const stable = isPass(current) && isPass(next) && same(current, next);
    current = next;
    if (stable) { settled = true; break; }
  }
  let evidence: Omit<VerificationEvidence, "data"> | null = null;
  let evidenceStatus = options.capture ? "capture unavailable" : "not requested";
  if (options.capture && options.save) {
    try {
      const before = current;
      const image = await options.capture();
      const after = await options.sample();
      if (after.sensitive) return { status: "ERROR", results: [], evidence: null, evidenceStatus: "sensitive page" };
      current = after;
      if (same(before, after)) {
        const frameId = createHash("sha256").update(image.data).digest("hex").slice(0, 20);
        evidence = { path: options.save(image.data), frameId, capturedAtMs: image.capturedAtMs };
        evidenceStatus = "same assertions before and after viewport capture";
      } else { settled = false; evidenceStatus = "assertions changed around capture; image discarded"; }
    } catch { evidenceStatus = "capture failed"; }
  }
  const status = current.results.some(r => r.status === "ERROR") ? "ERROR" : isPass(current) && settled ? "PASS" : "FAIL";
  return { status, results: current.results, evidence, evidenceStatus, ...(isPass(current) && !settled ? { reason: "Assertions were not stable within the verification budget." } : {}) };
}
