# Desktop snapshot frontend F2 — preview, consent, fork and separate Open

Date: 2026-11-25. **Finite F2 acceptance: PASS.** Parent accepts independent read-only review `deleg_0dfc92a8` after sequential UI/UX corrections; no confirmed in-scope blocker remains. This is not W8–W10 or release acceptance. F1-R1 parent acceptance of `deleg_a696f3cb` is retained; W8–W10 remain partial, W11/W12 and production learning pending/off.

## Parent acceptance — 2026-11-25

- Parent verified the original F2 source/artifact/bundle manifest before UI/UX. After the focus-return and dialog-specificity corrections, parent rechecked the UI/UX manifest `e1b4d1e3b8a98d6a1d98cda0c7730c4fcfa7926169dbfec6573752d4095c8232`: 9 sources, 20 artifacts, 3 bundles and 7 runtime inputs matched, including after the independent review. Current affected tests are **75/75**; original **121/121 frontend and 87/87 renderer** remain historical scoped evidence, not reruns on the latest frontend snapshot.
- Reviewer independently inspected F2 lifecycle/consent/publication/Open semantics, the UI/UX repairs, surrounding host/controller paths and Electron harness assertions. Review left 58 tracked file hashes and 479 status records unchanged at HEAD `470aa97313db3dcbaa68e8f5c1deae53e02cbc4c`; no reviewer tests/builds/launches or writes occurred.
- Isolated real Electron supports the bounded three-size modal/history/focus and preview→fork→separate Open claims in the [UI/UX handoff](2026-11-25-snapshot-uiux-handoff.md). All-theme/VoiceOver/ContextReader live matrix, restart/installed-app, live-provider, platform and release gates remain open. No lost-operation reconciliation was added.
- Candidate/pending statements below describe the original implementation checkpoint and are superseded only for finite F2 acceptance. These parent documentation updates occur after the verified snapshot; historical manifests remain unchanged.

## Scope and ownership

Repository `<home>/Desktop/DragonsAgent`, branch `main`, HEAD `470aa97313db3dcbaa68e8f5c1deae53e02cbc4c`. Broad pre-existing staged/unstaged/untracked work was preserved. No staging, commit, reset, stash, dependency install/change, publication, `.env` access or real-provider/profile mutation. Generated output was produced only by compilers/Vite, never hand-edited.

Changed/created files in this slice:

- New `desktop/src/SnapshotFork.tsx` — local private preview/consent and separate body-free publication outcome.
- New `desktop/src/snapshot-fork.css` — bounded modal/text/outcome layout, existing theme tokens.
- Modified `desktop/src/App.tsx` — stable snapshot workflow mount beside retained Workspace; existing F1 route visibility/key unchanged.
- Modified `desktop/src/SidebarSessions.tsx` — explicit accessible Import session snapshot entry.
- Modified `desktop/renderer.js` — shared existing guarded resume path and separate Open delegate.
- New `tests/frontend/snapshot-fork.test.tsx` — 40 frontend scenarios.
- New `tests/frontend/snapshot-fork-bridge.test.tsx` — 1 real component→bridge→service integration scenario.
- Modified `tests/desktop/desktop-renderer.test.ts` — event fixture forwards event payload; Open guards/rejection/success regression.
- Modified `README.md` — user-visible creation/uncertain-outcome documentation.
- Modified `docs/dragons-web-dev/2026-11-24-extension-management-workplan.md` — only Frontend section.
- New `docs/dragons-web-dev/2026-11-25-snapshot-frontend-f2-handoff.md` — this handoff.

No trusted host, snapshot contract/service, provider, CLI or runtime production code was changed. Accepted F1 Workspace/ImportedHistory/routing-test hashes remain unchanged; App's added stable sibling is intentional. No frontend rewrite or new package.

## Actual flow and contract

