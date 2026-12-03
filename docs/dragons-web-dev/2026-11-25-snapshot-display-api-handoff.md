# Snapshot display API B3-R1 — read-only retained-history presentation

2026-11-25. **API contract/validator checkpoint only; backend projection and renderer adoption NOT implemented.** B1/B2/B3 independent acceptance is preserved. B3's MEDIUM frontend acceptance blocker remains until projection and frontend tests pass. W8–W10 remain partial; production learning stays off.

## Decision and existing seam

Use the existing owned `session_transcript { sessionId }` → `sessionManagement.transcript(id)` read path, with one additive `snapshotDisplay` property. No new endpoint, generic file read, preview, mutation, run, restore, unlock, delete-history or consumption operation. A small marker alone cannot let a user inspect what a CLI-created empty target repeatedly sends; provide one bounded formatted display block separately from current messages, not a second history-row array.

`src/desktop/session-service.ts:16–21,36–47` loads the selected owned workspace session and bounds current transcript to 80 rows / 96,000 characters (16,000 per row), skills to 32 and plan tasks to 100 / 200 title characters. Bridge routing is at `src/desktop/bridge.ts:673–677`. It currently returns no imported history. React `SessionDetails.tsx` infers its snapshot type from the service return type and only shallow-checks skills/plan; `ComposerContext.tsx` reads skills. No shared named DesktopTranscript DTO currently needs a breaking replacement.

New browser-safe module `src/session-snapshot-display-contracts.ts` exports `DesktopSnapshotDisplay`, staged `DesktopTranscriptSnapshotExtension`, `validateDesktopSnapshotDisplay(value, expectedTargetId)` and two size constants. It has no Node/runtime/store imports and grants no authenticity or permission. The service return type is deliberately unchanged this phase; backend must add the real field, not cast a nonexistent field into existence. Compatibility type marks it optional only for older fixtures/peers. **Missing response property means unknown/unavailable, never absent.** No fake service or renderer wiring was added.

## Response shape

Successful future transcript value retains existing fields unchanged and adds:

```ts
snapshotDisplay: {
  version: 1;
  targetId: string; // exact canonical UUID requested and loaded
  history: { state: "absent" } | {
    state: "present";
    sourceId: string; // historical provenance, not an open/read capability
    capturedAt: string; // canonical UTC timestamp
    sourceUpdatedAt: string | null; // null = unknown; do not invent an age
    text: string; // shared formatter output, <=16,000 UTF-16 units including framing
    displayAdjusted: boolean;
    sourceOmissions: { omittedMessages: number; truncatedMessages: number; omittedTextBytes: number };
    formatOmissions: { omittedMessages: number; truncatedMessages: number; omittedTextChars: number };
  };
}
```

`absent` is emitted ONLY after a successful owned load/schema check finds no persisted optional `snapshotHistory` (including a valid legacy session). Empty current messages or zero imported rows do not imply absence. Invalid history, invalid identity, invalid/redaction-oversized projection, read failure, disposal and lifecycle mismatch are read failures; they must never be converted into absent, empty display success, or a successful transcript missing the new property. Existing outer bridge error codes remain unchanged; this contract adds no domain error envelope. The validator throws a fixed non-reflective error for invalid data; no source/error body crosses IPC.

Present metadata uses canonical UUIDs and ISO UTC milliseconds, sourceUpdatedAt <= capturedAt. Source omission counts retain persisted units/bounds: omittedMessages/omittedTextBytes <=1,048,576, truncatedMessages <=40 and positive source truncation implies omitted bytes. Format omitted/truncated rows sum <=40, omittedTextChars <=12,000; positive format truncation implies omitted characters. Exact source-row cardinality/provenance remains the host's responsibility: the display DTO intentionally contains no raw rows/digest.

## Host projection obligations — next Backend role

