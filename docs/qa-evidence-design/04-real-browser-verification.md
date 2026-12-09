# M4: Real browser verification

## Goal

Prove the production entry points work on an isolated local fixture rather than merely a simulated CDP backend.

## Design

Use the existing real-Chrome test runner and loopback fixture. Start a temporary browser and evidence store. Open a small form, click Save, verify both a deliberately passing and failing case, inspect the authenticated run journal, and check that releasing it ends the recording scope. Start one agent recording, drive at least nine real actions and verifications with no viewer attached, and stop to finalize a playable WebM. Verify the test run manifest, references and legacy journal images against actual files. Do not use live user data or weaken the browser sandbox.

## Acceptance gate

1. Chrome initializes and the fixture executes.
2. Several cases in one run have their expected results and distinct step references.
3. Original PNG bytes match the verifier's frame ID; missing evidence is explicit.
4. Release and takeover stop the recording scope.
5. Actual encoded video and cursor appearance are verified in a renderer, not substituted with mock blobs.
6. UI evidence is reviewed in both color schemes at a narrow and wide viewport.

## Windows verification

`server/browser/agent-recording.e2e.test.ts` runs the native browser service in
an isolated Chrome for Testing profile with no viewer. It checks start/stop
idempotency, multiple actions, four verification checkpoints, image hashes,
and safe termination for sensitive forms, human checks, takeover and release.
A three-second tool call changes the page while recording. The test requires
new frames during that call, distinct decoded frame hashes within its video
interval, and encoded duration within 600 ms of the recording's elapsed time.
FFprobe and FFmpeg decode the resulting VP9 WebM.

Run with `OMB_CDP_CHROME` set to the Chrome executable. FFmpeg and FFprobe
must be on PATH. `OMB_RECORDING_TEST_OUTPUT` optionally keeps the fixture
video, manifest, checkpoint images and journal outside the disposable profile.
These checks do not qualify the packaged app, cursor rendering or dark/light
review UI. Public Google/Shopee checks can stop at CAPTCHA and report BLOCKED;
they do not replace the deterministic local fixture.
