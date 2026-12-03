# Dragons Agent Desktop Design System

## Desktop component and styling contract

React screens import controls and state presentations from `src/components/ui/`. The root shadcn configuration selects Radix Rhea and Lucide. Feature components supply copy, data, event handlers and layout. Shared component variants own the appearance of the control. The implementation lives in [style.css](src/style.css), [foundation.css](src/foundation.css), [ui-controls.css](src/ui-controls.css) and [ui-states.css](src/ui-states.css).

| Decision | Desktop convention |
| --- | --- |
| Typography | Use the local system sans stack for interface text and the mono stack for code and shortcuts. The type scale is `micro` 10, `caption` 11, `body` 12, `label` 13, `reading` 14, `title` 16, `heading` 20, `display` 28 and `headline` 36 px. Fluid hero and metric roles share that scale. Letter spacing uses the heading, label and eyebrow tracking roles. Pair a `--text-*` size with a `--weight-*` and `--leading-*` role. Chat and terminal honor the font selected in Appearance. |
| Colors | Pair `primary` with `primary-foreground` on prominent controls and `secondary` with `secondary-foreground` on quiet controls. Use `muted-foreground` for supporting text, `accent-ink` for accent-colored text, and `success`, `warning`, `info` or `error` for meaning. Use `card` and `popover` for surfaces. These roles follow the selected palette. |
| Spacing | The base unit is 4 px. Use `--space-*` for padding, margins and gaps. For example, `var(--space-12)` and Tailwind `gap-3` are both three units. Compact rows share `--navigation-row`, `--navigation-padding` and `--navigation-gap`. |
| Corners, borders and elevation | Choose `--radius-xs/sm/md/lg/xl` or `--radius-full`. The shell panel and conversation bubble have dedicated radii. Use `--color-border` for separators and `--color-control-border` for identifying fields. Use `--border-width` for a hairline, `--border-emphasis` for emphasis, and a dashed border for an explicitly outlined region. Choose `--shadow-sm/md/lg` for elevation and `--layer-*` for stacking menus, overlays, dialogs, tooltips and notifications. |
| Icons | Use Lucide outline icons with `--icon-stroke` (1.65). Inline sizes are 12, 14 and 16 px, the navigation rail uses 18 px, and prominent controls use 20 or 24 px. Use `aria-hidden` for decorative icons and give icon-only controls an accessible name. |
| Motion | Use `--duration-fast/normal/slow` (120/160/240 ms) with `--ease-standard` or `--ease-out`. `--ease-spring` is available for spatial transitions such as a disclosure chevron. The workspace respects reduced motion and new profiles follow the system setting for the pixel background. The explicit Animated and Static choices remain available in Appearance. |
| Controls | Use `Button`, `Input`, `InputGroup`, `Textarea`, `NativeSelect`, `Switch`, `Tabs` and the shared menu/dialog components. Button supports `default`, `secondary`, `outline`, `ghost`, `destructive` and `link`; heights are 24, 28 and 36 px for small, default and large. An icon-only button has an icon size variant and an accessible name. |
| Loading | Use `LoadingStatus` with visible text for an ongoing operation. Pass `skeleton` while a panel's content is loading. Use `Progress` with a value and a maximum when totals are known. Omit the value for indeterminate progress. |
| Empty | Use `EmptyState`. First use explains how to begin, an empty collection describes what will appear, and a filtered view offers a supported action such as clearing the filters. Use the compact variant in a sidebar or nested panel. |
| Feedback | Use `FeedbackMessage` for inline information, success, warning or failure. Destructive messages use an assertive alert. Other variants use a polite status. Icons and text accompany the color. Transient notifications use Radix Toast. |
| Responsive layout | Use the shared viewport breakpoints `phone` 540, `compact` 760, `workspace` 1000 and `inspector` 1280 px. Below the workspace breakpoint the sidebar can take its own view. At the inspector breakpoint the inspector and conversation can sit side by side. Card grids, charts and previews respond to their own container width. |
| Accessibility | Preserve native labels, focus restoration and keyboard activation. A visible keyboard ring uses `--color-ring`, a 2 px outline and an offset. Normal text pairs must reach 4.5:1 and essential control edges and focus indicators 3:1 against adjoining surfaces. Test forced colors, UI scaling and reduced motion in the rendered app. |

