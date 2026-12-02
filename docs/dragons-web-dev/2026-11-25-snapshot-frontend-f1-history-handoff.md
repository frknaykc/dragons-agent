# Desktop snapshot frontend F1 — retained-history handoff

Date: 2026-11-25. **Finite F1 acceptance: PASS. Parent accepts independent repair review `deleg_a696f3cb`, closing MEDIUM F1-R1 from `deleg_8eacdefc`. F2 may begin.** W8–W10 remain partial; W11/W12 and production learning remain pending/off.

## Parent acceptance — 2026-11-25

Parent verified the repair manifest (4/4 source and 8/8 artifact hashes) and logged RED 5 failed/1 passed, repaired routing 6/6, affected frontend 71/71 and renderer 86/86. Independent read-only review `deleg_a696f3cb` found no remaining blocker in the repair and impacted boundaries. HEAD `470aa97313db3dcbaa68e8f5c1deae53e02cbc4c`, branch `main`, 473 status records and six scoped files were unchanged during review; scoped manifest digest `6aa548488793012fa43dfb9e7a3d52d15c7a157871392560dfe7a9d37d61484c`. Review also checked that the original F1 artifacts and unaffected scoped sources remained unchanged.

Actual router visibility/key now covers both private readers without unmounting the controller island. Back/forward behavior was source-traced, not directly exercised by the six new tests. Reviewer ran no tests/build; compiler exit-zero remains implementer evidence, and the pre-repair Vite bundle remains historical. Earlier review-pending statements below describe the implementation handoff and are superseded only for this finite F1 acceptance. No live Electron, visual, process-restart, whole W8–W10 or release acceptance is implied.

## F1-R1 correction — actual router lifecycle (2026-11-25)

Confirmed root cause: `HashRouter`/`useNavigate` uses `history.pushState`, which does not dispatch `hashchange`. App hid but retained Workspace, Inspector and Context's SessionDetails. The Context history reader kept its previously delivered body in React state and hidden DOM. The hash check guarded late delivery only; it could not clear an existing body. The original manual-hashchange tests did not cover this real path. The conversation reader also reused its body across a batched away/back when final visibility stayed true. The original broad navigation claim below is superseded by this correction, not retroactively proved by its old test totals.

Minimal affected-class fix:
- `desktop/src/App.tsx`: supply actual React Router `location.key` alongside route visibility to the retained Workspace.
- `desktop/src/Workspace.tsx`: route-scoped `ImportedHistoryRoute` context covers **both** history consumers, including Inspector → ShellPanels → SessionDetails. Null visibility removes their private readers; route identity keys only the private reader, never the controller DOM island.
- `desktop/src/ImportedHistory.tsx`: non-router-safe default context, keyed private reader and layout-effect cleanup. Route commit removes the old body and synchronously marks its request closure dead; an unchanged final pathname/target still gets a new reader after batched pushState navigation. Return always starts a fresh read. Existing request sequence/target/session-generation guards remain. No pushState monkeypatch, synthetic hash event, router hook in standalone panels, new host protocol, metadata refactor or F2 UI.
- New `tests/frontend/imported-history-routing.test.tsx`: six regressions use actual HashRouter/useNavigate and **real App → Workspace → Inspector → ShellPanels → SessionDetails**. Only controller startup and the unrelated preferences page are mocked. Tests assert delivered body removal from the entire document including hidden DOM, preserved prompt node/draft, no history reads away, fresh read on return, stale success/error rejection and repeated same-batch away/back for Context and conversation readers. The test also confirms navigation emits no hashchange; it never dispatches one.

**Behavioral RED before implementation:** new tests executed successfully as tests, **5 failed / 1 passed**. Failures showed Context's hidden `<pre>` remained, Context failed to reread after return, and both conversation race variants retained their body on a batched round trip. No setup failure was counted as RED. After the three-file fix: **6/6**, followed by affected frontend **71/71 across 8 files**, both TypeScript checks exit 0, and renderer **86/86**. The renderer suite was rerun because the controller-owning Workspace composition and reader effect lifecycle changed; production renderer/facade files were not edited.

Evidence directory (separate from all original F1 artifacts):
`<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-frontend-f1-r1-20261125`

Exact commands from repository root, each under disposable isolation:

