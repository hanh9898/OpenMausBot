# M6: Upstream readiness

## Goal

Make the proposed feature reviewable and compatible with maintainer conventions without merging or opening an upstream pull request.

## Design

Retain a minimal verifier-only branch as the first independently reviewable patch. Keep additive persistence, conversation review and agent recording/test-run lifecycle as separate logical changes. Use existing tool schema, turn resources, Evidence Store and existing tool authorization; keep the recording module independent with optional FFmpeg on PATH; avoid global settings. Keep a fork-only branch for integration until the maintainer responds.

Read AGENTS.md, CONTRIBUTING.md, DESIGN.md and docs/verification/README.md. Rebase against the intended upstream revision in a separate checkout; resolve overlap by preserving upstream behavior. Run typecheck, lint, locale checks, file-size ratchet and target unit/DOM suites, then the real Chrome regression lane. Verify GIF/video and source PNG evidence on the actual fixture where applicable. Record results, not merely committed file counts.

## Gate

- The intended upstream base and patch tree are identified; no modification to upstream or fork main.
- Each change has focused tests and compatibility notes. No lint, security or sandbox workaround.
- M4 real browser and M5 end-to-end benchmark pass, or the affected scope is explicitly declined by maintainers.
- No production-ready claim while the E2E gate is blocked.
- The upstream issue is the discussion; no PR or external follow-up without the owner's later authorization.

## Integration review

Rebased the complete feature stack (11 commits) onto upstream `15d2d6af85dc98a53bb6bbe6d8acd4099c2d84bf` in a separate worktree. No conflicts. Upstream had advanced five commits and 125 files, with two touched paths overlapping the feature. A focused regression run on the rebased checkout passed 316 tests across 16 files. The real-browser gate remains blocked as documented in M4.
