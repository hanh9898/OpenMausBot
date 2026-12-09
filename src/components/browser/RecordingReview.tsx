import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { downloadBlob, downloadRecordingClicks, evidenceFilename, verificationFilename, reviewWindows, type RecordedSession } from "./preview-recording";

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

/** Review only an explicitly captured, local recording. Nothing is sent to the model or server. */
export function RecordingReview({ session, onClose }: { session: RecordedSession; onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [skipIdle, setSkipIdle] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [position, setPosition] = useState(0);
  const player = useRef<HTMLVideoElement>(null);
  const windows = useMemo(() => reviewWindows([...session.clicks, ...session.verifications], session.durationMs), [session]);
  useEffect(() => {
    const next = URL.createObjectURL(session.file); setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [session]);
  const focus = zoom ? session.clicks.findLast(click => position >= click.timeMs - 300 && position < click.timeMs + 1000) : undefined;
  const size = player.current;
  const origin = focus && size?.videoWidth && size.videoHeight ? `${100 * focus.x / size.videoWidth}% ${100 * focus.y / size.videoHeight}%` : "50% 50%";
  return <div role="region" aria-label={t("browser.recording.review")} className="absolute inset-0 z-50 flex min-h-0 flex-col gap-2 overflow-auto bg-card p-3 text-ink">
    <div className="flex flex-wrap items-center gap-2">
      <strong>{t("browser.recording.review")} · {clock(session.durationMs)}</strong>
      <button type="button" className="ui-button ui-button-sm" onClick={onClose}>{t("browser.recording.close")}</button>
      <button type="button" className="ui-button ui-button-sm" onClick={() => downloadBlob(session.file, session.name)}>{t("browser.recording.video")}</button>
      <button type="button" className="ui-button ui-button-sm" onClick={() => downloadRecordingClicks(session.name, session.clicks, session.durationMs, session.evidence, session.verifications)}>{t("browser.recording.clicks")}</button>
      <label className="flex items-center gap-1"><input type="checkbox" checked={skipIdle} disabled={!windows.length} onChange={event => setSkipIdle(event.target.checked)} />{t("browser.recording.skipIdle")}</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={zoom} onChange={event => setZoom(event.target.checked)} />{t("browser.recording.zoom")}</label>
    </div>
    <div className="min-h-0 max-h-[65%] overflow-hidden bg-black">
    <video ref={player} src={url || undefined} controls preload="metadata" className="max-h-full min-h-0 w-full bg-black object-contain" style={{ transform: focus ? "scale(1.5)" : undefined, transformOrigin: origin, transition: "transform 150ms" }} onTimeUpdate={() => {
      const video = player.current;
      if (video) setPosition(video.currentTime * 1000);
      if (!skipIdle || !video || video.paused || video.seeking || !windows.length) return;
      const at = video.currentTime * 1000;
      if (windows.some(window => at >= window.startMs && at <= window.endMs)) return;
      const next = windows.find(window => window.startMs > at);
      if (next) video.currentTime = next.startMs / 1000;
      else video.pause();
    }} />
    </div>
    {session.verifications.length > 0 && <div className="flex flex-wrap gap-2 text-xs">
      {session.verifications.map((marker, index) => <div key={index} className="flex min-w-0 flex-wrap gap-1"><button type="button" className="ui-button ui-button-sm" title={marker.frameId ?? t("browser.recording.noEvidence")} onClick={() => {
        if (player.current) { player.current.pause(); player.current.currentTime = marker.timeMs / 1000; setPosition(marker.timeMs); }
      }}>{clock(marker.timeMs)} · {marker.caseId}: {marker.status}{marker.reference ? ` · #${marker.reference.recordedStep}` : ""}</button>{marker.image && <button type="button" className="ui-button ui-button-sm" onClick={() => downloadBlob(marker.image!, verificationFilename(session.name, marker))}>{t("browser.recording.evidence")}</button>}</div>)}
    </div>}
    <p className="text-xs opacity-75">{t("browser.recording.evidenceHint")}</p>
    <ol className="flex flex-col gap-1 overflow-auto">
      {session.clicks.map(click => {
        const image = session.evidence.find(item => item.click.sequence === click.sequence)?.image;
        return <li key={click.sequence} className="flex items-center gap-2">
          <button type="button" className="ui-button ui-button-sm" onClick={() => { if (player.current) { player.current.pause(); player.current.currentTime = click.timeMs / 1000; setPosition(click.timeMs); } }}>{clock(click.timeMs)} · #{click.sequence} ({click.x}, {click.y})</button>
          {image && <button type="button" className="ui-button ui-button-sm" onClick={() => downloadBlob(image, evidenceFilename(session.name, click))}>{t("browser.recording.evidence")}</button>}
        </li>;
      })}
    </ol>
  </div>;
}
