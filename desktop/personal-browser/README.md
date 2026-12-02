# Personal browser: tab selection only

The toolbar popup previews **one tab** and, on a separate user click, sends its origin and numeric tab ID to the local native host. **It cannot read, navigate, click or fill a page.** Selection is not Desktop pairing, `runAgent()` EXECUTE approval, or proof that a host accepted the message.

## Build without installing anything

From the repository root, using Node 22+:

```sh
node scripts/build-personal-browser.mjs ./personal-browser-out https://site.example.org
```

Use a **new** output directory with an existing parent. Supply up to 16 distinct canonical HTTPS origins (no wildcard, path, credentials, IP literal or non-default port). No origins means deny all, not allow all. This is a local selection filter, not a network firewall or trusted Desktop policy. The builder does not inspect profiles, launch a browser, register a host or install dependencies.

| Output | What it is | Not included |
| --- | --- | --- |
| `chrome/` | MV3 unpacked directory for **Load unpacked** in an explicitly disposable Chrome profile | Store/CRX signature, stable extension ID, host registration |
| `firefox/` | MV3 temporary extension: **This Firefox → Load Temporary Add-on**, select its `manifest.json` (development target: Firefox 140+) | Signed XPI, persistent installation, host registration |
| `safari-source/` | Shared WebExtension resource source for a Safari Web Extension app target | Xcode containing app, signed extension, Safari native message handler, installation or acceptance |

The Chrome and Firefox packages request only `activeTab` (to identify the clicked tab without reading browsing history) and `nativeMessaging` (for the status port). Neither a `tabs` permission, host permissions, `scripting`, content scripts, nor a background worker is present. A package contains no `extension-adapter.mjs` or `page-operations.mjs`. The separate development adapter rejects all writes, including clicks and fills: event handlers and forms could navigate even if the starting link is same-origin. Denying action is intentional until there is a **pre-request**, per-tab origin guard.

## Status port and cancellation

1. Open the toolbar popup on a configured HTTPS origin. The popup shows the target browser, origin, tab and window numbers, never the title or path. Private or unresolved tabs are ineligible. Opening the popup does **not** open a native port.
2. **Share selection with local host** rechecks the active tab, origin and focused window. Only then does the popup call `runtime.connectNative("org.dragonsagent.personal_browser")`. It sends exactly `{type:"selection", browser, tabId, origin}`. The browser field is a package label, **not authentication**. The OS/browser host manifest must bind the exact authorized extension ID. An unsigned Chrome package has a path-dependent ID; Firefox's development ID is `personal-browser@dragonsagent.org`. There is no automatic native host registration. Safari requires its own containing-app native handler; the Chrome/Firefox host manifest is not a substitute.
3. There is no host ACK in this protocol. **Cancel selection**, popup close/blur, a tab switch, navigation start, tab removal/replacement/detachment, window focus loss, port failure or host `{type:"disconnect"}` clears selection without reconnecting. Any other host message is a protocol error and has the same effect. Cancellation sends `{type:"revoked"}` when possible and disconnects. The host **must treat port EOF as revocation**, since popup destruction can prevent the last frame from arriving. A new selection needs a new popup and user gesture.

No token, approval, page text or command is stored, returned to a model, or relayed to Desktop by this package. The popup lifetime intentionally precludes switching to Desktop and silently keeping control of a tab. Independent authenticated host/runtime integration and installed-browser acceptance are still required; no production or Safari support claim follows from building the resources.

## Pair installed Chrome with a packaged macOS arm64 Desktop

Place `Dragons Agent.app` at its final path before registration. In a local workspace, right-click the Desktop window and choose **Register Chrome pairing helper…**. Confirm to create `org.dragonsagent.desktop_pair.json` without replacing any registration. In Chrome → `chrome://extensions` → **Load unpacked**, select the `extension` folder revealed in Finder (`Dragons Agent.app/Contents/Resources/chrome-pair/extension`).

Choose **Pair Chrome…** in the Desktop workspace context menu. Open **Dragons Desktop Pair**, enter the code within 60 seconds and choose **Pair**. `PASS: paired with Dragons Desktop` verifies the helper connection, not tab access. The packaged extension requests only native messaging and includes no page reader. To uninstall, unload the extension and remove only `org.dragonsagent.desktop_pair.json` from Chrome's `NativeMessagingHosts` directory.

## Separate, disabled-by-default read-review development target (Chrome / Firefox only)

