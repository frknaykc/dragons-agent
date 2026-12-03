# Providers and Layout editor — 2026-11-06

Mode: auto. Scope is the existing Dragons Desktop; no new runtime or external dashboard.

## Requested surfaces and ownership

| Surface | Existing path | Delivery / acceptance |
| --- | --- | --- |
| Navigation | `desktop/src/NavigationRail.tsx` | Paperclip, BotMessageSquare, AlarmClockCheck, Settings icons; accessible labels preserved |
| Providers | `desktop/src/Settings.tsx`, new provider settings surface | Accounts, API Keys, Custom Endpoint, Local; real host actions, no renderer credential fields |
| Connections | `src/desktop/bridge.ts`, host/local controls | Bounded credential-free connection metadata, native secret prompt, serialized OAuth, endpoint config revision checks |
| Model menus | `AccountModels.tsx`, `renderer.js` | Connected providers only, refresh after connection changes, stale replies rejected, explicit selection/draft preserved |
| Session defaults | Desktop bridge + renderer | Latest saved default for every unoverridden new session; existing sessions unchanged |
| Layout | new LayoutEditor + existing shell | Accessible modal, real presets/pane placement, add/remove/drag and keyboard alternatives, bounded persisted state |

## Constraints

- Real registered adapters only: ChatGPT subscription; OpenAI API, Anthropic, Gemini, OpenRouter API keys; credential-free Local/OpenAI-compatible endpoint.
- Custom Endpoint uses the existing credential-free Local adapter with HTTPS. Local accepts literal loopback endpoints. No fabricated account providers, authenticated HTTP path, download/installation, or quota guarantee.
- API keys remain in the trusted isolated secret dialog / OS store, never in Settings inputs or model/context state. References containing login challenges are not copied to fixtures.
- Endpoint/profile mutations require current revision and idle host; no real user credential/profile edits during acceptance.
- Separate implementation lanes: parent owns provider UI/controller/icons/docs; child A layout files/parser/tests; child B provider host contract/defaults/tests. Parent owns shared builds and verifies integration.

## Work and evidence

- [x] Inspect source, source/test pairs, reference screenshots and ownership.
- [x] Provider subnavigation and host-backed actions.
- [x] Connection-driven model refresh and per-new-session defaults.
- [x] Layout modal, presets, pane editor and persistence.
- [x] Focused frontend/host/controller tests, TypeScript, Vite and isolated Electron checks.
- [ ] Independent scoped review and user-facing docs/ROADMAP update.

### Repair verification

- Root, test and Desktop TypeScript checks passed. Full frontend: **281/281**; focused renderer/slash/provider-connections/auth-cleanup: **106/106**.
- Vite build and isolated Electron **3/3** passed: general routing/session/approval/cancel/resume, inspector, and Providers/Layout. The latter includes endpoint save after a layout save without manual refresh, saved defaults, drag/keyboard pane ordering and restart persistence.
- Four prior P2 findings addressed: guarded startup defaults; connection refresh after composer auth admission is released; shared revision refresh after layout save; pending reconnect lifecycle separate from existing credential presence, with X/Escape/Cancel cancellation and settled Done coverage.
- The first reconnect/layout RED run returned exit 1 without detailed captured output; it is not claimed as proven behavioral RED. The composer regression initially failed on an incorrect fixture handler and then passed using the real submit path.
- Independent repair review `deleg_059ec840` closed startup defaults, layout/endpoint CAS and reconnect cancellation, but found delayed composer OAuth completion was not observed outside the account dialog.
- Follow-up moves pending-login polling into the global connection effect (2.5 seconds, metadata only). It yields to busy/loading/stopped states, retains observation across transient read errors, and revokes late replies on disconnect/unmount. Composer `/auth` also refreshes metadata. No provider network login was exercised.
- The full-controller/global-effect regression reproduced stale `connected:false, loginPending:true` after delayed completion (behavioral RED), then passed with the repair (GREEN), including automatic model choices and draft preservation. Frontend **285/285**, renderer **81/81**, test/Desktop TypeScript, Vite and Electron **3/3** passed at that snapshot (`proc_e2a1fc1c2d3e`, exit 0).
- Review `deleg_6b6abe7e` found an in-flight metadata/busy race. A regression reproduced premature `ready` instead of deferred `idle`; both successful and failed responses now defer while busy, preserving the prior snapshot until the activity listener reloads after admission is released. Three success/error/rejection regressions pass; latest frontend **288/288**, Desktop TypeScript and diff checks pass. Unchanged renderer/host evidence remains valid. Final Vite rebuild and Electron **3/3** passed (`proc_419fbdc50f8c`, exit 0). Narrow read-only review `deleg_f3ed4560` returned **PASS**, confirming the busy race repair, pending OAuth lifecycle and renderer consumer chain. The reviewer did not run tests; build/Electron evidence was verified separately by the parent. Scoped Providers/Layout acceptance is complete; release and live-provider gates remain separate.
- README documents cancellation's removal of an existing stored sign-in. No broad release gate was run for this scoped Desktop repair.

No installed package update, publication, live provider login, native keychain acceptance, or general release readiness is implied by deterministic tests.
