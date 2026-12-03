# W8–W10 snapshot continuation — Backend A checkpoint (2026-11-25)

**Verified finite backend checkpoint, not product completion.** W8–W10 remain partial; parent owns milestones. No CLI/Desktop/runtime wiring, model-history transport, automatic recovery, production learning enablement or package exports were added.

## Files and implementation

- `src/session-store.ts`: optional `snapshotHistory` typing and strict present-field validation shared by load/list/search/save/mutate and owned readers. Absent legacy metadata is not rewritten. Existing user changes were preserved.
- `src/session-snapshot-owner.ts` (new): built-in store-owned capability, bounded 1 MiB no-follow/nonblocking descriptor read, fatal UTF-8/schema/UUID checks, regular single-link requirement, before/after file/ancestor identity and raw digest. Inspection never takes/releases a source lease or creates/chmods/cleans source storage.
- `src/session-snapshot-service.ts` (new): explicit host-only preview/fork service, caller/attachment epoch invalidation, bounded pending pin reservations (8 including inspections), per-entry 131072-byte cache cap, dual wall/monotonic 120s expiry, detached redacted DTOs, Unicode-safe history budgets and transformed omission accounting. Fork consumes the exact pin before its first await; host admission and selection resolution are mandatory dependencies. Rechecks source, scope, expiry, ownership and selection before publication. Stable versioned `bindingDigest` excludes sender/attachment, process generation, PID and capture time; a real second-process test compares it.
- `tests/core/session-snapshot-persistence.test.ts`, `tests/core/session-snapshot-service.test.ts` (new): 18 new tests, including real second-process live source lease, source/lock/artifact byte preservation, no-root-creation inspection, linked/oversized/malformed/invalid UTF-8 records, root/profile replacement, pin capacity/double submission/expiry/restart/close/owner change, selection revocation, source change at cutoff, no-clobber collision, cancellation and uncertain publication.

Targets are allowlisted fresh records: empty active `messages`, copied inert `snapshotHistory` once, bounded title/tags and host-resolved provider/model. No continuation, tool observations, learning envelope, skill activation, plan, approval, checkpoint, automation or recursive source snapshot history is copied. The service starts no run.

## Host integration contract for Backend B

`createSessionSnapshotService({ store, workspace, profileDirectory, identity, resolveSelection, admit })` accepts only trusted host dependencies. The exact built-in `store` is required; wrappers/custom stores cannot acquire ownership. Workspace/profile directories must already exist and have no symlinked ancestors; source workspace must match the canonical host workspace exactly. `identity()` must return a stable object only for the current caller/attachment epoch, and a new object on *every* change, including reattachment to the same session. Call `invalidate()` on explicit invalidation and `close()` on host teardown. Pending completions cannot repopulate invalidated pins.

`admit(signal)` must reserve real foreground/idle host ownership and return `{ current, release }`, or null. `current()` must revoke on caller/attachment/idle or selection-policy epoch change. `resolveSelection(selection, signal)` must revalidate the current allowed catalogue/selection and return the exact permitted provider/model, or null. Adapters must honor cancellation; the service checks identity/cancellation after every awaited stage, but does not forcibly interrupt an indefinitely hung trusted callback. Publication fault hooks and target-ID/clock overrides are host-only test seams, never request fields.

Backend B still needs real CLI/Desktop admission and lifecycle adapters, runtime inert-history transport tests, explicit UI/CLI confirmation handling, and negative learning proof for the integrated flow. No request DTO or API contract was redesigned.

## Publication and remaining limits

A fully written, file-synced private staging inode is published with exclusive same-filesystem `linkSync`, not overwrite-prone rename. Normal success removes its second name synchronously and syncs the directory. Existing target names are never overwritten. Known publication followed by durability failure returns committed/unconfirmed. An ambiguous link completion returns `COMMIT_UNKNOWN` with the allocated target UUID, retains uncertain files, consumes the pin and never retries or destructively rolls back.