1. User chooses a saved source and explicitly requests preview. Existing IPC is `session_snapshot`, with the **currently attached** nullable `sessionId`, not the source ID, and content JSON `{ action: "preview", sourceId, selection: null }`. Null means current trusted host defaults; never silently inherit source provider/model. Change defaults in existing Settings and inspect again for another model.
2. `validateSessionSnapshotResult` validates the result against that exact request. Literal React text displays bounded history, copied title/tags, provenance/unknown source age, omissions with UTF-8 byte units, separate UTF-16 runtime formatting budget, expiry, resolved selection, untrusted/redaction limits and immutable per-request/context/cost disclosures. No Markdown/HTML/link activation, file expansion, composer/message/native-continuation insertion, query-cache/localStorage or private-body logging.
3. Fresh explicit checkbox approval is bound to the returned preview. Fork content is exactly `{ action: "fork", sourceId, expected: preview.pin, selection: preview.selection, confirmed: true }`. A synchronous pending-outcome guard prevents duplicate publication clicks. No renderer workspace/profile/receipt identity or tool authority is supplied.
4. Private preview/consent clears on request replacement/error, same-ID attach, switchback, route/pane/profile/connection changes, source-list/source selection, defaults/model changes, busy transitions, close/unmount/pagehide and expiry. Request sequence plus exact source/attachment and presentation lifecycle reject late private responses. Workspace is host/window-owned, not a renderer-selectable authority field.
5. Publication outcome survives dialog/navigation invalidation without retaining historical bodies. Committed target/durability are shown separately, including durability-unconfirmed as a **commit**, not failure. `COMMIT_UNKNOWN` preserves allocated target ID; missing/malformed/failed transport replies conservatively mean uncertain publication. These states do not offer fork retry/automatic Open/rollback/deletion/lock repair.
6. Distinct **Open created session** dispatches `dragons:snapshot-open` to the existing guarded resume controller. Draft, busy, refreshing, session-loading, disconnect and actual host validation still apply. No auto-attach/run. Open failure keeps the committed ID and retries only Open. Profile/connection scope changes disable this outcome's Open.

Source remains untouched, including execution lock; only eligible user/assistant text and bounded metadata are copied, with no recursive inherited history, approvals/native continuation/tool state/learning/skills/plan inheritance. Clear/new semantics and accepted F1 history-reader ownership remain unchanged.

## Verification and exact commands

Commands used local binaries with repository cwd. Final runs explicitly exported:

```sh
export HOME=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-frontend-f2-20261125/home
export USERPROFILE=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-frontend-f2-20261125/home
export XDG_CONFIG_HOME=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-frontend-f2-20261125/config
export TMPDIR=<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-frontend-f2-20261125/tmp
```

Focused behavioral RED, before entry implementation:

```sh
./node_modules/.bin/vitest run --config desktop/vitest.config.ts tests/frontend/snapshot-fork.test.tsx
```

`red.log`: **1 failed**, missing accessible Import entry (behavioral RED, not setup failure). Initial happy-path GREEN: **1/1**. Expanded regression attempt: **31 passed / 6 failed**; these were fixture/assertion issues (Radix hides outside-dialog accessible names, disconnect clears presentation attachment, focus restoration is asynchronous), not six proven production defects. Corrected suite plus real bridge: **38/38**. Three further empty/sessionless/out-of-order cases were added and passed in the final suite. Two added-test TypeScript errors (null passed to string attachment helper, mock-call tuple access) were corrected before final compilation.

Final affected frontend command:

```sh
./node_modules/.bin/vitest run --config desktop/vitest.config.ts tests/frontend/snapshot-fork.test.tsx tests/frontend/snapshot-fork-bridge.test.tsx tests/frontend/imported-history-routing.test.tsx tests/frontend/imported-history.test.tsx tests/frontend/presentation.test.tsx tests/frontend/feedback.test.tsx tests/frontend/composer-context.test.tsx tests/frontend/shell.test.tsx tests/frontend/navigation.test.tsx tests/frontend/layout-workspace.test.tsx tests/frontend/sidebar-sessions.test.tsx tests/frontend/session-context-menu.test.tsx
```

**121 passed / 0 failed across 12 files**, including 41 F2 cases and accepted F1 router/history/clear, presentation/composer/shell/navigation/layout/session regressions. `affected-frontend-final.log`; exact command/environment/exit status in `final-command-records.json`.

Static/controller commands:

```sh
./node_modules/.bin/tsc -p desktop/tsconfig.json --pretty false
./node_modules/.bin/tsc -p tsconfig.test.json --pretty false
node --test .test-build/desktop/desktop-renderer.test.js
```

Both compilers **exit 0**; Desktop compiler includes frontend tests. Test compiler built the changed renderer test before execution. Renderer **87 passed / 0 failed**, including real controller Open guards, host failure, successful attachment and no create/send/fork mutation. Logs: `desktop-tsc-final.log`, `test-tsc.log`, `renderer.log`. Existing passing renderer/test-compiler evidence was retained after later frontend-test/documentation-only edits rather than rerunning unchanged gates.

The real bridge test uses isolated scratch session store, actual DesktopBridge/host adapter/snapshot service from existing compiled runtime, and deterministic no-credential provider. It checks source file and held lock byte equality, fresh target with empty active messages/current host-selected model, unchanged original attachment and zero provider calls. It is a focused frontend integration test, not a new API/backend-wide acceptance claim.

Current production bundle:

```sh
./node_modules/.bin/vite build --config desktop/vite.config.ts
```

**Exit 0**, Vite 8.3.5, **3319 modules**. `index.html` 0.64 kB, `style.css` 126.94 kB, `renderer.js` 1254.55 kB. Existing >500 kB chunk-size warning remains. `vite-final.log` and current three output hashes below; this is current F2 bundle evidence, not the historical F1 build.

