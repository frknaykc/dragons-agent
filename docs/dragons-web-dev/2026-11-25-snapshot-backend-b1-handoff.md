# Snapshot continuation Backend B1 — scoped tests verified, independent review PASS

## Independent review acceptance (2026-11-25)

Parent accepts `deleg_2bea89e0`'s finite **Backend B1-R1 PASS**: no confirmed correctness/security blocker, all nine scoped source/test/document hashes unchanged during read-only review, HEAD `470aa97313db3dcbaa68e8f5c1deae53e02cbc4c`, 457 Git status records unchanged. Sorted `path + NUL + sha256 + LF` manifest: `5e56d5c3b0fe1d74ad3f81b7003a520f5e457cad349ffe115186f09c65b06f3e`. Reviewer verified the initial 237/239 artifact and inspected the fixture repairs; the 18/18 rerun remains parent-run evidence, not reviewer-run evidence. No build/test rerun was needed for this read-only review. CLI/Desktop admission, exact consent and disclosures, Backend A abrupt-crash acceptance, and platform/live/installed-app/release gates remain open. Next bounded backend slice is CLI snapshot preview/confirmation/fork integration; Desktop follows sequentially. W8–W10 remain partial.

## Parent validation and fixture repairs (2026-11-25)

The interactive parent executed both TypeScript compilers and the 23-file focused command below in the documented disposable environment. Both compilers succeeded; the initial test run returned **237 pass / 2 fail / 239 total**, with no skipped or cancelled tests. Full initial output: `<home>/.hermes/profiles/naxoziwus/cache/terminal-output/out-1795611727-3218-fce0.log`.

Both failures were fixture errors: `tools: []` alone leaves the default programmatic tool enabled in `runAgent`, and the fallback fixture requested a model absent from its descriptor's catalogue/default. The parent explicitly disabled programmatic tools in the no-tools fixture, asserted the actual outbound tool list is empty, and registered the fallback fixture's exact default model. No production guard or inclusion assertion was relaxed.

After those test-only edits, `node node_modules/typescript/bin/tsc -p tsconfig.test.json && node --test .test-build/core/session-snapshot-context.test.js .test-build/runtime/session-snapshot.test.js` completed with exit 0: **18/18 pass**, no failed, skipped or cancelled tests (duration 1160.633333 ms). The other 221 passing tests and application compiler evidence remain unchanged; this is not a claim that the full 239-test command was rerun. Independent B1 review, CLI/Desktop integration and overall W8–W10 acceptance remain open. The historical pending/execution-blocked sections below describe earlier checkpoints and are superseded by this parent validation record.

## Current disposition — B1-R1 implementation (2026-11-25)

**Source implementation and permanent regressions are authored; no B1 compiler/test run has executed.** The API owner resolved the old consumption/retention blocker below. Parent authorized source-only implementation despite the unavailable execution approval channel. The historical blocker investigation is retained as history, not an active product blocker. CLI/Desktop remain unexposed; production learning and overall W8–W10 completion remain out of scope.

