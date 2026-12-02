# Snapshot Backend B3 — trusted Desktop backend/IPC checkpoint

Date: 2026-11-25. Status: **finite trusted Desktop backend/IPC independent review PASS accepted; frontend blocked on the read-only history presentation contract**. W8–W10 remain partial. This is not Desktop snapshot UI, release/platform acceptance, or production-learning enablement.

Parent accepts read-only review `deleg_06f1aef5`: no confirmed B3 correctness/security blocker; HEAD `470aa97313db3dcbaa68e8f5c1deae53e02cbc4c`, branch `main`, 463 Git status records unchanged. Ten scoped files and five artifacts unchanged; scoped manifest SHA-256 `6e1810209a821a1aedb4113bb680113957844d1c2e9ddb8a159070541a953028`. The eight-file implementation manifest also verifies 8/8. Reviewer inspected existing 167/167, affected 60/60 and 11/11 artifacts without rerunning gates. The missing retained-history projection is a MEDIUM frontend-acceptance blocker, not a failure of this finite preview/fork adapter scope. Next sequence: API display contract at the existing session transcript read boundary, then backend projection, then frontend consent/Open/clear implementation. No raw session/native continuation/credential/pin or authority projection is authorized; inherited history must remain separate from current messages. Historical next-role review obligations below are superseded only by this scoped acceptance.

B2 independent acceptance `deleg_e1f538ab` and its retained 159/160 + repaired 41/41 evidence remain historical prerequisites. No CLI implementation was reworked or CLI tests rerun. README's shared snapshot paragraph now distinguishes the trusted Desktop adapter from the still-missing UI.

## Implementation and authority

- New `src/desktop/session-snapshot.ts`: composes the accepted `createSessionSnapshotService` with the exact built-in store, existing canonical workspace and profile directory supplied by the host. Each bridge has its own service/pins; host policy revisions revoke consent. Current registered/configured/default selections are resolved locally, never inherited from source selection. Policy reads do not request credentials or network access.
- `src/desktop/host.ts`: owns the adapter alongside existing disposables, binds it to the actual profile/store/workspace, and invalidates consent on profile selection, settings saves and endpoint changes. Construction does not introduce a workspace picker or a snapshot root initializer. Existing host initialization behavior is unchanged.
- `src/desktop/bridge.ts`: uses the existing `DesktopSessionSnapshotCommand` and validator, including the **exact nullable attached session ID**. Snapshot commands use the real `#admitting`/`#active` reservation, not the always-readable metadata path. The source may differ from attachment and may be locked. A private object epoch rotates on create/resume (including the same ID), trusted navigation invalidation, policy/auth changes and close. Pending operations are aborted; guards check the epoch, exact attachment, bridge lifetime and actual runtime status around awaits. No renderer field constructs workspace/profile/caller authority.
- `desktop/preload.cjs`: carries the agreed command through the existing fixed `dragons:request` channel; no new generic IPC/host access surface.
- `desktop/main.mjs`: keeps the bridge owned by one authenticated window/main-frame sender and the existing owned-page origin checks. Home/route changes invalidate consent without changing runtime attachment. Navigation/disconnect invalidation is installed **before awaiting initial navigation**; only the first exact owned-page main-frame navigation is exempt from disconnect closure. Reload, unexpected navigation and disposal revoke consent and remove IPC through existing cleanup ownership.
- Snapshot replies do not resume, attach, send, refresh, roll back or retry. A known commit remains success even if cancellation/disconnect/directory durability fails afterward. `COMMIT_UNKNOWN` retains its allocated target ID and remains distinct. Outer bridge validation/lifecycle failures remain separate from domain results.
- Existing source locking, learning evidence, branch behavior, runtime transport and snapshot publication implementation were not redesigned. No API DTO redesign, new dependency, renderer implementation or production-learning activation.

