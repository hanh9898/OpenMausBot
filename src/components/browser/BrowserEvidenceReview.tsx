import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { t } from "@/lib/i18n";
import { serverFetch } from "@/lib/relay-server";
import { api } from "@/state/store";
import { evidenceImagePath, evidencePath, groupEvidence, type EvidencePage, type EvidenceStep } from "./evidence-review";

function EvidenceImage({ path }: { path: string }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let object = "";
    setUrl(""); setFailed(false);
    void (async () => {
      try {
        const response = await serverFetch(path, { signal: controller.signal, cache: "no-store" });
        if (!response.ok || !/^image\/(?:png|jpeg)$/u.test(response.headers.get("content-type") ?? "")) throw new Error("image unavailable");
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        object = URL.createObjectURL(blob);
        setUrl(object);
      } catch { if (!controller.signal.aborted) setFailed(true); }
    })();
    return () => { controller.abort(); if (object) URL.revokeObjectURL(object); };
  }, [path]);
  if (failed) return <p role="status" className="text-sm text-ink-secondary">{t("browser.evidence.imageUnavailable")}</p>;
  return url ? <img src={url} alt={t("browser.evidence.image")} className="max-h-[50vh] max-w-full self-center object-contain" /> : <p role="status">{t("browser.evidence.loading")}</p>;
}

function stepTitle(step: EvidenceStep): string {
  if (step.kind === "run_start") return t("browser.evidence.start");
  if (step.kind === "run_end") return t("browser.evidence.end");
  return step.caseId ?? step.action ?? t("browser.evidence.step");
}

export function BrowserEvidenceReview({ threadId, onClose }: { threadId: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [history, setHistory] = useState([0]);
  const [page, setPage] = useState<EvidencePage | null>(null);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const after = history.at(-1) ?? 0;
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    setPage(null); setFailed(false); setSelected(null);
    void api<EvidencePage>(evidencePath(threadId, after), { signal: controller.signal, timeoutMs: 15_000 }).then(next => {
      if (!controller.signal.aborted) setPage(next);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [threadId, after, refresh]);
  const runs = groupEvidence(page?.steps ?? []);
  return <dialog ref={dialog} onClose={onClose} aria-label={t("browser.evidence.review")} className="m-auto flex max-h-[85vh] w-[min(760px,calc(100%-32px))] flex-col gap-3 overflow-auto rounded-2xl border border-hairline/50 bg-card p-4 text-ink shadow-2xl backdrop:bg-black/40">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-[15px] font-medium">{t("browser.evidence.review")}</h2>
      <button type="button" aria-label={t("browser.recording.close")} className="rounded-md p-2 text-ink-secondary hover:bg-inset" onClick={onClose}><X size={16}/></button>
    </div>
    {failed ? <p role="alert" className="text-sm text-ink-secondary">{t("browser.evidence.loadFailed")}</p> : !page ? <p role="status">{t("browser.evidence.loading")}</p> : !runs.length ? <p className="text-sm text-ink-secondary">{t("browser.evidence.empty")}</p> : runs.map(run => <section key={run.generation} className="min-w-0 rounded-lg border border-hairline p-3">
      <h3 className="break-all text-xs text-ink-secondary">{t("browser.evidence.run")} · {run.generation}</h3>
      <ol className="mt-2 flex flex-col gap-2">
        {run.steps.map(step => {
          const path = evidenceImagePath(threadId, step);
          const status = step.status ?? (step.ok === undefined ? "" : step.ok ? "OK" : "ERROR");
          return <li key={step.step} className="min-w-0 border-t border-hairline/40 pt-2">
            <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-xs tabular-nums text-ink-tertiary">#{step.step}</span><span className="break-all">{stepTitle(step)}</span><time className="text-xs text-ink-tertiary" dateTime={new Date(step.at).toISOString()}>{new Date(step.at).toLocaleTimeString()}</time>{status && <strong>{status}</strong>}
              {path && <button type="button" className="ui-button ui-button-sm" aria-expanded={selected === step.step} onClick={() => setSelected(selected === step.step ? null : step.step)}>{t("browser.evidence.image")}</button>}
              {!path && step.kind === "verification" && <span className="text-xs text-ink-secondary">{t("browser.recording.noEvidence")}</span>}
            </div>
            {path && selected === step.step && <EvidenceImage key={path} path={path}/>}
            {step.kind === "verification" && step.results?.length ? <ul className="mt-1 flex flex-wrap gap-2 text-xs text-ink-secondary">
              {step.results.map(result => <li key={result.index}>#{result.index} · {result.status} · {String(result.actual)}</li>)}
            </ul> : null}
          </li>;
        })}
      </ol>
    </section>)}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="ui-button ui-button-sm" disabled={history.length === 1} onClick={() => setHistory(items => items.slice(0, -1))}>{t("browser.evidence.previous")}</button>
      <button type="button" className="ui-button ui-button-sm" disabled={page?.nextAfter == null} onClick={() => { if (page?.nextAfter != null) setHistory(items => [...items, page.nextAfter!]); }}>{t("browser.evidence.next")}</button>
      <button type="button" className="ui-button ui-button-sm" onClick={() => setRefresh(value => value + 1)}>{t("browser.evidence.refresh")}</button>
    </div>
  </dialog>;
}