1. Reuse the sanctioned `owned(id)` store/workspace access and current authenticated main-frame bridge channel. Validate the loaded target ID equals the requested ID. No arbitrary renderer paths, profile/store selection or global store enumeration; no need to reread or authorize the original source. Its displayed sourceId is inert provenance. No write/save, lease reclamation, history consumption or runtime call.
2. Validate stored history, then make a temporary copy with each complete row passed through existing `redactStoredText()` from `runtime-redaction.ts` before JSON escaping/formatting. Use existing bounded public-text control sanitization, preserving complete Unicode points. Do NOT slice a credential prefix before redaction or assume saved data is already safe. `displayAdjusted` is true iff any row changed by this public projection. Redaction/sanitization losses are NOT added to persisted source omission counts or called request-format losses. No arbitrary-secret-detection guarantee: this is the existing recognized-pattern redaction policy, not a privacy classification engine.
3. Revalidate this redacted temporary history against existing message/aggregate char/byte limits. If redaction expansion makes it invalid, fail the read visibly; do not silently trim, mutate persisted metadata or format unredacted input. This deliberately fail-closed edge case does not erase the stored history. Do not forward raw exception messages.
4. Call `formatSessionSnapshotContext(redactedHistory, 0)`. Its text is the display; copy its three format counters separately, and copy original persisted source counters separately. This is the shared bounded representation, not re-preview or a promise of byte-identical next dispatch. The `0` other-advisory omission value means no live request assembled for this read; UI must explicitly say **actual other-context displacement is not measured here**. Actual runtime budget/other omissions remain request-specific. Do not rerun model assembly or load skills/memory/files to compute a display. Postformat manipulation that changes counters/framing is not authorized; failure to satisfy the display validator fails the read.
5. Expose only this allowlist. No sourceDigest/bindingDigest/pins, raw session, native continuation, approval state, learning proof, skills bodies, receipts, workspace paths or provider credentials. History text may contain literal path references already in the stored allowlisted conversation; these are not host reads or attachment copies. Never audit/log/persist another copy of the display body.
6. Validate with the exact original target. Extension serialized JSON UTF-8 cap is **65,536 bytes**. New whole-transcript JSON UTF-8 cap is **524,288 bytes**, excluding `{ok,value}` bridge wrapper. Keep the existing message/skill/plan limits; this is an additional bound, not permission to expand them. Check only rebuilt plain allowlisted projection objects. Overflow fails the entire read visibly; never drop snapshotDisplay to fit or merge it into the 96,000-char current-message budget. The existing `MAX_DESKTOP_MESSAGE_BYTES=256,000` is a command bound, not an established reply bound. No generic bridge-size constant change is requested. `validateDesktopSnapshotDisplay` enforces the extension cap, **not** the full transcript cap; backend must enforce the latter.

## Freshness, correlation and read lifecycle — Backend + Frontend

- Read target may differ from attachment when existing authorized transcript browsing allows it; do not silently change that access policy. Bind the returned display to the exact requested target. A targetId match alone is not freshness proof.
- Backend bridge must capture trusted read lifecycle identity and attached identity before await and recheck before reply: window/service lifetime, profile/workspace ownership, navigation and attachment epoch, including resume of the same UUID and switch away/back. Reuse the existing revocation epoch where appropriate (`#snapshotEpoch` already rotates for B3 consent), but do not create/consume pins, acquire snapshot operation admission, or make read presentation a mutation. If the epoch changes, fail/discard the reply through existing outer error handling; never send previously loaded private content after the binding changes. This read guard is a future B3-R1 obligation, not already provided by the current transcript route.
- Renderer must capture a monotonically changing local attachment/lifecycle generation plus request sequence and target ID. Invalidate on every attach/resume event even when ID is equal, navigation/profile/disconnect/close and unmount. A later refresh supersedes an older read. Only the latest fulfilled request in the same generation may update the view. Existing React `[id, busy, stopped]` dependencies alone do not cover same-ID reattachment. No renderer epoch grants authority; no public restore token is introduced.
- Loading, busy/deferred refresh, failed/invalid/unsupported response and confirmed absent are separate presentation states. Missing extension on an older peer is “Imported context status unavailable”, not “No imported context”. On lifecycle change clear the private cached body. On refresh failure never promote stale cached data to current/absent; show unavailable and permit an explicit read retry. Within the same lifecycle, a previously confirmed presence may be retained as a stale **notice**, not a current body or absence claim.
- Error/unknown state does not authorize sending and does not introduce a new runtime send veto; display a truthful warning that imported context may still be sent. Successful display is read-time historical information, not proof of final request inclusion or latest source contents.