Actual stack is TypeScript/NodeNext + sandboxed Electron/React, not a generic HTTP backend; repository conventions apply because the role's generic stack notes do not match it.

## Files in this checkpoint

New:
- `src/desktop/session-snapshot.ts`
- `tests/desktop/desktop-session-snapshot.test.ts`
- this handoff

Scoped edits in already-dirty files:
- `src/desktop/bridge.ts`
- `src/desktop/host.ts`
- `desktop/main.mjs`
- `desktop/preload.cjs`
- `tests/desktop/desktop-main-lifecycle.test.ts`
- `README.md`
- `docs/dragons-web-dev/2026-11-24-extension-management-workplan.md` — Backend section only

The repository has extensive pre-existing staged/unstaged/untracked work. Whole-file diffs are not attribution to B3. No stage/commit/reset, dependency installation, generated-file hand edits, real-profile configuration or secret access was performed.

## Verification and evidence

Working directory: `<home>/Desktop/DragonsAgent`; Node `v22.22.3`; local installed TypeScript binaries. Artifact directory:

`<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-b3-20261125/`

The shell exported HOME, USERPROFILE and XDG_CONFIG_HOME to this directory's `home`, and TMPDIR to its `tmp`; those exports persisted across calls. A final explicit environment-only probe confirmed all four values. No full release gate was run.

### Broad affected checkpoint — exit 0, 167/167

`verification.log`, 813.335709 ms; SHA-256:
`2238f4657550d29015af7aee91e6620962d27a0fc6a83397bd8edb8ce4037246`

Exact command (group output redirected to that artifact):

```sh
./node_modules/.bin/tsc -p tsconfig.json --pretty false &&
./node_modules/.bin/tsc -p tsconfig.test.json --pretty false &&
node --test \
  .test-build/desktop/desktop-session-snapshot.test.js \
  .test-build/desktop/desktop-bridge.test.js \
  .test-build/desktop/desktop-management-bridge.test.js \
  .test-build/desktop/desktop-main-lifecycle.test.js \
  .test-build/desktop/desktop-host-isolation.test.js \
  .test-build/desktop/desktop-session-management.test.js \
  .test-build/desktop/desktop-shutdown.test.js \
  .test-build/desktop/desktop-slash.test.js \
  .test-build/desktop/desktop-voice-bridge.test.js \
  .test-build/desktop/plugin-lifecycle-races.test.js \
  .test-build/core/session-snapshot-service.test.js \
  .test-build/core/session-snapshot-persistence.test.js
```

### Final navigation change — exit 0, 60/60

After moving navigation invalidation before the awaited initial load and adding its pending-startup regression:

```sh
./node_modules/.bin/tsc -p tsconfig.test.json --pretty false &&
node --check desktop/main.mjs && node --check desktop/preload.cjs &&
node --test .test-build/desktop/desktop-main-lifecycle.test.js
```

`navigation-verification.log`, 95.102708 ms; SHA-256:
`d713756522a42ea564d22e47e043c4a6e0b54db9efd8b7365550c678fbbb6de8`

### Final snapshot fixture/coverage change — exit 0, 11/11

Added actual pending-run admission/switch-back coverage, source-byte assertions during an active run, and a stronger postcommit refresh-failure assertion:

```sh
./node_modules/.bin/tsc -p tsconfig.test.json --pretty false &&
node --test .test-build/desktop/desktop-session-snapshot.test.js
```

`admission-verification-final.log`, 315.065375 ms; SHA-256:
`60fa2fe2480e43a95024caba5a34debf7bc48e2ef7a163d0d17ccd5e2bc53288`

The first attempt at that added test failed because `createDragonsRuntime` returns a frozen facade (`Cannot redefine property: sendUserInput`). The fixture now wraps the actual bound methods in a test-only forwarding facade; real runtime/store/service behavior remains underneath controlled scheduling. This also corrected the earlier refresh-fault injection: it now explicitly proves `status()` throws while the committed result remains **confirmed**. Failed artifact `admission-verification.log` retains 10/11, SHA-256 `74062fc0dcb1ffa04ad4bb148d330047ba3d73bc3e057fbce5f7735a1e490f71`; it is not final acceptance evidence.