In the Chrome chat reader fixture, the approval names the exact HTTPS site, provider and model. **Remember site** saves one recipient per site in the current Dragons profile and workspace. Changing the provider or model requires a new approval; `/browser revoke https://site.example.org` removes the saved permission. Older site-only permissions do not carry over.

**Manual browser launch check (separate test extension):** On macOS arm64, `node scripts/build-browser-parent-probe.mjs NEW_DIRECTORY chrome` (or `firefox`) produces `extension/` and `native-host/org.dragonsagent.parent_probe.json`. It never registers a host, launches a browser, or opens a profile. Do not move the output: the host manifest and Chrome extension ID depend on the canonical paths. Register only this manifest, without overwriting an existing registration, after explicit consent. Load the unpacked extension in Chrome (temporary add-on in Firefox) and click **Check helper**. `PASS: browser helper launched` means the popup received its fresh challenge back from the signed test helper. It does not establish Desktop pairing or access to a page. Remove the test extension and its specific manifest after acceptance; leave other registrations alone.

```sh
node scripts/build-personal-browser.mjs ./read-review-out --read-review-dev https://site.example.org
```

This produces a different extension with `activeTab` and `scripting`, no host permissions or `nativeMessaging`, and its own toolbar popup and background entry. **As built, it cannot pair, select a tab or read anything:** the entry supplies no trusted Desktop port. There is no configuration switch, message, global hook or native host name that can turn it on. The selection-only package and its protocol above remain the default.

On macOS arm64, `--read-review-dev --stage-native-host ABSOLUTE_HELPER` takes a canonical path to a thin arm64 Mach-O executable. Before writing either extension, the builder copies the helper for each browser and asks `codesign` to embed and verify a browser-specific parent launch constraint. A signing failure leaves no output package and does not change the input. The builder never executes the helper.

The intended manifests under `native-host/{chrome,firefox}/` are **not registered**. Chrome's allowlist is limited to the unpacked extension ID for the canonical `chrome/` path; Firefox's is limited to `read-review-dev@dragonsagent.org`. Neither allowlist proves which process launched the helper. The builder verifies the signature and the exact signed parent constraint for each browser. On macOS 27.0 arm64 an unrelated process could not launch either staged test helper. Launch from an actual browser and pairing with installed Desktop are not yet verified.

Only the component test passes a trusted port to the background composition function. Its request is exactly `{type:"approved-read", selectionId}` on that port. This is **not** an approval protocol for ordinary native messages. A future Desktop peer must authenticate its connection, bind the selection, and obtain the per-call `runAgent()` approval *before* sending such a request. The extension cannot establish any of these host facts. There is no live host integration here.

1. A genuine toolbar popup previews an active, non-private tab from the exact origin list. A fixed isolated-world probe marks the visible top-level `Document` without collecting text. **Sekmeyi seç** rechecks the document, exact address (including query and fragment), tab and focused window. Only an opaque selection ID, origin and tab ID reach the trusted port.
2. The user can leave for Desktop. Closing the first popup after selection only parks the ticket; no read runs from a parked ticket or from a host message. The ticket expires 60 seconds after preview began and is not persisted. Navigation, tab/window switches, cancellation, loss of the trusted port or background restart invalidate it; temporarily leaving the browser entirely is allowed only while parked or awaiting return.
3. After the approved request, the user must reopen the toolbar popup on the same tab and review the privacy warning. Only its focused, visible **Uygula** click with a trusted event and active user activation can start the fixed read. The isolated function rechecks the actual `Document`, nonce, full address, origin, visibility and expiry immediately before traversing text. Same-address reloads do not inherit permission. At most 4,096 text nodes are visited and 16,384 UTF-16 units returned; form fields, private/hidden elements and sensitive identifiers are excluded. Ordinary visible text may still be personal. The popup never receives page text.
4. An admitted read consumes the selection. The background rechecks the target before forwarding the result; cancellation, an expired ticket or a late/malformed response cannot release it. Once a browser has received `executeScript`, it cannot be recalled; cancellation suppresses its result rather than claiming to interrupt synchronous page code. Missing required browser capabilities disable the flow without a fallback. No generic JavaScript, model command, selector, screenshot, fill, click or navigation is accepted. Actions with navigation or write effects still require a separate per-tab **pre-request** guard.

**Focused verification:** `node --test tests/integration/personal-browser-*.test.mjs` builds into a disposable directory and exercises the packaged popup entry points against synthetic WebExtension ports/DOM events. On macOS arm64 the package test also checks the helper signatures and unauthorized launch. It does not access a browser profile or prove installation, browser delivery timing, native registration, or end-to-end action approval.