## Frontend presentation obligations — subsequent role

Render separate “Imported historical context” content using literal React text (`pre`/textContent), no Markdown/HTML, auto-linking, file/image/URL reference resolution, tool calls or clickable source actions. Do not put it in `presentation.messages`, active chat messages, composer task, native continuation, localStorage or learning state. Opening CLI-created targets and restart must trigger this read even with no current messages. Show source capture/update timestamps; null update time is unknown, stale history is never “latest”.

Explain source-preview omissions versus request-format omissions, plus `displayAdjusted` redaction/sanitization notice. Formatting counters describe the redacted display input; they are not source loss or exact runtime token accounting. Always explain that history is immutable and reattached on every model request/tool turn/retry, consumes context and potentially billed input tokens, and can displace project/skills/memory/plan advisory under existing reservation policy. No exact token price or current displacement estimate. Model instructions in history remain untrusted; trust labels do not prevent prompt injection or replace READ/WRITE/EXECUTE approval.

Display clear and normal messages/continuation clear retain imported history. Clear confirmation/result must say so, including after restart; a failed read cannot justify claiming removal. `/new` creates a snapshot-free session. A fresh explicit snapshot fork copies its source's current allowlisted messages, not inherited history recursively. No new delete-history action, durable completion protocol or retention change. Marker/provenance/display does not authorize Open, run, restore or reclaim source locks. Accepted B1/B2/B3 semantics are unchanged.

## Verification and remaining acceptance

Tests authored before implementation; expected missing compiled-module LSP diagnostic was **not behavioral RED evidence**. No pre-implementation behavioral RED run claimed. Scratch-isolated HOME/USERPROFILE/XDG_CONFIG_HOME/TMPDIR, existing local compiler, no installs/real profile/full release gate:

```sh
./node_modules/.bin/tsc -p tsconfig.json
./node_modules/.bin/tsc -p tsconfig.test.json
node --test .test-build/core/session-snapshot-display-contracts.test.js .test-build/core/session-snapshot-contracts.test.js
```

Both compilers exit 0; **28/28 PASS (10 new display contract + 18 neighboring snapshot contract tests)**, 0 fail/cancelled/skipped. Tests cover absence vs unknown, exact target, reconstruction, strict property/prototype/accessor/authority rejection, canonical age, finite counters/correspondence, complete Unicode/UTF-16 bounds, serialized display cap and inert literal references. They do not prove host redaction, whole-transcript sizing, ownership/lifecycle guards or React rendering. No unchanged B1/B2/B3 acceptance suites were rerun.

Raw artifact: `<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-display-api-20261125-verification.log`

SHA-256:
- artifact: `b78f7c25bb6cc0f8a468e17ee0b5dbbfe703b4a6608d567b6a4c19b1bb455ce6`
- `src/session-snapshot-display-contracts.ts`: `0ca9aea8c51cc3b285feaf8c0ab05dffcd9702bbd40f93cfeb4fc06125bbdc18`
- `tests/core/session-snapshot-display-contracts.test.ts`: `6b623731f809c45fe4dda12b0d363b7230d53190411caa34395c7d1d30c54310`

Backend next must test real owned projection with a CLI/service-created empty target, valid legacy absence, restart/clear persistence, source-vs-format omissions, redaction edge cases and overflow, target mismatch, stale read/same-ID reattachment/disposal, no body leaks on failure, whole-transcript cap and unchanged source/store/locks. Frontend then tests opening/clear/new, unknown-vs-absent disclosure, literal rendering and stale responses. Independent review follows those implementations. This API checkpoint alone does not close the MEDIUM frontend blocker.