**Crash/recovery limit:** a process death or lost completion receipt between link and staging unlink can leave two names for the complete inode. Ordinary `SessionStore.load()` still reads the complete target, but strict snapshot/learning readers reject its link count. The regression explicitly verifies this uncertain state; there is no automatic unlink/recovery. Explicit host inspection/recovery and real abrupt-crash acceptance remain open before production readiness. This checkpoint does not claim every crash leaves a target immediately eligible for snapshot/learning. Trusted single-writer roots and the existing normal-development same-user race boundary apply: Node pathname operations do not provide an atomic hostile-ancestor/openat sandbox.

Source rereads detect observed stamp/digest/identity changes; they do not claim to capture the latest state of an active writer. Lexical credential redaction is not a universal secret detector. Redaction can expand very short credential-shaped values: if truthful transformed omitted-byte counts exceed the existing API's 1 MiB counter bound, preview returns `CAPACITY`; it does not clamp counters or change the contract. No Windows/Linux native acceptance, real provider use, full release gate or independent review is claimed.

## Verification evidence

Schema RED was observed before implementation: the new persistence test failed with `Missing expected rejection` on malformed present metadata (`store.save`). Initial focused implementation passed 15/15; after final material changes the combined affected set below passed **114/114**, zero failed/skipped/cancelled. Both app/test TypeScript emission commands exited 0. `git diff --check` on scoped files exited 0. No reset/stage/commit/dependency changes or real-profile/credential reads were performed.

All commands ran in `<home>/Desktop/DragonsAgent` with:

```sh
export HOME=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-a-20261125/home
export USERPROFILE="$HOME"
export XDG_CONFIG_HOME=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-a-20261125/config
export TMPDIR=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-a-20261125/tmp
node node_modules/typescript/bin/tsc -p tsconfig.json
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node --test .test-build/core/session-snapshot-persistence.test.js .test-build/core/session-snapshot-service.test.js .test-build/core/session-snapshot-contracts.test.js .test-build/core/session-identity.test.js .test-build/core/session-search.test.js .test-build/runtime/skill-learning.test.js .test-build/core/skill-learning.test.js .test-build/cli/session-deletion.test.js
```

Full command/exit/TAP artifact: `<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-a-20261125/verification.log`. App/test output was compiler-generated only; no generated file was hand-edited. These are focused backend gates, not `pnpm release:check` or Desktop/installed-app acceptance.

## Backend B1 follow-on

Backend B1 is recorded separately in `2026-11-25-snapshot-backend-b1-handoff.md`. API decision B1-R1 resolved the historical consumption/retention blocker using immutable per-request advisory reattachment. Source implementation, permanent tests and README disclosures are now authored, but **no B1 compiler/test command executed**: the unavailable approval channel was not retried or bypassed. The handoff contains the exact future isolated validation gate and open integration limits. This does not alter the finite API + Backend A PASS below or extend its 126-test evidence to B1; CLI/Desktop and production learning remain unenabled.

## Independent-review repairs (2026-11-25; supersedes initial verification above)

Reviewer `deleg_0c7b7974` / `sa-0-4bb1090d` blocked the initial checkpoint on default selection, removed-byte accounting and conflict-code mismatches. Those findings were reproduced and repaired; independent rereview `deleg_47b3a23f` returned **PASS for the finite API + Backend A checkpoint**. The parent accepted this scoped disposition; runtime/CLI/Desktop and crash acceptance remain open. The earlier 114/114 evidence is retained, not represented as reviewer-run evidence. W8–W10 remain partial; no integration or production-learning change was made. The API contract module and workplan API contract section are unchanged.