For a new screen, start with the shared component, select a variant and style the surrounding layout. Import components from `@/components/ui/<name>`. The component source inventory records the upstream files and local adaptations. [Installation workflow](README.md#adding-shadcnui-components) · [Source inventory](src/components/ui/PROVENANCE.md)

React renders workspace lists, options and file previews from bounded presentation data. The controller retains session admission and the listeners on the mounted session-configuration fields. The isolated credential prompt and the browser documents pre-render the same shared controls and foundation with their own asset policy.

## Historical shell references

The October 2026 notes below record earlier design targets and acceptance evidence. Use the contract above for current palette roles, typography, controls and motion.

Status: the first reference-based shell is implemented (2026-10-28): left navigation, Pinned sessions, Projects, right conversation, anchored composer and collapsible inspection panes. The specifications below still include future component work; scoped evidence is recorded in ROADMAP.md, not full release acceptance.

Conversation and Tools reference refinement (2026-10-30): descriptive two-column starters, bounded real recent-session entries, a wider anchored composer and a searchable Tools capability gallery are implemented. The two additional screenshots guide hierarchy and spacing, not exact icons, sample sessions, installed-tool counts or unsupported integrations. Other capabilities and unfinished acceptance gates remain tracked in ROADMAP.md.

Navigation refinement (2026-10-30): a persistent icon rail, conditional secondary sidebar, 44px title strip and compact composer replace the earlier top section tabs. Home uses real session/project metadata; Tools occupies the content area. Terminal is explicitly read-only captured execution output. Frontend, typecheck and isolated Electron evidence is scoped in ROADMAP.md; it is not installed-app or release acceptance.

## 1. Direction and reference boundaries

Dragons Agent is a local coding workspace built around conversations, tool execution, explicit approval and workspace inspection. Its Desktop should feel like a focused engineering desk: quiet, precise and readable during long sessions.

Use the supplied DragonSecurity design text for typography, flat tonal surfaces, sharp geometry and restrained amber accents. Use the supplied screenshot for component placement: a persistent left sidebar, a compact top strip, a large conversation area, an anchored composer and a thin status bar. The screenshot is a structural reference, not a source of product content or exact pixel dimensions.

Retain:

- Near-black surfaces, warm off-white text and low-contrast structural separators.
- Left-aligned content, compact outline icons and dense but legible navigation rows.
- A wide conversation canvas with plain assistant responses and restrained user-message panels.
- A composer at the bottom of the conversation column, with contextual controls nearby.
- Thin active indicators instead of filled navigation pills.

Do not copy:

- Project names, session titles, paths, provider badges, messages or counts from the screenshot.
- Seeded pins, project trees, sample sessions or a fabricated project catalog. The requested Pinned sessions and Projects sections use real permitted metadata or honest empty/limited states.
- The mascot, background image/texture, red-tinted theme or decorative status indicators.
- Scanner, Bots, Messaging, Canvas, voice input or terminal controls merely because they appear in the reference.
- DragonSecurity articles, CVE feeds, threat intelligence, pricing, membership gates, newsletter or marketing footer.

The source text wins over the screenshot for color and surface treatment. Use amber as the only interaction accent; reserve red for actual errors and destructive consequences. Do not recreate the screenshot's red borders around ordinary messages or the composer.

## 2. Product and implementation boundaries

Use the existing TypeScript, React 19, Vite 8 and Tailwind CSS 4 presentation stack inside Electron. Keep Dragons runtime and the sandboxed preload/IPC boundary. Do not add a web server, another agent runtime or a new UI package for this design.

Current source of behavior:

- `src/App.tsx`: navigation, preferences and command menu.
- `src/Workspace.tsx`: existing session setup, pane markup, approval and composer.
- `src/Chat.tsx` and `src/presentation.ts`: conversation rendering and bounded presentation state.
- `renderer.js` owns the runtime connection, session lifecycle and admission of composer and approval actions.
- `src/workspace-view.ts` publishes bounded options, lists, board columns, notices and file/Git previews. React presents these using the shared components.
- [Desktop architecture](README.md): ownership, security and integration limits.

Paths above are relative to this directory. Component names in this document describe visual regions, not new exports or IPC APIs.

Reposition existing controls without changing their authority. Keep the persistent workspace mounted during navigation. React owns messages, lists and controls. The controller keeps the single submit and approval handlers on the mounted workspace.

Installed libraries are not evidence of finished features. xterm, CodeMirror, file-tree, diagram and drag-and-drop integrations remain separate work. Do not expose a working-looking terminal, editor or attachment action without a supported host path.

## 3. Color tokens

Use semantic tokens rather than Tailwind named colors or per-component hex values.

| Token | Value | Use |
| --- | --- | --- |
| `background` | `#111111` | Conversation canvas and application background |
| `surface` | `#1B1B1B` | Sidebar, composer, menus, user-message and tool panels |
| `surface-raised` | `#242424` | Hover rows, selected neutral rows and nested code areas |
| `foreground` | `#E8E8E8` | Body copy, active labels and primary actions |
| `secondary` | `#A3A3A3` | Supporting text, timestamps, paths and readable metadata |
| `muted` | `#787878` | Nonessential decoration; not default small text on panels |
| `border` | `oklch(1 0 0 / 7%)` | Decorative hairlines between regions |
| `border-hover` | `#333333` | Subtle border feedback on nonessential panel edges |
| `control-border` | `#787878` | Input/control boundaries when needed for identification |
| `signal` | `#C4A254` | Selected indicator, focus outline, active-state micro-accent |
| `error` | `#CC5555` | Error icon or border, paired with a readable text explanation |
| `warning` | `#CC7744` | Warning icon or border, paired with a readable text explanation |

The original `muted` value loses small-text contrast on raised surfaces. Use `secondary` at full opacity for meaningful metadata, labels and placeholders. Do not inherit the reference's low-opacity text treatments for essential content. Keep error/warning explanations in `foreground` or `secondary` when the semantic color does not meet text contrast.

Keep amber restrained. The Tools reference permits a filled compact primary action and active category filter; its feature panel uses a near-black warm surface, not a saturated amber fill. A selected navigation row uses a neutral raised surface and a 2px amber edge or underline. Idle status is neutral; active status may use amber; completed status uses a check icon and text rather than introducing green. Git additions and removals retain `+`/`-` signs and labels; color alone cannot communicate the difference.

No gradients, glow, glass, drop shadows or background imagery. Use solid surfaces for menus and dialogs. The explicitly requested profile modal backdrop blur is the sole exception. Decorative separators may be faint; input boundaries, focus indicators and essential icons must remain distinguishable.

## 4. Typography

Target Geist Sans for interface text and conversation prose; Geist Mono for code, paths, model IDs, timestamps, numeric values, shortcuts and compact structural labels.

Geist is a target font choice, not an installed asset claim. Use the system sans/monospace stacks until licensed local font assets are bundled and verified against the Electron asset policy. No remote font requests or silent expansion of the asset allowlist.

| Role | Typeface | Size / line height | Weight and treatment |
| --- | --- | --- | --- |
| Conversation body | Sans | 13px / 1.65 | 400, left aligned |
| UI text and session title | Sans | 12px / 18px | 400; 500 for selected text |
| Pane heading | Sans | 16px / 24px | 500 |
| Page heading | Sans | 20px / 28px | 500; one primary heading per view |
| Section label | Mono | 11px / 16px | 500, uppercase, 0.08em tracking |
| Metadata and shortcuts | Mono | 12px / 18px | 400, tabular numbers |
| Code and technical input | Mono | 13px / 20px | 400 |
| Buttons | Mono | 12px / 18px | 500; sentence case |

Use sentence case for actions and prose. Uppercase belongs to short structural labels, not every control. Use sans for the natural-language request textarea; technical IDs and command inputs use mono. Keep label/value typography changes in separate elements.

Constrain long prose to roughly 70–85 characters per line. Code, diff and data blocks may use the wider conversation column. The chat reference uses a restrained 26px welcome heading; the Tools page title is 28px. Do not turn either into a marketing landing page.

## 5. Application layout

Use a full-window application shell, not the source website's centered 1280px page grid. The conversation's inner content may cap at 1280px, with narrower prose inside it. Navigation, status and inspection regions remain attached to the window edges.

### Region map

1. **Top strip:** native macOS window controls, Back/Forward, secondary-sidebar toggle, command menu and far-right inspector toggle.
2. **Icon rail and secondary sidebar:** Home, Tools, Library, Bots, Schedules, Terminal, Layout editor, Settings; bottom profile initial/menu. Home starts with New session, search, Pinned sessions, Projects and saved sessions, without repeating a Home heading. Tools has no secondary sidebar; Library owns filters and Settings owns searchable categories. Bots/Schedules use contextual record lists. Only the session/management sidebar follows the side toggle.
3. **Conversation:** scrollable messages and tool summaries, taking the remaining main area.
4. **Context pane:** optional right-hand inspection area for one selected workspace pane.
5. **Composer dock:** approval request when present, optional supported context summary, request textarea and action row.
6. **Status bar:** concise host connection and current session/workspace context supplied by the host.

The top strip and status bar span the window. The conversation and composer share horizontal alignment. The sidebar spans the area between the strips. On wide windows the context pane spans the conversation/composer height beside both, matching the left sidebar's top and bottom; it never covers the composer or approval actions.

### Dimensions and spacing

| Element | Target |
| --- | --- |
| Initial native window | 1680×1000, clamped to the primary display work area |
| Top strip | 44px high |
| Icon rail | 52px; 18px navigation icons in 36px buttons; 22px logo |
| Secondary sidebar | 224px default |
| Optional context pane | 320px default; 280–400px design range |
| Status bar | 28px high |
| Conversation inset | 18px desktop, 16px compact |
| Message separation | 18px between turns; 8px within a message |
| Panel padding | 16px |
| Compact row | 28px action rows; session rows may expand for metadata |
| Control height | 28px; profile chips/actions at least 24px |
| Icon hit area | 28 × 28px; dense profile controls 24 × 24px |
| Composer textarea | 62px, then scrolls internally; dock at most 1328px wide including inset |

Spacing uses 4px increments with 8px as the primary rhythm. Use 16px and 24px for groups. Do not import the website's 56px section gaps into everyday Desktop controls.

Dimension ranges are layout guidance, not a claim of implemented drag resizing. If resizing is added later, provide keyboard controls and preserve minimum widths.

### Window-size behavior

- At 1280px and above: sidebar, conversation and an optional context pane may coexist.
- At 1000–1279px: keep the sidebar; show inspection content in place of the conversation body when needed rather than squeezing three columns. Preserve the draft and provide a clear return action.
- Below 1000px: collapse the sidebar behind a labeled toggle and show one content region at a time. Keep Send, Cancel and approval controls reachable.
- At short heights or increased text zoom: let the composer scroll internally and reduce optional chrome. Never clip approval details or force the whole application into horizontal scrolling.

Scroll the session list, conversation and inspection content independently. Keep the composer in layout flow within the main grid, not as an overlay on messages. A new streamed message must not pull a reader away from older content; offer a return-to-latest action if needed.

## 6. Component specifications

### Top strip

Use an opaque background and a bottom hairline. Leave a safe region for native macOS traffic lights; do not draw fake window buttons. Only unused titlebar space is draggable. Buttons, tabs, inputs and menus remain non-draggable.

Keep Back/Forward and the secondary-sidebar toggle together on the left. History is bounded local view navigation, not session selection or native browser history. A disabled controller destination must not consume an entry. The sidebar toggle is disabled on full-width pages, rather than creating an empty sidebar.

The remaining top-strip area holds the existing attached session context, command navigation and the far-right inspector toggle. No user-facing session name or project name is invented. Settings lives in the icon rail. Rail destinations retain accessible names, tooltips and arrow/Home/End navigation; they are not fabricated open-session tabs.

### Sidebar and session rows

Place the profile initial at the bottom of the rail, opening a menu with profile chips and adjacent Import/New/Manage controls without an extra profile heading. Always retain a D fallback; missing metadata must not claim an active connection or permit selection. Use full names in accessible labels/tooltips. Import remains disabled until implemented. Local profile selection drains the old runtime and automatically reopens the same workspace, not a hot switch. Unsent drafts block switching. New profile prepares the existing command for explicit Send without overwriting drafts.

Below New session, place Search sessions, Pinned sessions and Projects. Tools and Library belong in the rail, not duplicated sidebar links. Session rows show only fields available from the current workspace/profile listing. Search filters the bounded permitted ID/provider/date metadata, never transcripts or another profile's data.

Settings and Layout editor are rail destinations. Layout editor contains HUD and sidebar-side controls; gateway management remains disabled in the profile menu. Labels and tooltips remain accessible without visible text. Layout/HUD/side are window-local presentation; HUD is not an OS overlay. Tools groups existing Skills/MCP views and tool activity; connector/plugin configuration stays explicitly unavailable. Library holds current-session attachment cards only; a persistent profile-wide archive remains separate work.

Do not invent message counts, activity times or historical transcripts. Current resume behavior restores context, not previous message display; communicate that limitation when resuming. Do not imply global session discovery or cross-instance management.

Group secondary destinations under short labels such as WORKSPACE and CONFIGURATION. Keep Sessions as the main list context, not a second duplicate list. Use collapsible groups if the window is short. A search field is optional only after implementing a bounded filter over already permitted session metadata; omit a dead search box.

Show Pinned sessions, Projects and Sessions beneath the primary navigation. Pins are window-local, limited to 20 IDs from the validated (at most 100-entry) session listing; they do not persist across restarts. Projects currently opens the launch workspace Files pane, not a project switcher. Do not seed examples or infer project names from private paths. An empty list states that no saved sessions are available; unavailable listing is distinguished from an empty list.

### Conversation and messages

The empty state uses a small D mark, “What would you like to build?” and four descriptive starter cards in a two-column, at most 760px-wide block. These require an attached session and only fill an empty draft. Show the latest three permitted sessions when available, with provider/model metadata and a View all action; distinguish loading/unavailable/empty states and protect a nonempty draft from resume. At short heights remove the decorative mark and reduce spacing, keeping the body independently scrollable. No last-project button is shown without a verified project-selection capability. User panels are right-positioned with left-aligned text; assistant output has a narrow amber edge. Busy feedback is labeled Working, not an assertion that a provider is revealing reasoning. Pulse and transitions stop under reduced motion.

Assistant text sits on `background` without a chat bubble. User turns use a flat `surface` panel with a hairline border, 12–16px padding and zero radius. Keep text left aligned; do not imitate a consumer messenger with right-aligned rounded bubbles.

Place supported role/status metadata above or below the content in a quiet mono row. Show only implemented message actions. Do not add copy, retry, branch or edit icons solely to match the screenshot.

Render tool activity in compact rectangular disclosures with tool name, execution state and bounded output. Keep verbose output collapsed when appropriate, but never hide an active approval request inside a disclosure. Preserve plain, inert output until a separate rendering integration establishes safe markdown/code behavior.

A resumed session must not show a fabricated transcript. Loading, empty, cancelled, failed and disconnected states need distinct text, not a generic spinner or an indefinite “working” label.

### Tools workspace page

Replace the conversation body with a full-width page, not a narrow inspector. Keep Tools / Skills / MCP navigation above the content; Plugins and Connectors stay disabled with availability explanations. Use a page heading and supported Manage skills action, search, counted category filters, a restrained workspace feature panel and a responsive four/three/two/one-column card grid. Sorting and Clear filters act only on this local presentation list.

Cards represent six existing Desktop destinations: Workspace files, Read-only Git, Tool activity, Skills, Memory and MCP servers. Counts describe these views, not installed provider tools. Open delegates to existing navigation; it neither enables a tool nor grants permission. Do not invent marketplace inventory, ratings, favorites, installation toggles or a browser capability. Runtime approval remains authoritative. The feature panel opens Files; it does not perform an operation.

### Composer dock

The composer includes one launch-workspace badge that opens Files, the request textarea and a wrapping action row with Send anchored on the right. The existing `+`/`@`, `/`, Tools, Skills, Bots and Model/Thinking shortcuts retain their current destinations. Plan/Execute and tool-policy selectors only constrain the next request; they cannot grant authority. Cancel is shown while enabled. Microphone remains unavailable without verified host support; its reason stays in the tooltip and accessible status, while active dictation/cancellation/error notices remain visible. Selected references and skills occupy a separate row only when present, without a duplicate workspace badge. The activity toggle opens the existing inspection flow. Full session/ownership status remains in Session settings; no token/cost data is invented from the reference.

Use a single flat panel with a readable boundary and 4px maximum input radius. Place the natural-language textarea above an action row. Keep its associated accessible request label even when visually hidden; a placeholder is not a label.

Layout, from top to bottom:

1. Active approval card, outside the editable textarea.
2. Optional context rows, only for items the current bounded file/context flow actually accepts.
3. Request textarea.
4. Provider/model and reasoning controls alongside Send and Cancel, grouped to preserve their different effects.

New-session provider/model settings must be labeled separately from the attached session. Selecting a model does not silently change an existing session. Reasoning changes apply through the existing explicit control for the attached session's next run. Unsupported options remain unavailable with an explanation.

Send uses a neutral high-contrast treatment, such as `foreground` fill with `background` text, not amber fill. Cancel stays visible during a run. Do not replace Send with a microphone or a circular decorative arrow. Preserve draft text on rejected submission or navigation.

Do not display fake attachments, file sizes, branch information, task counts or model names. A future attachment summary may reflect supported context selection; it must not imply unrestricted OS drops or automatic upload. Existing limits and send-time checks still apply.

### Approval card

Place the approval card directly above the composer, within the active work area. Show the operation, READ/WRITE/EXECUTE classification where available, target and bounded details supplied by the host. Never imply that READ requires the same authorization as a mutating action.

Keep Deny and Allow once explicit and adjacent. No auto-approval, countdown, preselected allow action or hidden shortcut. State that approval applies once to the exact request. Both controls must be usable by keyboard, with no default focus that accidentally grants permission. Submission remains subject to runtime authorization.

Use a neutral surface, a visible border and a small amber indicator for waiting. A warning color may mark relevant risk; it must not turn the entire panel into a colored banner. A denial is a decision, not a UI failure.

### Inspection panes

Keep all existing destinations reachable without putting twelve tabs across the top of the conversation.

| Existing destination | Proposed placement | Presentation and limits |
| --- | --- | --- |
| Board | WORKSPACE navigation | Flat columns and task rows; preserve the current view-only contract |
| Tools | WORKSPACE navigation | Tool activity and bounded local attachment list |
| Files | WORKSPACE navigation | File rows, path breadcrumb and bounded preview; no unrestricted opener |
| Git | WORKSPACE navigation | Changed-path list, read-only diff and registered worktree metadata |
| Sessions | Main sidebar | Saved sessions for the current workspace/profile; explicit resume |
| Tasks | WORKSPACE navigation | Current session's background-task metadata, not OS process controls |
| Profiles | CONFIGURATION navigation | Existing local profile selection and automatic workspace reopen |
| MCP | CONFIGURATION navigation | Status metadata; no credentials, endpoint URLs or unsupported connect button |
| Providers | CONFIGURATION navigation | Available adapters and new-session selection; access is not implied |
| Skills | CONFIGURATION navigation | Bounded IDs and scope; preserve current management path |
| Automation | CONFIGURATION navigation | Schedule/status metadata; preserve current management path |
| Memory | CONFIGURATION navigation | Bounded note metadata; do not expose hidden bodies or private paths |

Use labeled pane headers, compact action rows and hairline list separators. Use tables only for genuinely tabular fields; ordinary item lists do not need card wrappers. Provide text for empty results, loading, errors and unavailable actions.

Files and Git may use a wider single-content view when the context pane is too narrow. Existing refresh and navigation actions remain available. Do not add staging, worktree creation, file editing or terminal execution through a visual redesign.

### Preferences, command menu and updates

Preferences uses the same flat surfaces and left-aligned form rows. Move technical stack exposition out of the everyday workspace; place it in preferences/about content if useful.

Keep the existing command menu as navigation, with its supported shortcut. Do not turn navigation results into tool execution or permission grants. Use a rectangular solid panel with no shadow or blur, a labeled search field and visible selected-row/focus states.

Place update status/actions in preferences rather than permanently consuming conversation height. Show important update errors or required user decisions without obstructing an active approval request. Respect existing host availability and disabled states.

### Status bar

Use one thin divider and two small groups: host/session context on the left, supported transient run state on the right. Use mono for IDs and numeric values, sans for ordinary status phrases.

Only render metrics supplied by the runtime. No invented token speed, RAM usage, context percentage, connection health or version badge. “Ready” must reflect a known connection state. When unavailable, omit optional metrics and show a direct disconnected/error message where it matters.

## 7. Icon system

Use the already installed Lucide React family for new shell controls. Existing Tabler icons may remain where needed; do not mix both families for equivalent navigation functions or install another icon package.

- Navigation glyphs: 16px, outline, consistent 1.5–1.75px stroke.
- Small inline indicators: 14px; standalone toolbar glyphs: 18px maximum.
- Pair sidebar icons with text. Give icon-only controls accessible names and tooltips.
- Use one icon per action; avoid badge/icon clusters and colored provider tiles.
- Decorative icons are hidden from assistive technology. A status icon needs a text equivalent.

| Purpose | Icon metaphor |
| --- | --- |
| New session | Square with plus |
| Conversation / Sessions | Message outline |
| Files | Folder or document outline |
| Git | Branch |
| Tools | Tool outline |
| Board / Tasks | Columns / checklist |
| Providers / MCP | Server / plug |
| Profiles | User outline |
| Skills | Book outline |
| Automation | Clock |
| Memory | Notebook |
| Preferences | Sliders |
| Command menu | Command symbol |
| Send / Cancel | Arrow up / square stop, with visible action text |

These are semantic mappings, not assumed import names. Verify exports before implementation. Do not use emoji, mascots or a shield as a generic decoration for every safety-related control.

## 8. Shapes, interaction and accessibility

- Panels, cards, menus and badges: 0px radius.
- Buttons and inputs: 2–4px radius.
- Status dots: circular only when paired with meaningful status text.
- No pill-shaped navigation, large rounded message bubbles or nested decorative cards.

Hover may brighten a decorative border to `border-hover` or change a row to `surface-raised`. Essential control outlines retain sufficient contrast; do not dim them to a decorative hairline. Pressed states use a neutral tonal change without scaling or bouncing.

Use a visible 2px `signal` focus outline with offset. Maintain at least WCAG AA text contrast (4.5:1 for normal text) and 3:1 for essential non-text boundaries and indicators. Measure the final rendered pairs, including opacity and overlays. Do not treat the faint structural border as a sufficient focus indicator.

Transitions last 100–150ms and affect opacity or color only. No per-message entrance animation, streaming shimmer, marquees, pulsing status dots or automatic scrolling animation. Respect reduced-motion settings.

Use semantic landmarks, labeled forms and keyboard-operable tabs/disclosures. Dialogs must trap focus while open and restore it on close. Tooltips cannot be the only way to discover a control's purpose. Announce run-state changes politely without reading each streamed token. Expose errors with readable explanations and supported recovery actions.

## 9. Content and empty-state rules

UI content comes from the actual workspace, profile, session or host metadata. Do not seed the interface to resemble the populated reference.

Use short operational copy: what happened, what remains available and what the user can do next. Keep provider IDs, file paths and tool identifiers literal. Do not expose credentials or private host data to fill space.

Required states:

- No workspace/session attached: concise setup guidance and the supported creation/resume flow.
- No saved sessions: empty list, no sample rows.
- No tool activity or changes: explicit empty result, not a fake success metric.
- Running: current known activity and a reachable Cancel control.
- Awaiting approval: visible operation details and Deny / Allow once.
- Cancelled: cancellation state without inventing completed work.
- Failure/disconnection: direct explanation and only supported retry/restart actions.
- Missing capability: omit its action or explain why it is unavailable; never render a decorative working-looking button.

## 10. Implementation acceptance checklist

Checked items have scoped shell evidence from 2026-10-28; unchecked items remain broader acceptance work.

- [x] The shell follows the reference's sidebar/top strip/conversation/composer structure without copying its sample content.
- [x] Pinned sessions and Projects contain no seeded project names or fake sessions; unsupported project switching is explicitly identified.
- [ ] Existing workspace panes remain reachable and keep their current read/write limits.
- [x] The draft survives navigation; the workspace and active connection retain their lifecycle.
- [x] Sending, streaming, Deny, Allow once, cancellation and session resume preserve current runtime behavior in the isolated Electron fixture.
- [ ] No second owner reconciles controller-managed DOM or executes composer/approval handlers.
- [ ] Font assets remain local and comply with the asset policy, or system fallbacks remain in use.
- [ ] Keyboard focus, zoom, reduced motion, long paths and narrow/short windows remain usable.
- [ ] Text and essential controls meet measured contrast requirements on every surface used.
- [ ] Empty, loading, approval, error and disconnected states have real content and no fabricated metrics.
- [x] Frontend checks and affected Electron/renderer regressions pass after implementation.
- [x] Shell screenshots were reviewed at 1040×728 and 860×608 content sizes with isolated data, not a personal profile. This does not cover all zoom, short-window or accessibility states.

Changing this document alone does not complete a frontend milestone or resolve existing release blockers. Record implementation and acceptance evidence separately in the repository roadmap when that work is performed.
