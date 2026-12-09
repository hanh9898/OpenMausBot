# M1: Durable evidence contract

## Goal

Verify functional UI cases without sending screenshots to the model. Keep the test result independent of evidence capture.

## Design

- Native browser tools remain the entry point. Add only `agent_browser_verify`, a bounded batch of deterministic UI assertions.
- The browser service receives the existing turn context. The current Record browser steps preference controls persistence.
- Each run is scoped to the existing conversation and generation. A run starts only after the browser is claimed, and ends on resource release.
- Reuse BrowserEvidence, JSONL, authenticated image routes, the export archive, quota, deduplication and retention.
- The verifier brackets a PNG capture with assertion samples. Store its SHA-256-derived frame ID only as a source-frame identity; this is not atomic proof of DOM and frame equivalence.
- Store compact assertion results, not raw page or input values. Missing images, quota refusals and write failures do not convert PASS to FAIL.
- If the turn has no evidence store, do not fall back to a profile screenshot directory.

## Contracts and ownership

`shared/browser-evidence.ts` defines the case result, journal response and checkpoint reference. `server/browser/verification-evidence.ts` writes checkpoint records. `server/browser/native-evidence.ts` owns run markers. The original store continues to own disk limits and retention.

## Acceptance

Unit and integration tests cover storage isolation, no opt-in, revoked permission, missing store, source-frame mismatch, oversized image and metadata persistence. Real Chrome and simultaneous page-state evidence remain M4 acceptance, not implied by these tests.

## Trade-offs

The existing quota and index avoid a second artifact system. They also mean historical list reads parse the journal; defer a persistent secondary index until measurements justify it. Quota eviction may remove an older image while its result remains. That state must be visible in the review UI.