Early setup errors were a mistyped `tsconfig.tests.json` and a fixture missing `AgentResponse.responseId`; both were corrected. Initial new-suite evidence was 9/9. No pre-implementation behavioral RED run was captured; compilation/setup failures are not represented as RED proof.

The final evidence is **167/167 plus affected 60/60 and 11/11 reruns**, not a fabricated single all-tests final run or an additive distinct-test count. Unchanged passing groups were retained rather than repeated.

### Proven scope

Real service + disposable built-in store/runtime, actual host composition, preload VM-to-real-bridge, and main lifecycle fixtures cover: exact/null attachment; locked different source; same-ID reattachment and switch-away/back revocation; pending/active admission rejection; close and policy changes during awaits; invalidation at publication cutoff; current host defaults and permission revocation; bounded hostile renderer envelopes/getters; fresh empty target with no attach/send; preservation of source/lock/evidence bytes; known/unconfirmed commit versus uncertain publication with one publication attempt; postcommit refresh failure; current-profile composition with zero network/keyring calls; missing-source preview without creating roots; no-workspace rejection in main IPC; startup/disposal, sender/frame/origin rejection and pre-navigation cleanup ownership.

The main tests exercise Electron lifecycle through the repository VM fixture, not a live installed Electron app. No cross-window/shared-runtime global reservation or cross-process cancellation protocol is claimed: this composes the actual local Desktop bridge's admission guard. Locked-source concurrent-process behavior remains covered by retained Backend A service tests, not a new Desktop live-provider run.

## Required next-role obligations / gaps

1. Parent independent review of this scoped checkpoint precedes any frontend work. W8–W10 remain partial.
2. Implement explicit preview → informed consent → pinned fork → **separate Open**. Preview/fork must never implicitly resume or run the target. Preserve source/binding/selection, expiry, omission, stale-history and repeated context/cost disclosures already supplied by the snapshot DTO; do not replace them with a generic success toast.
3. `COMMIT_UNKNOWN` is not an ordinary failure and must retain/display the allocated target ID without automatic retry or destructive cleanup. A committed target with unconfirmed durability remains committed. Lost IPC replies cannot be resolved by assuming no target was published.
4. **Concrete retained-history display gap:** the existing `sessionManagement.transcript()` returns current live messages only; a valid snapshot target has `messages: []` while `snapshotHistory` remains in storage. The existing public session/transcript presentation does not expose the imported-history framing/retention metadata needed when opening a CLI-created target. Re-previewing that target copies only its current messages, not its inherited history, and is not a substitute. API/Review must agree a bounded read-only display/marker seam before frontend claims complete imported-history/clear disclosures. No DTO was silently expanded here.
5. The UI must distinguish ordinary transcript/display clear from removal of imported history: history is retained and reattached per model request; `/new` creates a session without it. No remove-history operation exists. Clear/Open/restart disclosures for existing CLI-created targets remain required, not implemented.
6. Renderer tests still need consent cancellation/expiry, lifecycle invalidation, explicit Open, retained-history display and clear semantics, outer/domain errors, committed/unconfirmed/unknown presentation and reply-channel loss. Live Electron/installed-app, abrupt publication crash recovery, provider/device/platform and release acceptance remain separate.

## Final source identity

`source-manifest.sha256` contains eight source/test/README file hashes (documentation handoff/workplan excluded to avoid self-reference). Manifest SHA-256:
`15de14dd59d925a2929084345997e3b1cded381aaaa011001a597d62dd321ea9`

Scoped `git diff --check` passed before the documentation closeout; a final scoped check including both handoff documents is recorded in `closeout.log`. These read-only checks do not stage or commit the dirty tree.
