# M2: Conversation evidence review

## Goal

A tester can inspect the results and original checkpoint images after the browser run, without requesting image tokens from the agent.

## Design

The browser menu opens Review evidence. The dialog queries the existing authenticated conversation endpoint only after the person opens it. Group returned steps by generation and preserve step order. Show case ID, time, outcome, assertion outcomes and whether evidence is present.

Fetch 100 rows at a time with the existing cursor. An image is fetched only when its checkpoint is expanded; accept only the conversation and generation's own image route. Abort pending reads on navigation or closing, and revoke object URLs. Never embed a third-party image URL. Old records remain readable.

## Acceptance

The UI has loading, empty, failure, retry, pagination and image-unavailable states. DOM tests cover lazy loading and paging; helper tests enforce same-thread image paths. The app's existing design tokens and localization catalogs are reused. Real dark/light rendering and a full browser end-to-end path remain M4 acceptance.

## Trade-offs

A run can span several pages. Do not show a false completed-run summary from only one page of the journal. Prefer a generation filter or latest-run index only when the amount of evidence makes the current review insufficient.