- New `src/session-snapshot-context.ts`: shared deterministic JSON-row framing with escaped delimiters and Unicode-point-safe truncation, newest-first selection restored to chronological order, <=16,000 UTF-16 units including headers/footers. Source-preview counts remain immutable; request-formatting counts separately report omitted/truncated rows and omitted UTF-16 content. Warnings disclose inert references, stale repeated transmission, input/billing costs and possible displacement. The bounded formatter can later support matching UI display; it grants no authority.
- `src/advisory-context.ts`: reserves the entire actual frame before existing project → skills → memory → plan content. Insufficient budget throws; tiny remainders omit ordinary advisory with a fixed-width loss label inside the reserved frame. Marker/separator lengths cannot overflow the remainder. Inclusion proofs still require complete retained real skill spans; historical skill-like strings never enter the manifest. No-history assembly is unchanged.
- `src/agent.ts`: internal request/run option only, validated/cloned/deep-frozen once per run and attached on every loop request; preflight rejects insufficient advisory budget before inline expansion/lifecycle/provider dispatch. Task/reference parsing, authorization, native continuation and results are unchanged. `src/runtime.ts` supplies only the currently sent session's stored field; child/orchestration construction does not receive it. No new consumption state, schema or save/cleanup ordering.
- Builtin seams inspected: OpenAI/Codex instructions, Anthropic system, Gemini systemInstruction and OpenRouter system-message assembly all consume the shared assembler; Local delegates via a shallow request wrapper. No provider wire-format code was changed. Unknown/custom adapters are not certified by field presence.
- New `tests/core/session-snapshot-context.test.ts` and `tests/runtime/session-snapshot.test.ts`: authored tests for bounded/escaped Unicode framing, actual omission counts, exact/tiny budgets and skill inclusion; real snapshot-service targets plus real runtime/loopback Local HTTP cover first/second/tool/retry/restart dispatch, active source lease and byte preservation, new/clear/nonrecursive fork, fresh lifecycle/WRITE/EXECUTE consent, no-tools/read-only, children, failure/cancellation, saved-before-cleanup-failure restart, explicit model reset, consented fallback, no-native limitation, invalid persistence and learning exclusion/new-selection proof. The fallback and no-native fixtures wrap real Local transport; they are not live provider acceptance. All these assertions remain **unexecuted**, including test fixture/compiler correctness.
- `README.md` documents underlying unexposed behavior, repeated transmission/cost, clear retention, no-native replay limits, independent advisory/inline/tool budgets and pending acceptance. Backend A's implementation and existing 126-test evidence are unchanged; that evidence does not validate this B1 code.

### Pending interactive validation — do not execute from the blocked async turn

Run from `<home>/Desktop/DragonsAgent` only when parent has an approval-capable interactive turn. No dependency install, live credentials, real profile, release gate or Git mutation is required. This is the **future** focused gate, not a command already run:

```sh
export HOME=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-b1-20261125/home
export USERPROFILE="$HOME"
export XDG_CONFIG_HOME=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-b1-20261125/config
export TMPDIR=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-b1-20261125/tmp
mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$TMPDIR"
(
  node node_modules/typescript/bin/tsc -p tsconfig.json &&
  node node_modules/typescript/bin/tsc -p tsconfig.test.json &&
  node --test \
    .test-build/core/session-snapshot-context.test.js \
    .test-build/runtime/session-snapshot.test.js \
    .test-build/core/session-snapshot-contracts.test.js \
    .test-build/core/session-snapshot-persistence.test.js \
    .test-build/core/session-snapshot-service.test.js \
    .test-build/core/skill-context-inclusion.test.js \
    .test-build/core/agent.test.js \
    .test-build/core/project-context.test.js \
    .test-build/core/subagents.test.js \
    .test-build/core/inline-context.test.js \
    .test-build/core/inline-context-url.test.js \
    .test-build/runtime/runtime.test.js \
    .test-build/runtime/lifecycle-hooks.test.js \
    .test-build/runtime/session-execution-lease.test.js \
    .test-build/runtime/runtime-fallback.test.js \
    .test-build/runtime/inline-context-input.test.js \
    .test-build/runtime/skill-learning.test.js \
    .test-build/provider/openai.test.js \
    .test-build/provider/anthropic.test.js \
    .test-build/provider/gemini.test.js \
    .test-build/provider/codex.test.js \
    .test-build/provider/openrouter.test.js \
    .test-build/provider/local.test.js
) > <home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-b1-20261125/implementation-verification.log 2>&1
```

Record the actual exit code and compiler/TAP counts after this runs; `implementation-verification.log` is a **planned artifact, not existing test evidence**. Existing `contract-probes.log` records the earlier denied characterization attempt only. This source-only turn made no terminal/build/test/alternate-shell attempt and did not retry that denial. Automatic editor/LSP feedback is not compiler acceptance; generated `dist` declarations have intentionally not been rebuilt, so new request-field/module references may report stale declaration diagnostics until the app compiler runs.

