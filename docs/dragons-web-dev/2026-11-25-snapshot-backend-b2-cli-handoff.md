# Snapshot continuation Backend B2 — finite CLI checkpoint

## Disposition

Implemented CLI preview/consent/fork over the accepted Backend A service, with focused compiler/test evidence. **Independent finite B2 review PASS accepted; W8–W10 remain partial.** No Desktop preview/fork UI/IPC or production-learning enablement. B1 parent acceptance (`deleg_2bea89e0`) and its historical evidence are unchanged; see the top of the B1 handoff rather than its superseded historical pending paragraphs.

Parent accepts read-only review `deleg_e1f538ab` (2026-11-25): no confirmed correctness/security blocker; 11 scoped files and both verification artifacts unchanged, HEAD `470aa97313db3dcbaa68e8f5c1deae53e02cbc4c` and 460 Git status records unchanged. Sorted `path + NUL + sha256 + LF` manifest: `64b8d40b8dd315026014b99d4f7d47cc3b582ff0a9a9810b3f065ffebbd5e03e`. Reviewer checked artifact counts/hashes and the fixture repair, without rerunning builds/tests. Four B1 core files remain identical to their accepted snapshot. Next bounded slice: Desktop trusted host/IPC admission and lifecycle, followed sequentially by renderer consent/UI; do not reuse CLI's sessionless identity assumption in Desktop. Real PTY/OS-process CLI, abrupt-crash, platform/live/installed-app/release gates remain open.

## Scope and files

- New `src/cli/session-snapshot-command.ts`: strict parser, bounded existing formatter display, host-owned service composition, same-lifetime exact TTY confirmation, fresh-preview/hash-matching non-TTY fork, typed `SnapshotCommitUnknownError`, and truthful durability output. No source-store access implementation is duplicated.
- `src/cli/commands.ts`, `src/cli.ts`: real `sessions snapshot SOURCE` dispatcher (singular `session` alias), host-selected store/workspace/profile/provider policy, signal/line-input cleanup, help, direct CLI resume/clear/new disclosures. The existing direct interactive CLI calls `runAgent` rather than the runtime facade; its exact current session's `snapshotHistory` is now passed into that already-accepted agent boundary. Children/checkpoint-local helpers/new ordinary sessions do not receive it. Core B1 source is unchanged.
- `src/tui/controller.ts`, `src/slash-commands.ts`: only truthful clear/resume/new/help notices. TUI clear remains display-only. No snapshot command/UI is added to the TUI or Desktop.
- New `tests/cli/session-snapshot.test.ts`: 15 permanent parser/dispatcher/service-boundary tests. `tests/tui/tui-controller.test.ts`: retention notice assertion. `tests/cli/cli.test.ts`: isolated corrupt-profile fixture explicitly creates its own directory; `profiles.active()` is read-only and cannot prepare that fixture.
- `README.md`, Backend section of the shared workplan, this handoff.

The broad staged/unstaged/untracked user tree was not reset, staged or committed. Existing files have narrow V4A edits; aggregate Git diffs contain earlier user work and are not all attributable to B2. No dependency installation, secrets/profile manipulation, hand-edited generated output, or release gate was performed. Compiler-generated ignored output is ordinary test preparation.

## Authority and lifecycle assumptions

The dedicated management branch returns without creating a runtime, starting a run or attaching a session. Its captured profile/configuration/provider policy and opaque caller object belong to that single CLI invocation; there is no session navigation within the branch. A service admission reservation is held only while that invocation remains active and uncancelled. Final root/source/selection validation and exclusive publication remain the existing service's responsibility. Closing the invocation closes its service/pins. A subsequent invocation gets new identity and pins; the cross-invocation hashes are comparisons, never bearer capabilities.

Selection is exact and fail-closed: current provider/model defaults plus registered catalogue/configured models. No source selection inheritance, normalization, live-account entitlement promise or implicit fallback. Host configuration is captured for the invocation, as with existing CLI composition, not hot-reloaded during consent. Missing storage/profile roots are not initialized by preview. Both input and output must be TTY for interactive consent; even supplied hash flags do not bypass exact interactive `yes`. Non-TTY requires all three mutation flags. Unknown flags, duplicate flags, malformed IDs/hashes, missing values, padding and cross-process `--token` reject.

Preview shows source age, stable hashes, selected model, expiry, source omissions and separate formatting omissions, excluded authority, stale repeated-request usage/cost and advisory reservation. It promises neither latest-source state, token fit, exact price nor injection safety. `--preview` exits without mutation; fork leaves source/lease/evidence alone and returns a fresh target without sending. Ordinary clear retains history; `/new` creates a session without it. The direct CLI history-plumbing regression checks the actual main→agent request assembly and retained persisted history after clear, then absence after new.

