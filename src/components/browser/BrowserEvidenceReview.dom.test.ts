// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EvidencePage } from "./evidence-review";

const { api, serverFetch } = vi.hoisted(() => ({ api: vi.fn(), serverFetch: vi.fn() }));
vi.mock("@/state/store", () => ({ api }));
vi.mock("@/lib/relay-server", () => ({ serverFetch }));
import { BrowserEvidenceReview } from "./BrowserEvidenceReview";

let host: HTMLDivElement;
let root: Root;
const first: EvidencePage = { steps: [{ step: 1, at: 100, generation: "run-123456", caseId: "QA-01", kind: "verification", status: "PASS", imageUrl: "/api/threads/thread-1/evidence/run-123456/step-000001.png" }], nextAfter: 1 };
const next: EvidencePage = { steps: [{ step: 2, at: 150, generation: "run-123456", caseId: "QA-02", kind: "verification", status: "FAIL", imageUrl: null }], nextAfter: null };
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.mockReset(); serverFetch.mockReset();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const render = () => act(async () => root.render(createElement(BrowserEvidenceReview, { threadId: "thread-1", onClose: () => {} })));
const click = (label: string) => act(async () => Array.from(host.querySelectorAll("button")).find(button => button.textContent === label)!.click());

describe("browser evidence dialog", () => {
  it("shows case outcomes, loads only a selected image and uses cursor pagination", async () => {
    api.mockResolvedValueOnce(first).mockResolvedValueOnce(next);
    serverFetch.mockResolvedValue(new Response(new Blob(["fixture"], { type: "image/png" }), { headers: { "content-type": "image/png" } }));
    await render();
    expect(host.textContent).toContain("QA-01");
    expect(host.textContent).toContain("PASS");
    expect(serverFetch).not.toHaveBeenCalled();
    await click("Checkpoint image");
    expect(serverFetch).toHaveBeenCalledWith(first.steps[0]!.imageUrl, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    await click("Next");
    expect(host.textContent).toContain("QA-02");
    expect(host.textContent).toContain("FAIL");
    expect(api).toHaveBeenLastCalledWith("/api/threads/thread-1/evidence?limit=100&after=1", expect.anything());
  });
  it("shows an empty state and lets the person retry a failed request", async () => {
    api.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ steps: [], nextAfter: null });
    await render();
    expect(host.textContent).toContain("Could not load evidence.");
    await click("Refresh");
    expect(host.textContent).toContain("No browser evidence saved");
  });
});
