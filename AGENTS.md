# Dragons Agent

Dragons Agent is a TypeScript/Node terminal-native coding-agent runtime. The CLI is a presentation/composition layer; the runtime owns ordered tool execution, workspace containment, cancellation, sessions, and READ/WRITE/EXECUTE authorization. Provider adapters supply model protocol and continuation handling only.

## Start here

Use the nearest relevant source/test pair and existing context. Consult `package.json` for commands/dependencies, `README.md` for user-facing behavior, `CONTRIBUTING.md` for contribution rules, and `SECURITY.md` when a safety boundary changes; these are not a mandatory per-edit reading checklist. Reread only changed or missing context. Use `IDEA.md` for product intent; current behavior is defined by source and tests.

- `src/cli.ts`, `src/cli/`: executable CLI, command parsing, interactive flow, config composition.
- `src/agent.ts`: provider-neutral loop and authoritative tool-authorization boundary.
- `src/tools.ts`, `src/apply-patch.ts`: workspace-bounded tools and patching.
- `src/provider/`: protocol adapters; `registry.ts` is the extension boundary and `builtins.ts` registers providers.
- `src/config.ts`, `src/session-store.ts`: local config and persisted continuation/session validation.
- `src/mcp-client.ts`, `src/skills.ts`, `src/memory.ts`, `src/plan.ts`: explicit local extensions/advisory state.
- `src/terminal/`: TTY rendering; preserve plain non-TTY behavior.
- `desktop/src/`: React 19/TypeScript presentation, Vite 8/Tailwind CSS 4; `desktop/`, `src/desktop/`: Electron and trusted host/IPC lifecycle. See `desktop/README.md` for frontend ownership and test commands.
- `src/read-only-git.ts`: shared non-mutating Git boundary for tools and automatic change review.
- `tests/<subsystem>/`: permanent regressions; `tests/fixtures/`: test helpers; `tests/acceptance/`: acceptance harnesses.
- `experiments/macos-native/`: native research labs, not production helpers.
- `scripts/verify-package.mjs`, `scripts/release-check.mjs`: package and release verification.
- `.github/workflows/ci.yml`: cross-platform CI source of truth.

Use nested `AGENTS.md` only when a large subsystem gains rules that would make this root file noisy.

## Environment and commands

Node.js matching `^22.22.2 || ^24.15.0 || >=26.0.0` and pnpm 11.17.0 are required. CI uses Node 22.22.2 and installs with `pnpm install --frozen-lockfile`.

```sh
pnpm install
pnpm test                 # builds, then runs compiled Node tests
pnpm typecheck            # builds app, then checks app and test TypeScript
pnpm build                # clean app build -> dist/ (.js and .d.ts)
pnpm build:tests          # build app, then compile tests -> .test-build/
pnpm dragons              # build and run the CLI
pnpm acceptance:mcp
pnpm verify:package
pnpm release:check
pnpm release:pack
pnpm desktop             # build runtime + local React assets, launch Electron
pnpm test:frontend       # Vitest/jsdom presentation tests
pnpm test:desktop-e2e    # Playwright + installed Electron, isolated fake provider
```

For a focused test, build first: `pnpm build:tests && node --test .test-build/<subsystem>/<focused-test>.test.js`. There is no separate lint script; `pnpm typecheck` is the static-check gate. Automatic CI runs the terminal/runtime and Desktop suites, frontend tests, PTY, typecheck/build and package checks on macOS Apple Silicon (ARM64) only. Both jobs verify the actual OS, architecture and Node 22.22.2 before installation/tests. Deferred platforms remain available through existing manual workflows, not current integration or release gates.

For package/runtime milestone acceptance, run `pnpm release:check` once after the final material change, plus `pnpm audit --prod` when dependency audit is required. `release:check` already runs test, typecheck, build, and package verification: do not prepend or repeat those commands for the same unchanged snapshot. During implementation use affected tests. Run any separately promised MCP, PTY, or live acceptance only when applicable; deterministic tests do not establish live provider acceptance. Preserve valid evidence through read-only reviews. A review timeout is incomplete review, not grounds to rerun unchanged tests. This acceptance command does not authorize publication, version changes, tagging, or release.

## Conventions

