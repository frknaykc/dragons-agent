# App-specific pixel motion

## Context
User approved continuing the app-specific motion preference. Scoped continuation of the pixel background, not a release milestone. Existing macOS reduced-motion behavior must remain the default; explicit app choices must not change system settings. Implementation stays single-agent because these are coupled, small changes.

## Work items
- [x] [backend] Add validated `pixelMotion` customization: `system` (legacy default), `animated`, `reduced`, `static`; preserve legacy wire shape and existing save/discard/profile ownership.
- [x] [frontend] Subscribe canvas lifecycle to the draft preference. Animated overrides OS reduction; reduced uses slow idle movement at most 15 fps with no pointer/ripple effects; static never schedules animation. System follows OS, rendering static when OS requests reduction.
- [x] [ui] Expose choices under Appearance > General with explicit descriptions, live preview and existing Save appearance/Discard behavior. Settings search includes motion/pixel terms.
- [x] [tests] Cover explicit overrides, live changes, cleanup, hidden routes, legacy validation, invalid values, save/discard and real Electron restart persistence with OS reduced motion enabled.

## API contracts
No new IPC, network, dependency or authority. Existing partial customization contract gains one bounded enum.

## Backend
`src/desktop-appearance.ts` adds a bounded enum and the renderer default. Parsing preserves absent legacy fields rather than migrating profiles. Existing settings service remains the only persistence path. Parser tests cover all modes and malformed values; service coverage includes restart, legacy saves, profile isolation and rejected writes preserving file bytes.

## Frontend
`PixelBackground` subscribes to the customization draft and replaces only the canvas effect when motion changes. Animated bypasses OS reduction for idle and pointer paths consistently. Reduced uses one-fifth time progression and a 15 fps drawing cap, without mouse interaction. Static schedules no RAF. Hidden-document, inactive-route, palette and disposal behavior remains intact; inputs are not remounted.

## UI/UX
English labels follow the existing interface. Keep system behavior as default; never silently override accessibility settings.

## Review
Scoped acceptance completed on 2026-11-24:
- RED before implementation: three new frontend regressions failed (missing motion control, rejected enum, reduced mode not scheduling); 16 existing tests passed.
- App and test TypeScript builds, Desktop TypeScript and Vite production build passed. `pnpm build:tests` initially aborted in pnpm's automatic dependency-install preflight (`ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY`); no dependency reinstall was authorized. The exact package build/test-build constituent scripts and local compilers were then run directly, successfully.
- Host appearance/settings: **22/22** passed. Six focused frontend files (pixel background, appearance, navigation, layout workspace, preferences, library): **42/42** passed.
- Real Electron: appearance **2/2**, sidebar metrics **1/1**, and expanded pixel background **1/1** passed. The first pixel E2E attempt timed out because the test assumed the Appearance category survived Settings remount; the test now explicitly opens Appearance on both returns. Only that changed test was rerun; previous passing evidence remains valid.
- Electron verifies explicit animation and pointer effects under emulated OS reduction, reduced mode without pointer effects, static mode despite OS no-preference, system mode transitions, preserved drafts, and real host profile persistence across Electron restart.
- `git diff --check` passed. Source self-review completed; no independent reviewer was dispatched for this small coupled continuation.

No macOS setting change, user app restart, installed-package update, live-provider test, commit or release. This is not full-suite/release acceptance; the previously recorded unrelated provider-status Settings test remains outside scope. Vite's existing large-chunk warning remains non-blocking.
