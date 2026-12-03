# Skills Hub — bounded W2/W4/W5 acceptance addendum

Date: 2026-11-24. Scope: development CLI + real Electron host/IPC/React, bundled reviewed skills only. This supplements the [work plan UI/UX handoff](2026-11-24-extension-management-workplan.md#uiux) and supersedes its remaining W2/W4/W5 evidence gaps, not its earlier passing evidence. No independent Reviewer verdict has been issued. This is not completion of overall Phase 3 or a release gate.

## Acceptance matrix and results

| Boundary | Actual evidence | Result |
| --- | --- | --- |
| Shared authoring/Hub ownership | `tests/core/extension-contention.test.ts`: hold a real Hub install under its mutation lock; separate Node processes call actual `SkillManager.create/edit/archive/delete`; each reports busy and preserves authored bytes. Cancel the held Hub request; assert CANCELLED, no installation/lock residue, successful subsequent authoring, and stale Hub install cannot adopt/overwrite that authoring. | 4/4 Node tests |
| Simultaneous same-ID writers | Same core file: actual authoring and actual Hub install race; exactly one succeeds and final bytes belong to that winner. | 1/1 Node test |
| USER/PROJECT identity at runtime | `tests/frontend/e2e/extension-boundaries.spec.ts`: real CLI installs USER `quick-notes`, real Desktop selects USER and PROJECT documents of the same ID with different digests. Actual Local provider request includes both. External CLI update does not rewrite saved intent; next run retains PROJECT but excludes stale USER. Explicit Desktop reselection includes the new USER bytes; CLI removal again leaves PROJECT active and unchanged. | Real Electron PASS; session JSON, files and provider system messages asserted |
| Stale confirmation | Desktop previews/opens update dialog; a separate real CLI process commits the update; Desktop confirmation refuses the now-stale revision, preserves committed bytes and saved selection intent. | Real Electron PASS |
| Modified installed bytes | Desktop previews/opens remove dialog; disposable installed file is externally edited; confirmation refuses with local-change protection. Real CLI removal also refuses `MODIFIED_INSTALLATION`; edited bytes survive both. | Real Electron + CLI PASS |
| Source pin changed | Desktop previews/opens update dialog; only a disposable **copy** of the bundled catalog is corrupted; confirmation refuses source-pin mismatch and preserves installed bytes. Real CLI show refuses `SOURCE_CHANGED`. | Real Electron + CLI PASS |
| Two profiles/workspaces | Alpha and beta have separate disposable HOME/config/profile/workspace roots. Beta CLI sees no alpha install; real beta Desktop cannot list alpha session, has no USER skill/selection, and its explicit same-ID PROJECT selection supplies only beta content. Beta install/remove does not touch alpha bytes or intent; beta CLI cannot activate into alpha's saved session. | Real Electron + CLI PASS |
| Computed contrast | Same E2E file: real Settings theme/mode/save controls, actual Hub inventory/verified preview, install modal and actual source-change error state. All 13 supported palettes × Light/Dark measured. | 1/1 real Electron test; 1,352 samples, zero failures |

The matrix is deliberately bounded, not every authoring/action/update permutation or every profile × workspace cross-product. The held-lock/cancellation cases are **Node service/authoring tests**, not Electron tests. Existing lifecycle/restart/decline/reverse Desktop→CLI coverage and earlier core/host/renderer tests remain separate evidence in the work plan; they were not renamed or rerun as part of this addendum.

The new composition scenario sends exactly five credential-free Local loopback requests: both scopes, stale USER after update, explicitly reselected USER, removed USER, and beta PROJECT. Management CLI `fetch` is forbidden; renderer HTTP(S) requests are detected as failures; the loopback fixture rejects unexpected route/auth/oversize input. This is bounded fixture egress evidence, not an OS-level network audit or external-provider acceptance. Context inclusion does not establish model compliance or task success.

The fixture is still `tests/fixtures/desktop-real-host-app.mjs` with the production host, main, bridge, preload and controls. The new test copies generated runtime, catalog and Desktop assets into scratch, then uses that package copy for both CLI and Electron. It marks only its disposable workspace initialized to skip unrelated general-fixture probes. It never edits the real catalog or loads a fake host. No real credentials, `.env`, real profile, dependency installation, git staging/commit/reset, plugin or learning implementation.

## Measured contrast defect and narrow correction

Initial actual Electron measurement was RED: **130 failures / 1,170 samples** in preview panel/modal. Inherited `.knowledge-detail dt { opacity: .6 }` compounded secondary text color; inherited paragraph opacity `.8` also pushed some light-theme text below 4.5:1. Examples: Dragon Dark metadata **3.419:1**, Dragon Light metadata **2.486:1**, Solarized Light modal paragraphs **3.994:1**. Extending measurement to the actual error state additionally found Everforest Dark Retry text **4.176:1** because it inherited the error color on a different button surface.

Only production file changed in this acceptance pass: `desktop/src/skills-hub.css`. Hub metadata and paragraphs now avoid those inherited opacity reductions; the error Retry button uses the standard foreground. Scoped selectors outrank the later-loaded knowledge stylesheet. No palette-wide, Installed-editor or runtime change. An initial equal-specificity correction did not override that later CSS and remained RED; no unsuccessful run was counted as GREEN. Fixture package-manifest discovery and disabled-preview setup errors were corrected in test setup, not treated as product defects.

### Method

The browser reads `getComputedStyle()` for each rendered direct-text element in the Hub preview panel, install modal and error panel. It composites text/background alpha and ancestor group opacity over their actual solid background chain. Unmodelled background images fail the probe instead of being guessed. It computes WCAG 2.x sRGB relative luminance (linearize at 0.04045, weights 0.2126/0.7152/0.0722) and `(Llighter + 0.05)/(Ldarker + 0.05)`.

All sampled text conservatively requires **4.5:1**, including headings. Disabled controls are explicitly excluded. For one real keyboard-focused control per region/palette, the test requires `:focus-visible`, a non-none outline at least 2 px wide, and outline versus its adjacent parent background **3:1**. The panel is measured before opening the modal, avoiding sampling the visually occluded panel behind the backdrop. The 78 keyboard-focus samples and 1,274 text samples all pass. Ratios below are display-rounded; assertions use unrounded values.

| Palette | Dark min text | Dark min focus | Light min text | Light min focus |
| --- | ---: | ---: | ---: | ---: |
| Dragon | 7.287 | 7.089 | 5.551 | 5.656 |
| Dragons Blue | 5.423 | 9.545 | 5.359 | 7.369 |
| Nous | 7.368 | 8.095 | 5.548 | 6.263 |
| GitHub | 7.303 | 8.783 | 5.895 | 5.922 |
| Catppuccin | 6.330 | 7.296 | 4.910 | 4.452 |
| Everforest | 4.813 | 5.408 | 5.280 | 4.891 |
| Solarized | 5.614 | 6.989 | 5.388 | 4.323 |
| Classic | 6.669 | 8.384 | 5.599 | 5.554 |
| Midnight | 7.599 | 8.140 | 5.341 | 6.018 |
| Ember | 7.325 | 9.467 | 5.471 | 6.312 |
| Mono | 7.398 | 12.944 | 5.895 | 12.635 |
| Slate | 7.308 | 7.683 | 5.391 | 6.216 |
| Cyberpunk | 7.693 | 12.008 | 5.660 | 6.711 |

Global minima: text **4.812682673951181:1**, focus **4.32339437391273:1**. These are scoped computed-color and keyboard-indicator checks, not pixel/screenshot inspection, screen-reader acceptance, forced-colors/high-contrast testing, all possible custom appearance/scale combinations, every loading/empty/selected state, or whole-application WCAG conformance. Earlier modal keyboard/overflow evidence remains in the work plan.

## Exact focused verification

All tools were existing local binaries; no package-manager/install command was run. Final checks ran through Python `subprocess.run` with `TMPDIR=<home>/.hermes/profiles/naxoziwus/cache/scratch` and a disposable `TemporaryDirectory` assigned to HOME/USERPROFILE/XDG_CONFIG_HOME; each CLI/Electron fixture further receives its own allowlisted environment. Final command argument sequences:

```sh
./node_modules/.bin/tsc -p tsconfig.json
./node_modules/.bin/tsc -p tsconfig.test.json
node --test .test-build/core/extension-contention.test.js
./node_modules/.bin/vite build --config desktop/vite.config.ts
./node_modules/.bin/playwright test --config desktop/playwright.config.ts tests/frontend/e2e/extension-boundaries.spec.ts --output test-results/hub-boundaries-final
```

Results: both TypeScript compilations PASS; **5/5 Node tests**, Vite PASS (existing >500 kB chunk warning), **2/2 real Electron tests**, 17.0 s total. `./node_modules/.bin/tsc -p desktop/tsconfig.json` also passed earlier in this pass; subsequent production change was CSS only. No full `release:check`, unrelated renderer/frontend suite, live provider or package acceptance was run.

Raw local evidence (generated, ignored test artifacts):

- Initial RED: `test-results/hub-boundaries-red/extension-boundaries-Hub-c-25cca-upported-light-dark-palette/hub-contrast.json`.
- Final GREEN: `test-results/hub-boundaries-final/extension-boundaries-Hub-c-25cca-upported-light-dark-palette/hub-contrast.json` and its `hub-contrast` Playwright attachment.
- Final Playwright run: `test-results/hub-boundaries-final/.last-run.json`; bounded original-host command-type trace attached as `boundary-host-command-order` (last app lifetime, not a complete cross-restart trace).

The table above retains the final aggregate if generated test results are later cleaned. Reproduce with the permanent test source and fresh built assets, not archived generated JS.

## Status and remaining gates

W2, W4 and W5's **bounded development-slice acceptance** is satisfied by this matrix plus the earlier unchanged work-plan evidence. `[x]` on those items means that scope only. It does not assert exhaustive concurrency/filesystem adversary support or all UX states visually accepted. Independent review remains pending. Full release/package/security regression gate, installed-app usability, signing/notarization, live external-provider acceptance and Windows/Linux are separate unrun gates. W6+ plugin/learning work and overall Phase 3 product delivery remain open.