```sh
E=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-frontend-f1-r1-20261125
export HOME="$E/home" USERPROFILE="$E/home" XDG_CONFIG_HOME="$E/config" TMPDIR="$E/tmp"
# Before the fix (exit 1 → red.log), then after it (exit 0 → green.log):
./node_modules/.bin/vitest run --config desktop/vitest.config.ts tests/frontend/imported-history-routing.test.tsx
# Exit 0 → desktop-tsc.log:
./node_modules/.bin/tsc -p desktop/tsconfig.json --pretty false
# Exit 0 → affected-frontend.log:
./node_modules/.bin/vitest run --config desktop/vitest.config.ts tests/frontend/imported-history-routing.test.tsx tests/frontend/imported-history.test.tsx tests/frontend/presentation.test.tsx tests/frontend/feedback.test.tsx tests/frontend/composer-context.test.tsx tests/frontend/shell.test.tsx tests/frontend/navigation.test.tsx tests/frontend/layout-workspace.test.tsx
# Exit 0 → test-tsc.log, renderer.log, diff-check.log respectively:
./node_modules/.bin/tsc -p tsconfig.test.json --pretty false
node --test .test-build/desktop/desktop-renderer.test.js
git diff --check -- desktop/src/App.tsx desktop/src/Workspace.tsx desktop/src/ImportedHistory.tsx
```

Current four-file source and eight-artifact hashes are in `verified-manifest.json`, SHA-256 `0aa62c0762ca503a4a80301c0bc4d9f4465c983b8c0cbf78f898bffe5d38cef9`. Key log SHA-256:
- `red.log`: `605302e8bfa28eb1edf745886b30f8ec13fc3bdf1732a87c9aaace8afa056e14`
- `green.log`: `58352bf8cacc148b9254bacc4cc5137df189c077c97bfb429c24149e26dd7d61`
- `affected-frontend.log`: `4fdf83588da205a899d029e166dd2725d70579fa3760edf010a3933bcbf0c77e`
- `renderer.log`: `7f386635ad3227883c72aa92418875ac3efd73203f5be59202a074d817c0e9aa`

Only these three production files, the new regression file, this handoff and the shared plan's Frontend correction were changed for R1. A separate `final-scope-seal.json` records final documentation hashes and unchanged non-Frontend plan fingerprint. Original F1 manifest/artifacts remain historical and unmodified; old source hashes are explicitly not current hashes for the repaired files. No backend/API/full-release rerun or Vite rebuild was performed for this repair. No live Electron, visual, process-restart or independent re-review PASS is claimed. Parent must verify this repair and obtain narrow independent re-review before F2.

## Scope and files

New:
- `desktop/src/ImportedHistory.tsx`: ephemeral read-only history projection with owned-read correlation and literal React text.
- `desktop/src/imported-history.css`: existing theme tokens, keyboard outlines and bounded wrapping/scrolling.
- `tests/frontend/imported-history.test.tsx`: 27 permanent regressions including the actual renderer/presentation seam.
- This handoff.

Modified (preserving pre-existing edits):
- `desktop/src/presentation.ts`: observable monotonic `sessionLifecycle` on attachment/reset/disconnect; correlation only, never authority.
- `desktop/src/Workspace.tsx`: history outside current messages, mounted only on visible conversation routes; Context uses its own single reader instead.
- `desktop/src/SessionDetails.tsx`: Context integration; retain only `skills`/`plan` metadata rather than the whole transcript/private history extension.
- `tests/desktop/desktop-renderer.test.ts`: current accepted service-lifetime `readIdentity()` fixture method, no relaxed assertions or host guards.
- `README.md`: user-visible F1 behavior, explicitly no F2 fork/consent/Open UI.
- `docs/dragons-web-dev/2026-11-24-extension-management-workplan.md`: **only Frontend** appended. Work-item status markers and other role sections unchanged.

No edits to trusted host, display API, runtime, CLI, renderer controller, ComposerContext, dependency manifests/lockfiles or production learning. `desktop/renderer.js` matches its captured before-hash. Generated tests/UI were produced by compilers/build, never hand-edited. No staging, resets, commits, pushes, installs, credentials, `.env`, real-profile or external writes.

## Contract and lifecycle trace