- `src/session-snapshot-service.ts`: nullable `resolveSelection` input is passed through on preview. Null means **current host default**, never source provider/model inheritance; null output denies. Only explicit requests require an exact match. The actual copied host-resolved selection is pinned, hashed, shown and persisted; fork revalidates it at admission and final cutoff.
- `src/runtime-redaction.ts`: added typed `redactStoredTextWithAccounting()` returning only sanitized text and removed-byte count. Both complete-document APIs share the same credential regex and lexical state machine. Numeric retained-input spans exclude inserted markers, so marker expansion and overlapping PEM/lexical processing cannot manufacture a zero or double-count the original removed bytes. Existing string/streaming APIs and their output behavior are retained.
- History count semantics: sum (1) original UTF-8 bytes discarded by redaction, including quoted delimiters and lexical bounds, (2) bytes removed by control/surrogate sanitization from the redacted text, and (3) transformed UTF-8 bytes discarded by message/character/byte budgets. Whole omitted rows contribute their transformed content once at stage 3, not their original content again. Stage 3 can include generated marker bytes: this is staged transformation accounting, **not** net shrinkage or a count of unique original bytes. Presentation title/tag omissions do not count as history omissions. Exceeding the existing 1 MiB counter ceiling still fails with `CAPACITY`; no clamp or API-bound change.
- `src/session-snapshot-owner.ts` and service verification now return `CONFLICT` for observed source/file/root/scope changes. `STALE_SESSION` remains reserved for caller/attachment invalidation. No publication primitive, strict link-count check, automatic unlink/recovery, source unlock or crash claim was weakened.
- `tests/core/session-snapshot-service.test.ts`: all actual default-resolution callbacks, including the child-process fixture, were updated. Three new cases cover obsolete-source/current-default divergence, denial and explicit substitution, binding/persistence and revocation; fitting control/redaction/Unicode/expanding replacements; and combined truncation/whole-row accounting. Existing clean-only omission and storage-stale expectations were corrected. Snapshot service/persistence total is now **21 tests**. `tests/runtime/runtime-redaction.test.ts` adds one accounting case with multiple fixtures (including overlapping passes and oversized lexical input); existing chunk-boundary coverage remains.

### Repair verification

Using exactly the isolated environment above, focused pre-fix behavioral RED compiled successfully then failed **4/4** (exit 1): source and profile changes returned `STALE_SESSION` rather than `CONFLICT`; null selection failed because the callback received inherited source settings; control removal counted 0 rather than 4. Exact artifact: `<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-a-20261125/review-repair-red.log`.

```sh
node node_modules/typescript/bin/tsc -p tsconfig.test.json && node --test --test-name-pattern="null preview|controls and redacted|target collision|workspace/profile" .test-build/core/session-snapshot-service.test.js
```

An intermediate 23/24 run exposed an incorrect handwritten whitespace fixture expectation (916 rather than 816); it was corrected to derive the expected byte difference from the existing 8192-byte ASCII bound, not by weakening production behavior. Artifact: `review-repair-first.log` in the same scratch directory.

Final affected gate after the last material change: both TypeScript emissions exit 0; **126/126 tests passed**, zero failed/skipped/cancelled (exit 0). This includes the original eight groups plus shared redactor and checkpoint redaction consumers:

```sh
node node_modules/typescript/bin/tsc -p tsconfig.json && node node_modules/typescript/bin/tsc -p tsconfig.test.json && node --test .test-build/core/session-snapshot-persistence.test.js .test-build/core/session-snapshot-service.test.js .test-build/core/session-snapshot-contracts.test.js .test-build/core/session-identity.test.js .test-build/core/session-search.test.js .test-build/runtime/skill-learning.test.js .test-build/core/skill-learning.test.js .test-build/cli/session-deletion.test.js .test-build/runtime/runtime-redaction.test.js .test-build/checkpoint/checkpoint-diff.test.js
```

Exact environment/command/exit/TAP artifact: `<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-a-20261125/review-repair-verification.log`. No dependency, credential, git-write or full-release operations. Backend B integration and the documented abrupt-crash recovery/acceptance gate remain open. Independent rereview was read-only, with 11 scoped source/test/document hashes unchanged (manifest SHA-256 `92e3cc5ed51f556a35bed95166e9bc22adf0c282cfd36aeda59ae22d7863b856`); it did not rerun tests. Verification artifact SHA-256: `9f8c5c3b06ec4ad112cf7763d7cef51f5925e1ada4a7e3109172c890acadd922`. The three previous findings are closed only for this checkpoint, not a product/release gate.
