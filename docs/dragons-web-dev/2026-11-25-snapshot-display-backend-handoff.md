# Snapshot display Backend B3-R1 — owned read projection

2026-11-25. **Finite API + backend projection independent review PASS accepted; renderer implementation may begin.** W8–W10 remain partial. B3 acceptance `deleg_06f1aef5` and display API `deleg_36d157fb` are prerequisites, not replaced by this checkpoint. No React UI, production-learning activation, live Electron or release acceptance.

Parent accepts read-only review `deleg_1655d5f0`: no confirmed API/backend blocker. HEAD `470aa97313db3dcbaa68e8f5c1deae53e02cbc4c`, branch `main`, 468 status records unchanged; nine scoped files and checked artifacts unchanged, scoped manifest `c4a14887f157f9c4d6a43d61b1a56584f9ed83b5b4b195e8d61e8371a2477032`. Backend manifest verified 7/7; final 140/140, RED 7 pass / 10 fail / 17 and earlier API 28/28 artifacts checked without rerunning tests. Reviewer inspected the complete current validator; historical comment-only API source attribution was not independently byte-diff verified. The MEDIUM UI acceptance gap remains open. Frontend must expose an observable monotonic lifecycle generation at the existing renderer `attachSession()`/`reset()` → presentation boundary, including same-ID attachment; currentSession ID listeners alone are insufficient. No additional backend protocol is required. Historical review-pending statements below are superseded only for this finite scope.

## Delivered boundary

- Existing `session_transcript` → `sessionManagement.transcript(id)` now emits a real, inferred `snapshotDisplay` field for every successful production transcript. No cast pretends that a missing runtime field exists. Valid legacy history absence is explicit; malformed/unreadable/stale/unavailable reads fail, never become absent. Exact canonical requested UUID must equal the loaded owned session UUID.
- `src/desktop/session-service.ts` validates stored history, redacts each complete row with `redactStoredText` before framing/slicing, applies bounded Unicode-aware public control sanitation without splitting pairs, and revalidates the temporary copy. Expansion exceeding row/aggregate limits fails the whole read. It calls `formatSessionSnapshotContext(copy, 0)` unchanged; original source omissions and formatter omissions remain separate. `displayAdjusted` compares original and projected rows. Stored invalid controls/lone surrogates fail initial schema validation rather than being repaired into valid history.
- Only the agreed provenance/text/counter allowlist crosses IPC. No source digest, pin, receipt, continuation, path authority or raw rows. Original-source files are not read; sourceId/references are inert historical data. No display logging/persistence, skills-file lookup, runtime request assembly, preview, lease, attach, send or mutation.
- Exact-target `validateDesktopSnapshotDisplay` enforces the 65,536-byte extension bound. The rebuilt **entire transcript value** also enforces 524,288 JSON UTF-8 bytes. Existing 80-row / 96,000-character total / 16,000-per-message, 32-skill and 100-task/title limits remain unchanged. Overflow fails the whole read, not a successful reply missing history.
- `src/desktop/bridge.ts` handles this read outside mutation admission. It captures the bridge epoch and attached identity, session-service object/lifetime, and snapshot-host object/policy lifetime before awaiting; all are rechecked at reply. This preserves authorized browsing of a target different from attachment and permits concurrent legitimate lifecycle changes while discarding the old reply. Same-ID resume, switch-away/back, navigation, host policy invalidation and disposal cannot deliver the old body.
- `src/desktop/session-snapshot.ts` exposes only an internal `readIdentity()` accessor over the existing policy epoch/closed state; session service has its own internal lifetime accessor. Neither is a renderer token or new protocol field. Existing main-window navigation/profile/workspace ownership and invalidation are reused; no pin/admission is created for reading.
- `src/session-snapshot-display-contracts.ts` changes **comments only** to distinguish implemented backend from pending renderer adoption. Optional older-peer compatibility remains: missing means unavailable, never absent. No API schema/validator behavior changed.

Actual stack is strict TypeScript NodeNext and sandboxed Electron, not the generic HTTP role examples. No new dependencies/config/schema migrations. Accepted B1/B2 core files and CLI were not changed or rerun. Known committed/unconfirmed/unknown snapshot publication behavior was not rewritten.

## Files

Modified: `src/desktop/session-service.ts`, `src/desktop/bridge.ts`, `src/desktop/session-snapshot.ts`, `src/session-snapshot-display-contracts.ts` (comments only), shared workplan **Backend section only**.

New: `tests/desktop/desktop-snapshot-display.test.ts`, this handoff.

The initial read-only Git check found branch `main` and a broad dirty tree. No reset/stage/commit/dependency installation/real-profile or secret access; existing unrelated changes preserved. No generated output was hand-edited. README already truthfully says renderer history/clear disclosures are missing, so it was not changed.

## Verification

Working directory `<home>/Desktop/DragonsAgent`. Existing local compilers. HOME, USERPROFILE and XDG_CONFIG_HOME exported to the artifact directory's `home`; TMPDIR to `tmp`, with a final environment-only confirmation. Artifact directory:

`<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-display-backend-20261125/`

