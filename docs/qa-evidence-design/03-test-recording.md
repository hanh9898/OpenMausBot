# M3: Explicit test-session recording

## Goal

Let a tester record the visible authorized browser preview, keep checkpoints linked to the durable journal and end recording automatically when the evidence run ends.

## Design

- Keep recording opt-in separate from the pre-existing Record browser steps preference. The preference allows checkpoint storage; the viewer's Record or Record next agent activity button explicitly permits local video.
- The harness reports the current evidence run to eligible viewers. It sends a neutral run-end event on release or observed revocation. This is a small metadata event, not a recording instruction sent to the model.
- A visible recorder starts only for a matching conversation/run on the selected test origin. Arming only queues consent for that origin; it cannot start after a site change or for a different conversation.
- The recorder stops on observed run release, origin change, disconnect, hidden view, dialog, authentication prompt, takeover or manual stop. Run changes invalidate previous recording opt-in. Retain the existing duration and size caps.
- A verification marker includes the journal run ID and step number. The source PNG remains authoritative. The encoded video timestamp is approximate; the manifest explicitly distinguishes receipt-only and painted source-frame markers.
- Video stays in the explicitly opted-in viewer and is downloaded by the person. No hidden server-side capture, broad recording of another site, or new agent tool is added.

## Acceptance

Unit and DOM tests cover opt-in, distinct conversations, run termination, disarming on origin change, pointer mapping and checkpoint references. The verifier still returns a compact result. Actual MediaRecorder encoding, cursor appearance and frame alignment require M4 on real browser hardware.

## Trade-offs and known boundary

The video is dependent on the visible viewer. This deliberately limits capture to a test preview the person controls. A durable unattended server recorder is not implemented and must not be assumed from the run metadata. Origin, control and known auth signals are defensive boundaries, not a guarantee that arbitrary content contains no sensitive data. Only use this recorder on authorized non-sensitive test pages.
