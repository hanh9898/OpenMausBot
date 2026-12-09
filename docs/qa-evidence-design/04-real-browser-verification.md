# M4: Real browser verification

## Goal

Prove the production entry points work on an isolated local fixture rather than merely a simulated CDP backend.

## Design

Use the existing real-Chrome test runner and loopback fixture. Start a temporary browser and evidence store. Open a small form, click Save, verify both a deliberately passing and failing case, inspect the authenticated run journal, and check that releasing it ends the recording scope. A second viewer must not receive image pixels without explicit recording opt-in. Test the local review UI and video on a supported renderer separately. Do not use live user data or weaken the browser sandbox.

## Acceptance gate

1. Chrome initializes and the fixture executes.
2. Several cases in one run have their expected results and distinct step references.
3. Original PNG bytes match the verifier's frame ID; missing evidence is explicit.
4. Release and takeover stop the recording scope.
5. Actual encoded video and cursor appearance are verified in a renderer, not substituted with mock blobs.
6. UI evidence is reviewed in both color schemes at a narrow and wide viewport.

## Known blocker

The current cloud execution environment fails Chrome startup before answering its DevTools pipe. Standalone pinned Chrome reports that its process singleton cannot create a socket; the system Chromium wrapper has no executable. An approved isolated retry also fails before test execution. The real-Chrome cases are present but have not executed. The fork explicitly reports Actions disabled. Do not enable the entire inherited workflow set as part of this patch; a compatible runner or authorized CI enablement is required. Run the existing upstream CI real-browser lane there. Do not mark M4 complete on skipped tests.