- Existing `window.dragons.request({ type: "session_transcript", sessionId })`; transcript type inferred from `createDesktopSessionService`, exact-target `validateDesktopSnapshotDisplay` reused. No protocol redesign. Existing DTO byte/16,000 UTF-16 limits stay authoritative.
- A successful owned validated `{ history: { state: "absent" } }` alone confirms absence at this read. Empty current messages, missing optional extension, failure or invalid/cross-target DTO never does. Loading, busy-deferred, unavailable, confirmed absence and retained presence are distinct; retry/refresh only read. A read failure removes the former body and warns imported context may still be sent, without a new send veto.
- `renderer.js` `useSession()` calls presentation attach/reset for create/resume/Open, including the same UUID. The new observable generation changes for each such attachment and reset. The reader pairs it with exact target and per-request sequence; synchronous subscriptions invalidate same-batch away/back transitions before React effects run. Later refresh wins over older success **and** older failure.
- `currentSession`, `sessionLifecycle`, pane, current profile, busy/stopped transitions and browser hash changes clear the local body and invalidate outstanding reads. **R1 additionally binds both private readers to real router visibility/location identity; hashchange alone was insufficient.** Requests are coalesced to a microtask after controller readiness publication. Non-workspace routes do not mount a private history reader; full workspace pages hide/unmount the conversation reader. Context mounts a separate reader, not a shared private query cache.
- Profile selection publishes busy then stopped through existing controller `controls()`; disconnect/event-loop failure and pagehide also publish stopped. `pagehide` and unmount invalidate pending delivery; cleanup removes subscriptions. Initial mount/remount always rereads, including an empty CLI-created target. The deterministic remount test is **not** live restart acceptance.
- Source ID/timestamps are literal non-clickable metadata, nullable source update explicitly unknown. Source omissions use UTF-8 bytes; display-format omissions use UTF-16 units. Display-adjusted notice and redaction limitations are explicit. No exact token accounting/current-request proof/latest-source assertion.
- Historical text is one inert React `<pre>` block, never Markdown/HTML/linkified content. Malicious HTML and file/URL/image references remain text. No source reads/expansion or implicit source/target attach/run/preview/fork. No injection into task/messages/composer/continuation/learning/localStorage/logs. Existing SessionDetails now drops unrelated transcript fields instead of accidentally caching the history body.
- Disclosures cover immutable inclusion on every request/tool turn/retry/restart, potentially billed input/context, possible project/skills/memory/plan displacement, and “Actual other-context displacement is not measured here.” Trust labeling/redaction is explicitly not a security or prompt-injection guarantee.

## Clear UX trace

Existing clear behavior is in `src/tui/controller.ts` (display-only clear and retained-advisory notice), `src/cli.ts` (ordinary messages/continuation clear and resume notices), and `src/cli/session-snapshot-command.ts` (`SNAPSHOT_RETENTION_NOTICE`). These were inspected, not modified or rerun in this frontend slice. Desktop has attachment/reset and `/new`, but no separate destructive clear/history-delete control or confirmation to retrofit. No fake control or new removal operation was invented. F1 shows the retention warning before/after display reset and on reopen, then rereads actual retained presence; failed reads do not imply removal. `/new` is snapshot-free; forks copy only current allowlisted messages, not inherited history recursively. Existing terminal confirmation/result semantics and plain CLI are unchanged.

## Original F1 verification and failures (historical snapshot)

Workdir `<home>/Desktop/DragonsAgent`, branch `main`; initial/scoped Git status checked before edits. All executions used local binaries and active-profile scratch isolation:

```sh
E=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-frontend-f1-20261125
export HOME="$E/home" USERPROFILE="$E/home" XDG_CONFIG_HOME="$E/config" TMPDIR="$E/tmp"
```

Exact executable invocations (log redirects named below; compiler/test stages were chained with `&&` where applicable):

```sh
./node_modules/.bin/tsc -p desktop/tsconfig.json --pretty false
./node_modules/.bin/vitest run --config desktop/vitest.config.ts tests/frontend/imported-history.test.tsx tests/frontend/presentation.test.tsx tests/frontend/feedback.test.tsx tests/frontend/composer-context.test.tsx tests/frontend/shell.test.tsx tests/frontend/navigation.test.tsx
./node_modules/.bin/tsc -p tsconfig.test.json --pretty false
node --test .test-build/desktop/desktop-renderer.test.js
./node_modules/.bin/vite build --config desktop/vite.config.ts
```

Final evidence:
- Desktop TypeScript **exit 0** (`final-desktop-tsc.log`), including frontend tests.
- Focused Vitest **64/64, 6/6 files** (`final-frontend.log`), including **27 new F1 tests**. Covers empty/current target, explicit absence vs unknown/error, literal hostile text, metadata/disclosures, safe retry, latest refresh, same-ID attach/detach/switch-back, route/pane/profile/busy transitions, disconnect/close/unmount, private-body invalidation, clear-retained/new-absent, Context metadata, no implicit mutation, and actual renderer `useSession()`/pagehide → real presentation generation.
- Test compiler **exit 0** (`final-test-tsc.log`). Renderer suite **86/86** (`final-renderer.log`), including existing DOM ownership/admission behavior.
- Vite production bundle **exit 0** (`build.log`); warns about >500 kB chunks (renderer 1,236.17 kB, gzip 380.24 kB). No warning suppression or broad bundle refactor.