### Notes/risks for next role:

- No intrinsic B1-R1 product blocker remains identified, but compilation, runtime assertions and independent review remain open. Correct failures from the focused gate before any PASS claim or production exposure; no RED/PASS was manufactured.
- The new full runtime wire tests use credential-free loopback Local. Other builtin adapters are source-traced/shared-assembler consumers, not newly live-tested. Their existing deterministic test files are included in the future gate. No installed app, external provider, cross-platform or full-release claim.
- CLI/Desktop admission/consent/clear notices are still absent. No renderer IPC or command path was enabled. No production learning opt-in was added; learning appears only as an explicit isolated test fixture.
- Model switch fixture performs the existing trusted store reset, not an unimplemented UI model-switch flow. No-native fixture deliberately shows missing ordinary old-turn replay while snapshot remains available. Source evidence preservation includes actual held source execution-lock bytes and a synthetic evidence file, not production recovery or hostile-root/crash guarantees.
- Backend A abrupt-publication recovery and broader W9/W10 gates remain separate. Parent controls milestone markers; this handoff is not completed W8–W10 acceptance.

## Historical disposition before B1-R1 (2026-11-25)

**BLOCKED before production implementation; no Backend B1 acceptance claimed.** Independent rereview `deleg_47b3a23f` remains PASS for API + Backend A only. W8–W10 remain partial, controlled by the parent. No runtime/adapter/schema/README/CLI/Desktop implementation was changed in this B1 investigation, and production learning was not enabled. No dependencies, Git writes, full-release commands or real credentials were used.

The requested B1 guarantees are stronger than what the approved first-send predicate and existing continuation lifecycle can currently express. Do not implement the superficial `snapshotHistory && messages.length === 0 && !continuation` advisory injection and call it complete. Two concrete decisions are required:

### 1. Durable save versus fully successful cleanup

- Workplan API line 504 says to inject on the first explicit send to a target with empty messages and no continuation, then let ordinary continuation own subsequent turns after the first **successfully saved** new turn.
- The B1 request additionally says cleanup-failed turns must not consume history.
- `src/runtime.ts:992–1022` persists new messages and continuation inside `executeRun()`. `sendUserInput()` waits for plugin composition and then execution-lease release at lines 703–707; either cleanup can fail after that save. It reports failure at lines 721–730 but does not roll back the saved conversation.
- Existing `tests/runtime/skill-learning.test.ts:85–115` deliberately requires saved conversation/draft before plugin/execution cleanup, while withholding learning evidence. `tests/runtime/session-execution-lease.test.ts:60–78` requires execution ownership through durable save. These are existing safety/lifecycle guarantees, not incidental ordering to reverse.
- Therefore a cleanup-failed first turn can already have nonempty messages and continuation on restart. The API's empty-session predicate cannot distinguish it from a successful first turn. A process-local consumed flag would not solve restart; deletion/rollback can destroy a saved conversation; merely saving after execution release abandons the ownership boundary.

**Parent/API decision needed:** either explicitly retain the existing successful-durable-save boundary for snapshot consumption (and acknowledge cleanup failure can follow consumption), or authorize a separately validated, owned, durable completion/generation protocol for snapshot turns, with race/crash semantics and schema review. Reusing learning proof as snapshot completion would incorrectly couple history to opt-in learning. No such state was silently added.

### 2. One-time advisory inclusion does not survive ordinary continuation