Known commits are reported without subsequent cancellation checks or refresh/attach calls. Post-publication failure/cancellation can produce committed/unconfirmed, not a false cancelled result. Unknown publication throws a distinct typed error carrying target ID and no-retry/evidence-preservation instructions; no automatic retry, cleanup or rollback exists. Fault hooks remain host-test dependencies, not parsed CLI inputs.

## Verification

Normal `terminal` execution was permitted in this continuation; no approval denial was bypassed. Tests used disposable directories beneath:

`<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-b2-20261125/`

Environment used for the gate (persisted by the terminal tool for the repair command):

```sh
export HOME=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-b2-20261125/home
export USERPROFILE="$HOME"
export XDG_CONFIG_HOME=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-b2-20261125/config
export TMPDIR=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-b2-20261125/tmp
mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$TMPDIR"
```

Initial boundary tests were authored before implementation and the old dispatcher test command exited 1. The first implementation run compiled both projects and passed 11/12 new tests; the remaining assertion expected the word `remains` after `/clear` rather than the actual `remains after /clear`. Corrected only that wording assertion, then added three publication/selection regressions. No weakened production guard or invented pre-fix PASS is claimed.

Final material source snapshot, run from `<home>/Desktop/DragonsAgent`:

```sh
node node_modules/typescript/bin/tsc -p tsconfig.json &&
node node_modules/typescript/bin/tsc -p tsconfig.test.json &&
node --test \
  .test-build/cli/session-snapshot.test.js \
  .test-build/cli/commands.test.js \
  .test-build/cli/slash-commands.test.js \
  .test-build/cli/cli.test.js \
  .test-build/cli/cli-session-loop.test.js \
  .test-build/cli/cli-fallback.test.js \
  .test-build/cli/cli-batch.test.js \
  .test-build/cli/model-picker.test.js \
  .test-build/cli/session-deletion.test.js \
  .test-build/cli/skills-hub.test.js \
  .test-build/tui/tui-controller.test.js
```

Both compilers exited 0. Test result: **159 pass / 1 fail / 160 total**, no skipped/cancelled, 2438.884167 ms. The only failure was the existing corrupt-profile fixture's `ENOENT` when writing `profiles/active.json` after calling read-only `profiles.active()`; it failed during fixture preparation, before the product assertion. All **15/15 new snapshot tests** passed, including source-lock/evidence preservation, missing-root no-creation, exact TTY answers, cancellation, source changes during consent, digest/selection rejection, no automatic provider send, clear/new request assembly, and both publication outcomes.

After the fixture-only directory-creation correction, with production source unchanged:

```sh
node node_modules/typescript/bin/tsc -p tsconfig.test.json &&
node --test .test-build/cli/cli.test.js
```

Exit 0: **41/41 pass**, no failed/skipped/cancelled, 2028.941333 ms. The unaffected passing evidence from the first gate remains valid; the entire 160-test command was not rerun. Scoped `git diff --check` passed. No unchanged B1-only test group was repeated.

Artifacts:

- `.../snapshot-backend-b2-20261125/verification.log` — initial final-source two-compiler / 160-test gate; SHA-256 `ad5d0fa8b4af4db5055985afa73f48a99179e2e07d3678f2fb0d6f9cb613a328`.
- `.../snapshot-backend-b2-20261125/fixture-repair-verification.log` — 41-test repair gate; SHA-256 `9908e7a698f0cd8741a4a694ba7abcec5385f6daab098e80c196010c0d56121c`.

Here `...` is exactly `<home>/.hermes/profiles/naxoziwus/cache/scratch`. Logs are separate; the initial failing artifact was preserved, not overwritten with the repair result.

## Notes/risks for next role

- Parent independently reviews B2 before sequential Desktop dispatch; do not equate this checkpoint with full W8–W10 acceptance. Shared API decisions and B1 acceptance are unchanged.
- Fault outcomes are exercised through the real CLI runner/parser and actual service using the existing host publication hook; the ordinary dispatcher intentionally exposes no filesystem-fault injection option. TTY tests use injected streams/TTY flags, not an installed terminal/PTY or live account. Cross-process stable binding/live locked-source filesystem coverage remains Backend A evidence; B2 tests use distinct service invocations, not a new OS-process CLI acceptance.
- Desktop must implement its own actual attached-ID/sender-generation/admission policy per API contract. Do not reuse the CLI's dedicated sessionless invocation assumption in a long-lived desktop host. No frontend/IPC work was performed here.
- Backend A's abrupt crash between hard-link publication and staging unlink remains a separate recovery/acceptance limitation. Unknown outcome evidence is preserved; this slice adds no recovery or source-lock reclamation.
- No live provider, signing/notarization, installed-app, non-macOS, release/package or production-learning acceptance is claimed. Existing runtime authorization/continuation boundaries remain authoritative.
