# Accounts, composer and modal follow-up — 2026-11-06

Mode: auto. Existing React/Electron application; no runtime rewrite or new dependencies.

## Scope
- Keep ChatGPT Subscription discoverable on Accounts while metadata is loading/unavailable; never infer a connected state or enable unsupported host actions.
- Use the existing host-owned device OAuth/browser flow. Present its verification code in a centered modal; poll host metadata and show Connected only after confirmed completion.
- Match Session, Library, Bots and Schedule inner navigation backgrounds to Settings, including theme changes.
- Add Image, Folder, File and URL composer choices backed by existing workspace listing and inline-context references. Preserve the draft; no automatic send, upload or URL fetch. Existing host containment/URL approval remains authoritative.
- Center model and other dialog windows with blurred backdrops, preserve mounted controller inputs, keyboard focus and Escape.

## Acceptance
- Focused frontend regressions, Desktop TypeScript and Electron geometry/interaction/theme checks using isolated fake hosts/profiles.
- Review the final scoped diff. No live credentials, OAuth account login, installed-app replacement, commit or release is authorized by this work.

Status: implementation in progress.