- `src/advisory-context.ts:32–35` explicitly defines advisory context as immutable request data, not continuation/transcript state.
- All six builtin adapters were traced: OpenAI `instructions`, ChatGPT/Codex `instructions`, Anthropic `system`, Gemini `systemInstruction`, and OpenRouter/Local system-message assembly use the common advisory assembler. Local delegates to OpenRouter without changing its conversation serialization.
- Concrete Local/OpenRouter trace: `src/provider/openrouter.ts:327–361` builds `nextMessages` from task/tool conversation and adds advisory only to the outbound body. Lines 507–523 persist `nextMessages`, not the system-advisory body. The restart state at lines 178–179 consequently omits advisory text. Anthropic/Gemini/Codex similarly keep advisory separate from stored conversation. OpenAI uses a remote response ID; it cannot establish a uniform retained-instructions guarantee for other adapters.
- Injecting snapshot history through advisory only on the first fresh turn therefore makes it disappear from the next Local request even with valid saved continuation. This fails B1's explicit no-disappearing-history requirement, not just model-switch coverage.
- Runtime sends `task: content` and provider continuation, not session message bodies (`src/runtime.ts:966–985`). It has no provider-neutral transcript replay path for a model that returns no portable native continuation, nor a snapshot-specific rehydration protocol after identity/continuation replacement. Provider state cannot safely be fabricated or reinterpreted in runtime.

**Parent/API decision needed:** define how bounded historical context remains available after the one-time bootstrap. Possible policy choices have different contracts: reattach immutable inert history on later model requests (not one-time transport); persist it as adapter conversation text (duplicates bodies and changes the current advisory-only/body-once rules); or introduce a provider-neutral persisted history-reference/rehydration contract. A choice must explicitly define restart, model-switch/fallback, failed cleanup and non-native-continuation behavior. None was selected silently.

## Evidence and execution limitation

Source/test traces above are inspected evidence, not new runtime test results. A runnable isolated characterization probe was written to:

`<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-b1-20261125/contract-probes.test.mjs`

It contains two **characterization probes, not implementation acceptance tests**:

1. Actual Backend A service creates a target; real builtin Local dispatch uses a fake loopback HTTP server; injected execution-release failure checks that failed terminal outcome nevertheless leaves messages/continuation saved. It also checks source JSON, source lock and fixture evidence bytes remain unchanged.
2. Actual `runAgent()` plus Local HTTP dispatch checks that an ordinary advisory sentinel reaches the first request but is absent from returned continuation and the restarted second request, while ordinary task conversation is restored. This sentinel uses existing project advisory solely to probe the shared assembler/adapter semantics; it does **not** claim snapshot transport is implemented.

Attempted command (repository working directory `<home>/Desktop/DragonsAgent`):

```sh
HOME=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-b1-20261125/home USERPROFILE=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-b1-20261125/home XDG_CONFIG_HOME=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-b1-20261125/config TMPDIR=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-b1-20261125/tmp /bin/sh -c 'node node_modules/typescript/bin/tsc -p tsconfig.json && node node_modules/typescript/bin/tsc -p tsconfig.test.json && node --test <home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-backend-b1-20261125/contract-probes.test.mjs'
```

**The command did not run.** Tool returned status `blocked`, exit `-1`: `BLOCKED: no approval channel is available to ask the user — the gateway turn that delivers approval prompts has ended, so this command did not run and no prompt can be answered from this context. Do NOT retry or rephrase; run it from an interactive turn instead.` No retry/bypass was attempted. Consequently **0 B1 compilers/tests executed; no PASS/RED counts**. Attempt artifact: `contract-probes.log` in the same scratch directory. The existing 126/126 Backend A result is not B1 evidence.

## Next authorized step

Resolve the two consumption/retention decisions with the API owner and restore an interactive approval-capable execution turn. Then implement and permanently test the chosen provider-neutral contract, bounded inert framing/Unicode handling, reference non-expansion, real transport, lifecycle/approval, restart/fallback, failure/cancellation/cleanup and negative learning. The full requested B1 coverage remains outstanding. README should change only when there is an actual underlying behavior to document; no feature is currently exposed by this work.

## API decision B1-R1 — per-request immutable advisory (2026-11-25)

**Contract resolution only; supersedes the first-send-only transport/consumption requirement above. Historical investigation and blocked execution evidence remain intact. No B1 implementation or acceptance is claimed.** The authoritative amended rules are in the extension-management workplan, API contracts → Runtime, CLI and Desktop integration contract → **API decision B1-R1**.

