# Desktop Appearance customization

## Context

Mode: auto — implement the requested Desktop customization, preserving existing runtime authority.

- React 19, TypeScript, Nanostores, Vite and sandboxed Electron; no new dependencies.
- `desktop/src/Settings.tsx` owns Settings navigation; `preferences.ts` stages profile-backed changes.
- `src/config.ts` and `src/desktop/settings-service.ts` validate and persist appearance behind revision checks.
- `desktop/renderer.js` owns session admission and imperative workspace controls. React owns chat presentation.
- Reference: six Appearance pages with nested navigation, spacious setting rows, segmented choices, theme previews and mascot cards.

Implement functional General, Theme, Typography, Window & layout, Chat display and Pet pages. Preview immediately and retain explicit Save/Discard semantics. Extend the existing appearance schema compatibly; do not read other applications' assets or profiles. Missing host capabilities must be clearly unavailable rather than simulated. No Marketplace downloads, remote embeds, native tray/translucency or invented prices. Original bundled SVG pets rather than copied reference sprites.

## Work items

- **W1** — Backward-compatible bounded appearance customization `[api]` `[backend]` `[x]`
  Rationale: existing appearance contains only five layout fields. Preserve legacy documents, strict validation, revisions and profile scope.
- **W2** — Nested Appearance navigation and six reference-inspired pages `[frontend]` `[ui]` `[x]`
  Rationale: current Appearance is a single flat form.
- **W3** — Theme modes/palettes, typography and layout live application `[frontend]` `[ui]` `[x]`
  Rationale: every active control needs a real presentation consumer and reset behavior.
- **W4** — General and chat-display behavior `[frontend]` `[ui]` `[x]`
  Rationale: connect splash/tips, message transparency/direction/outline, tool detail defaults and local reactions without changing runtime authority.
- **W5** — Bundled animated pets with selection/size/roaming and run-state reactions `[frontend]` `[ui]` `[x]`
  Rationale: no mascot currently exists; downloads and external assets are not required.
- **W6** — Regression coverage, Electron check and documentation `[backend]` `[frontend]` `[ui]` `[x]`
  Rationale: prove persistence, invalid-input rejection, live effects, responsive navigation and honest capability limits.

## API contracts

Use existing `settings_read` / `settings_save`, no additional IPC authority. New optional `appearance.customization` object is strictly validated. Omitted customization in an old client preserves saved customization. Missing customization in old data uses defaults without rewriting on read.

## Backend

Shared dependency-free bounded validation for optional customization; existing five-field appearance documents preserved. Old-client omission preserves saved customization. Empty customization resets it. Host round-trip/reopen, independent profiles, invalid values/no-write behavior and existing settings/config regressions: 27/27 passed. No runtime authority or credential changes.

## Frontend

Six nested/searchable subpages; immediate preview through Nanostores and explicit Save/Discard. In-flight hydration preserves independently edited fields. Shell/chat consume preferences rather than storing disconnected toggles. 242/242 frontend tests passed, including nine new appearance composition tests. App, tests and Desktop TypeScript checks passed.

## UI/UX

Preserve English UI conventions. Reference-inspired nested menu, breadcrumb, theme preview cards and labelled accessible controls. No implicit saving or hidden external requests.

13 bundled palettes, three original SVG pets, local font suggestions, reduced-motion-aware companion/hearts and a manual four-step guide. Native/missing capabilities have explanatory unavailable labels. Electron screenshots inspected for dark/light theme and restored workspace. At 175% scaling, the initial root viewport overflow was corrected; regression asserts the titlebar remains in view and document scroll stays zero while settings content scrolls.

## Review

The delayed first independent review reported three P2 findings: light conversation contrast, Auto direction influenced by role labels, and scaled panel pointer deltas. The contrast finding referred to CSS already superseded by light syntax/outline overrides. The other two were confirmed and repaired: RichMessageText owns its direction independently of role labels and fenced code is explicitly LTR; PanelResize divides screen-coordinate deltas by effective root zoom. Nine new frontend regressions failed against the old implementation and now pass (90%/175%, both panel kinds and both orientations, and real Chat direction markup).

After repair, 44/44 affected frontend tests and Desktop TypeScript pass. A new real-Electron conversation regression passes computed RTL with fenced code LTR, actual rendered outline/syntax contrast >=4.5:1 in Dragon Light, and pointer-following sidebar widths at 90%/175%. The production build and diff whitespace check pass. Previous packaged-entry save-close-relaunch and startup E2Es passed 2/2; these remain valid for the unchanged startup/persistence paths.

The follow-up independent read-only review (`deleg_c05c7009`) returned PASS for persistence, actual presentation effects, authority boundaries and current CSS, with no new confirmed findings. It explicitly excluded the concurrent direction/resize repairs and performed no contrast measurement. The narrow independent re-review (`deleg_a8ea6a06`) subsequently returned PASS for both repairs and their impacted callers/tests, with no confirmed defects. It performed no edits or test runs; execution evidence is the parent-run verification above. Scoped Appearance implementation/review acceptance is complete; this does not assert full reference parity or release readiness.

This scope does not establish installed-app or release readiness; no commit, packaging, publication or user profile changes were performed.