- Track planned work in `ROADMAP.md`; mark items complete only with scoped acceptance evidence. Preserve existing milestone gates.
- The active platform is macOS Apple Silicon (ARM64) only. Complete the agreed macOS scope of phases 1–12 and publish the first stable full release before starting Windows, Linux or macOS Intel adaptation or platform acceptance. A release candidate does not trigger the transition. Preserve existing cross-platform code, test sources, historical acceptance records and optional manual workflows; do not make deferred platforms mandatory CI or macOS release gates. Shared runtime and macOS security failures remain blockers. No independent Web Dashboard is requested. Preserve plain CLI/non-TTY behavior, UI-independent runtime contracts and a replaceable TUI; do not rewrite the runtime.
- Desktop uses TypeScript, React 19, Vite 8 and Tailwind CSS 4 over the existing Dragons runtime and sandboxed Electron IPC, not Python/Hermes or WebSocket/JSON-RPC. Do not add `@nous-research/ui`. Frontend packages are bundled development dependencies, not new CLI runtime dependencies. React/assistant-ui and Nanostores own bounded presentation only; React Query caches read-only metadata; routing cannot grant host authority. Keep the incremental controller/React DOM ownership boundary explicit.
- For new or migrated Desktop controls, reuse the shared shadcn/ui components in `desktop/src/components/ui/`. Add missing controls from the Radix registry configured in the root `components.json`. Compose screen-specific behavior around those components. See `desktop/README.md` for the pnpm workflow.
- Use the theme, type, spacing, geometry, icon, motion and focus tokens from `desktop/src/style.css`. Shared control and state conventions, including loading, empty results and notifications, are documented in `desktop/design.md`.
- Track terminal/Desktop gaps and scoped acceptance in ROADMAP.md. Passing CI or a scoped candidate does not establish release readiness. Unavailable real-device/provider tests must not be reported as passed; shared runtime/security/package regressions remain blockers. Signing/notarization, installed-app usability and platform acceptance are separate gates.

- Strict TypeScript ESM/NodeNext: use explicit relative `.js` import specifiers.
- Match existing two-space indentation and semicolons.
- Tests use `node:test` and `node:assert/strict`; keep deterministic fakes/injected transports rather than live provider calls. Add regressions under `tests/`, not `src/`; compiled tests import the production `dist/` modules. The test runner discovers compiled `.test.js` and source `.test.mjs` recursively. See `CONTRIBUTING.md` for fixture/import conventions.
- Keep provider wire formats in `src/provider/<provider>.ts`; add metadata/factories via `registry.ts` and `builtins.ts`, not `agent.ts`.
- Provider factories and continuation state must remain per-run/session isolated, bounded, validated, and credential-free.
- Update `README.md` for user-visible CLI, configuration, provider, or safety-boundary changes.

## Critical boundaries and traps

- `runAgent()` is the sole tool authority: READ is non-mutating; WRITE and EXECUTE fail closed without approval. Providers must never execute tools directly.
- Preserve workspace containment, model-order tool execution, cancellation propagation, output/error/context bounds, and provider/session isolation.
- Never put credentials, tokens, authorization headers, real provider responses, or private project data in source, fixtures, logs, docs, config, sessions, or Memory.
- Only the credential-free Local adapter may use plain HTTP, and only with literal loopback endpoints; do not create an authenticated HTTP provider path.
- Route READ Git operations through `src/read-only-git.ts`; preserve helper/filter suppression and optional-index-write protection. These comparisons use unfiltered worktree bytes.
- API-key pools allow at most 8 named slots per profile/provider. Keep listing credential-free, verified restart recovery explicit, cooldown process-local, and credential caches per model/run rather than per registry.
- Serialize OAuth migration/status reads that can write, login commits, refresh mutations, and logout. Reject OAuth redirects and stale or cancelled login commits.
- Publish Desktop cleanup ownership before awaiting navigation; repeated quit and partial startup must preserve disposal and IPC teardown.
- Do not hand-edit `dist/`, `.test-build/`, `node_modules/`, `.env*`, package tarballs, or local `.hermes/` state. `dist/` contains generated application JavaScript and API declarations; tests compile separately to ignored `.test-build/` without declarations. Neither tests nor experiments belong in distribution packages.
