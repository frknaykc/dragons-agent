# Theme-aware pixel background

## Context
Approved scope: local animated dithered squares behind Chat and other Desktop pages, neutral idle movement, theme-accent hover/click response, no fixed purple. Existing React/controller ownership, host APIs, saved appearance and sidebar geometry remain unchanged. Single-agent implementation for this bounded presentation change; API/backend roles have no work.

## Work items
- [x] [frontend] Shared canvas lifecycle: bounded drawing and ripples, resize/zoom, theme changes, hidden-page suspension, reduced-motion static rendering and cleanup.
- [x] [ui] Integrate behind workspace and settings content, preserve opaque controls/sidebars and lower contrast behind dense content.
- [x] [frontend] Focused lifecycle/interaction regressions and real Electron coverage, Desktop typecheck and UI build.

## API contracts
No new IPC, network requests, settings schema or runtime authority.

## Backend
No backend changes.

## Frontend
Implemented in `PixelBackground.tsx`, `pixel-background.ts` and `pixel-background.css`, mounted behind the existing workspace and Settings surfaces. Canvas is decorative, inaccessible to focus and never intercepts pointer events. Input/form/dialog gestures do not create decorative click waves. The controller's workspace island stays mounted when navigating Settings; its canvas loop is explicitly stopped.

## UI/UX
Idle pattern uses theme secondary color; highlights use theme signal color. Respect OS reduced motion, dark/light themes and saved UI scale. No external assets or packages.

## Review
Scoped evidence (2026-11-16):
- RED: new Electron test failed at the missing `.workspace-body > .pixel-background` before implementation.
- Desktop `tsc -p desktop/tsconfig.json` and Vite UI build passed.
- `pixel-background`, `appearance`, `navigation`, `layout-workspace`, `preferences`, `library` frontend suites: **39/39** passed; seven new lifecycle/interaction tests.
- `pixel-background.spec.ts`, `appearance.spec.ts`, `sidebar-metrics.spec.ts`: **4/4** real Electron fixture tests passed. After strengthening the pixel test with real pointer hover/click, accent-pixel checks and wave expiry, that test passed again (**1/1**). Production source did not change between these runs.
- Dark Chat and light GitHub-theme Settings screenshots inspected: texture behind main content, sidebars/composer/cards retain readable surfaces. `git diff --check` passed.
- Known unrelated limitation: `settings.test.tsx:225` assumes exactly one `role=status` during provider loading, but the existing provider UI also renders an unknown-connection notice. A scratch copy with `PixelBackground` mocked to `null` reproduced the identical failure (**13 pass / 1 fail**); no provider source/tests were changed here. The broad settings suite is not claimed passing.
- Initial independent read-only review (`deleg_d6474b9e`) found a P2: Simple/preset layouts flatten `.workspace-body` with `display: contents`, preventing canvas measurement. Extended Electron coverage reproduced the zero-width failure before repair. Canvas now mounts under the real `.workspace.pixel-surface`; grid rules/controller DOM remain unchanged. Sidebar, terminal and status-bar input are excluded; the status bar retains an opaque theme surface.
- Expanded Electron coverage exercises Simple plus all five presets, verifies measurable canvas/changing pixels and preserved drafts, then checks 900×680 responsive Quad and resets the layout. Final gate after opaque status-bar protection passed Desktop tsc, **39/39** frontend tests, Vite build, **4/4** Electron tests and diff check (`proc_51cca3c93efb`, exit 0). Dark Chat and narrow Quad screenshots confirm the texture remains behind content.
- Scoped repair re-review **PASS** (`deleg_d6cbeb45`): real canvas parent, unchanged grid participation, opaque sidebar, input isolation and preset regression coverage confirmed by read-only source inspection. The later status-bar opacity/input exclusion was self-reviewed and covered by the final test gate; it is not claimed independently reviewed. Installed-app, live-provider and release acceptance are outside this task; no user application restart, commit or package installation.