Scoped `git diff --check -- <the ten source/document paths in the manifest>` **exit 0**. Frontend-only plan boundary hash equals baseline. An initial ambiguous plan heading patch was rejected without changing files, then corrected with unique context. No denied approval or unrun required focused command remains.

## Evidence and hashes

Evidence directory: `<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-frontend-f2-20261125`.

Manifest: `verified-manifest.json`, SHA-256 **`f25dfcc053fe0dd0c2069c459c29bd481b0a9874439944efc4c71fc97a60acf1`**. It records **10 source/document hashes, 16 artifact hashes and 3 bundle hashes**. This handoff is intentionally outside that manifest to avoid a circular digest; final verification records its separate hash.

### Source/document SHA-256

| Path | SHA-256 |
|---|---|
| `desktop/src/SnapshotFork.tsx` | `10808adb83112932b834a122714a328c20fcbb03f5b526ae6ad236cfc9d23fa1` |
| `desktop/src/snapshot-fork.css` | `fedd200328a1d2221cfae715113d0cfa171941e5ebd01a72abbd9885d10bbdfb` |
| `desktop/src/App.tsx` | `88b54c82fe7c7dbe0c2d4a498000897a3515b1a8a9049a5511b4ef9bc5437e03` |
| `desktop/src/SidebarSessions.tsx` | `d4762905033569848b804226dea7d439170e611a8c88750ad859368bcfc70209` |
| `desktop/renderer.js` | `8f44703b2b0ff702a89a0f26364cdf8a420b6412e60973beef70df0c2cfdf644` |
| `tests/frontend/snapshot-fork.test.tsx` | `4f960b4a998de06d92d0f3c0b8f420997fc1f3dd02ef2790250f4cba5940aaef` |
| `tests/frontend/snapshot-fork-bridge.test.tsx` | `611efe87513a95bc6b9618c302fe41ae7fc369d4ed40d6bfd743cbd24b9cbccb` |
| `tests/desktop/desktop-renderer.test.ts` | `595e9f474caf3afec3eaba6d599070dbdae8fc152bb9cee05a61bbd82bbd4dc5` |
| `README.md` | `0acd3778b3e385e41d0711c49c00bc8cb656ea36ebc3308a49228f8312e30cf2` |
| `docs/dragons-web-dev/2026-11-24-extension-management-workplan.md` | `c9ec4aedbf18bf7c3fe9ea55148af31fdaeb00a5e6a4ec416854d39b0d339ff3` |

### Current bundle SHA-256

| Path | SHA-256 |
|---|---|
| `desktop/ui/index.html` | `5e45c76c5b5fb6aed080dd8f41c9ffe6b857418fefa26a15b10c7be12b77c4fd` |
| `desktop/ui/style.css` | `f35ab1d2c96cd130e9982c4214e60a99c4e8a30cfaa5cc95e3a4f0b2a34b7116` |
| `desktop/ui/renderer.js` | `cb979b7ac4d5dd815057751e60162d526af34f54025ab709730e4ddfecc1ca11` |

All individual artifact hashes, including initial RED/failures and final passes, are in the manifest. `preservation-check.json` verifies original F1's 13/13 and F1-R1's 8/8 artifacts unchanged, as well as unchanged accepted private-reader/router-test sources outside the intentional App addition. Prior manifests remain `3fd89e510db72e83bd864e86becea9063471a5391eedd852bf0510edc51adebe` and `0aa62c0762ca503a4a80301c0bc4d9f4465c983b8c0cbf78f898bffe5d38cef9`. Upstream API 28/28/backend 140/140 remain historical independently accepted evidence, not this slice's tests.

## Remaining gates and limits

- Parent source/evidence verification, then sequential UI/UX and independent review. This candidate does not close W8–W10, W11/W12, production learning or release gates.
- No live Electron, installed-app, actual visual/contrast/narrow-window, OS keyboard/focus-trap, real process-restart, provider or platform/release acceptance. jsdom verifies route lifecycle, Escape/return focus, literal DOM and protocol behavior, not pixels or actual restart durability.
- Existing protocol has only preview/fork, no lost-operation reconciliation. Unknown publication blocks repeated creation in the mounted window; closing/reloading loses ephemeral notice. With an allocated ID, user may inspect saved sessions in the original profile/workspace separately. With a lost reply and no ID, this UI cannot establish which target was created. No new recovery authority or retry fiction was introduced.
- Source changes not observable in the current list are still rejected by authoritative host pin/digest checks at confirmation; renderer invalidation is correlation, never authority. UI cannot prove current-request inclusion, latest source state, exact token price or actual other-context displacement.
- No full release suite, unrelated API/backend suite, audit or live acceptance was rerun. The bundle size warning remains; no code-splitting redesign was attempted.
