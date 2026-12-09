# M3: Agent-controlled test recording

One recording is one test run. The agent uses the native browser without any
viewer. Record browser steps remains the existing per-bot preference; the
recorder neither enables nor disables it.

## Contract

After opening the authorized page, call agent_browser_recording with action
start, the exact authorized HTTP(S) origins, and expected verification caseIds. Status reports the current
run; stop finalizes WebM and returns the path, bytes, outcome and reason.
Attach the returned exact video file. Start while recording is idempotent;
start after stop creates a new testRunId. Stop is idempotent. Status can
read a previous ID owned by the same bot and conversation.

Generation is provenance, not a test run ID. Turn release finalizes as
PARTIAL; no capture continues outside that turn.

## Storage

    evidence/<threadId>/
      <generation>/                    # existing layout, unchanged
        steps.jsonl
        step-NNNNNN.png
      testrun-<uuid>/                  # one recording
        manifest.json
        steps.jsonl                    # original generation/step references
        recording.webm
        images/
          references.json             # original image URLs and hashes

The manifest records provenance, outcomes, frame count, approximate duration,
video hash and size, checkpoint generation/step/image/hash and videoTimeMs.
No screenshot is duplicated. When a referenced image expires, its original
evidence URL reports unavailable; quota-evicted video is unavailable in
status. Test-run files share evidence quotas, conversation visibility,
deletion, 30-day retention and export. Only the exact finished video can be
attached by its owning bot in the same conversation. Legacy journal schema,
generation semantics, image paths and review are unchanged.

## Capture and limits

The native Chrome service samples actual viewport JPEGs up to twice per
second, including during tool calls, then encodes silent WebM with FFmpeg
(VP9) on PATH. Capture checks run before and after each image, and only one
capture can run at a time. Slow captures reduce the sample rate rather than
building a queue. The video preserves monotonic elapsed time and checkpoint
offsets; it does not shorten gaps between actions. This is low-frame-rate
video, not a full-frame-rate screencast. Original journal PNGs and assertions
remain authoritative.

Start requires Record browser steps enabled, the bot's own isolated headless
Chrome, an active turn and exact authorized non-sensitive origins. Shared,
lent, personal and desktop browsers are refused. Turn release, close/crash,
takeover, authorization revocation, authentication/dialog, known human check,
detected sensitive fields, tab/origin change, capture failure and limits
finalize the recording. No automatic restart. Guards cannot guarantee
arbitrary pages contain no sensitive data. Never bypass human checks.

Limits: 120 seconds, 240 samples, 64 MiB source samples and 50 MB encoded
video. Temporary samples are cleaned on normal finalization. Recording
COMPLETE is not a passing test. The separate testOutcome is PASS only when
all declared caseIds have passing verification checkpoints and no failed actions, FAIL for
failing assertions in a completed run, or BLOCKED for interruptions or missing
verification or missing expected caseIds. Transient unverified captures are discarded; three consecutive
capture failures finalize the recording.

## Verification

Run server/browser/agent-recording.e2e.test.ts with OMB_CDP_CHROME and
FFmpeg/ffprobe on PATH. Nine real actions/checkpoints across two fixture
origins with no viewer verify playback, original PNG hashes, idempotency
and safe finalization. OMB_RECORDING_TEST_OUTPUT retains artifacts.
The public Google-to-Shopee smoke is opt-in with OMB_PUBLIC_RECORDING_E2E=1
and reports BLOCKED if the public site cannot be verified. Storage tests
cover legacy compatibility, quota, authorization, export and deletion.