True behavioral RED before production edits: both compilers succeeded; new tests **7 pass / 10 fail** on missing projection, missing expansion/whole-result rejection, mismatched identity and stale-read behavior. `red.log`, SHA-256 `88a262aa2b04163cd0b063dd6aa2943260864a3de7875bc4bf68ad4627b79ce2`. A nonexistent fixture `store.clear` was corrected to equivalent explicit message/continuation clearing before this run; that edit/setup diagnostic is not RED evidence.

First implementation gate: **77/77**, both compilers exit 0; `verification.log`, SHA-256 `d29671b090c68cb0d4665ad9eed864b29a3772057f9ce35adbdefcab2ba1d294`.

Final gate after additional exact-size/redaction tests: **140/140**, zero fail/cancelled/skipped, 648.858875 ms; both compilers exit 0. `final-verification.log`, SHA-256:

`e6298d4683483ad935f3f26f8adac5ddf5c6bd92444b742ac5b298b487edee50`

Exact final command, grouped stdout/stderr redirected to that file:

```sh
./node_modules/.bin/tsc -p tsconfig.json --pretty false &&
./node_modules/.bin/tsc -p tsconfig.test.json --pretty false &&
node --test \
  .test-build/desktop/desktop-snapshot-display.test.js \
  .test-build/desktop/desktop-session-management.test.js \
  .test-build/desktop/desktop-session-snapshot.test.js \
  .test-build/desktop/desktop-management-bridge.test.js \
  .test-build/desktop/desktop-bridge.test.js \
  .test-build/desktop/desktop-main-lifecycle.test.js \
  .test-build/desktop/desktop-host-isolation.test.js \
  .test-build/core/session-snapshot-display-contracts.test.js
```

The RED command used only the new display test file; the first green gate used the same final list minus main-lifecycle/host-isolation. Final 140 includes 19 new projection tests. The API validator suite is included because the projection now consumes it; no standalone redundant API/CLI/full-release gate.

Coverage: actual built-in store/runtime/snapshot service creates an empty target from a locked source; actual bridge/service reads it while another target is attached. Source/lock/evidence and target bytes remain unchanged. Store reads are recorded, proving no source lookup through the owned read seam. Provider factory throws if invoked. Legacy absence, clear-equivalent mutation + reopened store/service, literal references, complete-row redaction, Unicode/control behavior, source-vs-format counters, redaction expansion, exact 524,288-byte success and +1-byte rejection including large messages/skills/plan, corrupt/missing/invalid/mismatched targets, same-ID/switch-back/profile/navigation/service/host/bridge revocation use deterministic deferred scheduling without sleeps. Existing B3 committed/uncertain publication and lifecycle suites still pass.

Boundary notes: the whole-result byte boundary uses long **schema-valid legacy message timestamp strings** to exercise JSON size beyond ordinary content limits; it does not claim these are realistic ISO timestamps. Extension-overflow hostile payload rejection is in the accepted API validator suite; real formatter projections are also checked against that validator. Reopened-store coverage is not a separate-process CLI/installed-app restart test. Profile/navigation tests invoke the real trusted revocation seams; main lifecycle tests separately verify their window routing. No arbitrary-secret detection guarantee or latest-source/next-dispatch byte-identity promise.

## Frontend integration obligations (not implemented)

1. Use the actual inferred transcript field and exact-target validator; older-peer missing field, invalid/read errors and stale responses mean unavailable. Do not infer absence from empty messages. Clear private cached bodies on invalidation/error; a prior confirmed presence may remain only as an explicitly stale notice.
2. Keep a monotonic local attachment/lifecycle generation **plus request sequence and target ID**. Invalidate on every attach/resume even same-ID, switch-back, navigation/profile/disconnect/unmount. Only the latest request in the same generation may update UI. Host read identity is private and gives the renderer no authority; `[id, busy, stopped]` alone is insufficient.
3. Render separate literal text (`pre`/textContent), never Markdown/HTML/links/reference resolution, active messages, task input, continuation, localStorage or learning state. Read on opening existing CLI-created empty targets/restart. Display source age/null-unknown, source versus formatter omissions and adjustment notice.
4. Explain immutable repeated inclusion on every request/tool turn/retry, context/billed-input impact and possible displacement of project/skills/memory/plan. The formatter's other-advisory count is 0 for this read: **actual other-context displacement is not measured here**; no exact token/cost estimate.
5. Display clear and ordinary message/continuation clear retain history; `/new` is snapshot-free. Failed reads cannot prove removal. No deletion/consumption action or runtime send veto was introduced. Explicit Open remains separate from preview/fork; known commits and `COMMIT_UNKNOWN` remain truthful with no automatic retry.

Deviation from agreed display contract: none. Parent independent API/projection review is next; renderer tests, installed Electron/live/provider/platform/release gates remain open. B3's MEDIUM frontend blocker is not closed merely by backend projection.

Source/test hashes and scoped whitespace/diff checks are recorded in `source-manifest.sha256` and `closeout.log` in the artifact directory. These read-only checks do not stage the dirty tree.