1. Keep the existing optional public `snapshotHistory` schema and store its bounded immutable body once. Reattach it as one inert advisory block on **every model request to this target**, including later user/agent tool turns, retries, restart and currently permitted model switch/fallback. Do not test empty messages/no continuation for inclusion. No consumed marker, receipt, new durable completion protocol or dependency on skill learning is needed. Ordinary save-before-cleanup and execution lease ordering remain unchanged; a saved-but-cleanup-failed turn neither consumes nor deletes snapshot history.
2. Leave current user task untouched. The application must not copy the advisory into active messages or serialized native continuation, nor accumulate blocks across requests. Provider-internal retention and model-generated quotations are not controllable promises. Without native continuation, ordinary new-session messages still follow existing policy; only snapshot reattachment is guaranteed by this contract, not universal replay of intervening conversation.
3. Reserve the full actual framed snapshot length within the shared advisory budget before project/skills/memory/plan assembly: **<=16,000 UTF-16 units including framing/markers**. Preserve other sections' order inside the remainder and recompute skill inclusion spans/offsets from retained output. If the configured advisory budget cannot hold the snapshot block, fail visibly before dispatch, not silently omit it or exceed budget. Tiny remainder handling must not overflow with a truncation marker. This is an advisory-character reservation, not total-model token accounting; existing inline/tool-output limits remain independent. Disclose formatting omissions separately from immutable preview omissions and disclose repeated per-request context/token cost and possible displacement of other advisory content.
4. Trust labeling is not an injection-prevention guarantee; WRITE/EXECUTE approval and existing read-only/no-tools restrictions remain authoritative. Already-permitted sends to the exact owned target can include the advisory under their existing policy, even when nonforeground. No new ownership/remote/background permission or foreground-only restriction is introduced. Do not automatically propagate snapshot data into children, new cron/remote/background sessions or other targets. Fallback still requires existing eligibility and explicit context-sharing policy.
5. Same persisted retention: display clear and ordinary message/continuation clear do not consume snapshotHistory; surfaces must warn it remains. `/new` creates a snapshot-free session. A new explicit snapshot fork copies only its source's current allowlisted messages, not inherited snapshotHistory recursively. No new delete-history operation is authorized. Product disclosure must state repeated transmission and historical/omission limitations before exposing the path.
6. Required permanent acceptance includes actual builtin first/second/tool/retry dispatch; restart; cleanup-failed-after-save retry/restart; permitted model switch/fallback; no-native-continuation limitation; read-only/no-tools and fresh lifecycle/approval boundaries; child/non-target exclusion; saturated project/skills and small-budget failures; Unicode/omission bounds; no inline expansion or inherited learning proof; and clear/new/fork semantics. DTO shape and Backend A's 126 tests are not evidence of those behaviors.

**Source-read basis:** `src/advisory-context.ts:47–72` currently tail-truncates project/skills/memory/plan and tracks complete skill spans; `src/context-budget.ts:1` supplies the 120,000-character default. `src/agent.ts:419,438–450` shows independent inline allowance and per-request construction/tool-output compaction. `src/runtime.ts:703–730,992–1022` preserves save/cleanup order; `884–906` restricts fallback adoption/context sharing. `src/provider/openrouter.ts:359–361,507–523` separates request advisory from persisted conversation; OpenAI `136–149` supplies per-request instructions, and Local `54–61` forwards the request through OpenRouter. TUI `controller.ts:145–147` clears only display; direct CLI `cli.ts:1223–1236` clears messages/tool history/continuation while preserving other session fields. These inspected seams support this minimal policy; they are not implemented B1 support.

**Execution status unchanged:** this follow-up used source reads and two documentation patches only. No terminal/build/test command, approval retry or workaround was attempted. B1 implementation/testing may proceed under this resolved contract once an interactive approval-capable execution turn is available; production learning and W8–W10 acceptance remain open.