Initial checks are preserved, not misrepresented as behavioral RED: first new-suite run was 24 passed/1 setup failure (`new URL` in jsdom was not a file URL); initial TypeScript rejected a boolean-returning `act` callback. Both test-harness issues were corrected. First renderer run was 81 passed/5 failures because its pre-existing real-bridge fixture omitted accepted `service.readIdentity`; the fixture now supplies a stable identity, with production guards unchanged. The chained Vite invocation was not reached on that failing renderer run and was run after correction. Final frontend checks are retained from the last frontend change; only the independent renderer fixture/compiler/suite were rerun afterward. No pre-implementation behavioral RED or baseline sensitivity claim is made.

No approval denial occurred. No full backend/CLI/package/release rerun, real Electron/device/provider call, screenshot/contrast gate or live process-restart acceptance. Earlier independently accepted display API **28/28** and backend **140/140** (`deleg_1655d5f0`) remain prior evidence, not this slice's results.

## Original F1 hash evidence (historical snapshot, not repaired source)

Artifacts live under the isolated `$E` directory above. `verified-manifest.json` contains the eight scoped source/document hashes below plus initial/final command artifacts (including empty compiler logs); its SHA-256 is `3fd89e510db72e83bd864e86becea9063471a5391eedd852bf0510edc51adebe`. Manifest intentionally excludes this handoff and shared plan to avoid self-referential hashes. A separate final scope seal records their hashes and the unchanged non-Frontend plan fingerprint.

| Scoped file | SHA-256 |
|---|---|
| `desktop/src/ImportedHistory.tsx` | `e2dbddeeb2ddafdfb3aefe284a281d604610b8de27a8750b00f24d6913d35536` |
| `desktop/src/imported-history.css` | `11746e1389fcf8741ee0c219ea497b88cba2b3be59c63eb5c51d75eeee623421` |
| `desktop/src/presentation.ts` | `28e4aeedf6d4209fe1c1bbd4e30ed01d1bb3cef1ab8d1dbb5d8357bd40bb1dcd` |
| `desktop/src/Workspace.tsx` | `eee0ebc52c25b7f57d208111dafe77616a0f4ec345524ec47dfaa9e0fc58172f` |
| `desktop/src/SessionDetails.tsx` | `410c533dc2b579b588a0e9b2a026bea09b869b5f32e0755bbf6ae5b690e4044b` |
| `tests/frontend/imported-history.test.tsx` | `c2937efa26a646e94e2d7d8522125e6103c04c45463c79f7006db6dd3aaea8c7` |
| `tests/desktop/desktop-renderer.test.ts` | `42646c6fdfd96e7ffe3b766464d8fb65fd0cf9f6328472835d11cdd7ccb90c41` |
| `README.md` | `eb991c5472a109255c69561336f4205d908f2d6429070d1999cf704b736ce96e` |

| Artifact | SHA-256 |
|---|---|
| `final-desktop-tsc.log` | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `final-frontend.log` | `d0e11cddd4b340fd468daf1cf2968c2a0dd6ba0f6b01d94d66a848cc38e6b1ad` |
| `final-test-tsc.log` | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `final-renderer.log` | `61852efda3706331c24c7b8bf88c14c43df3dcf304d1e956f25d747e93c0517c` |
| `build.log` | `0e1365f817f5a34bcc707ce4a45740d2fc7f0735413d643e6786c6e4e0f6c2db` |
| `initial-test.log` | `baaf5458dc2f4f8a412a3618cbc8bd79f602f07ff1662da84a834012da636d12` |
| `initial-tsc.log` | `048f24418168623cb4beee114b6ffd0fb779c4bb12bc26c33d9e4609773447d2` |
| `renderer.log` | `8167d481a758c572d540cb083fe4424d635bb8a66e8b7f4b28dfe609b9b05c7e` |

## Remaining gates

1. Parent verification and narrow independent re-review of F1-R1 completed; finite PASS accepted above. Preserve this lifecycle boundary during F2.
2. **F2**: actual preview → fresh explicit consent → pinned fork → separate Open, truthful unknown-commit UI; no automatic source/target run/attach or blind retry.
3. UI/UX polish and real Electron keyboard/focus/scroll/narrow-window/contrast inspection. Existing theme tokens and accessible controls are implemented; jsdom/build are not visual acceptance.
4. Real CLI-created target → Desktop open → clear/reopen/restart acceptance, cross-layer review and any required platform/installed/release acceptance remain open. No W8–W10 end-to-end completion or release readiness claim.
