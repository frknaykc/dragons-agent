# Export a VS Code selection to Dragons Desktop

This extension adds **Dragons: Export Selection for Desktop Review** to the Command Palette and the editor's selection context menu in VS Code 1.85+. In the macOS test bundle, use **Extensions → … → Install from VSIX…** and select `dragons-selected-text.vsix`. No service or Marketplace connection is required. To test the source without installing it, run this from the repository root:

```sh
code --new-window --extensionDevelopmentPath="$PWD/extensions/vscode-selected-text"
```

1. In that window, select one range in a local file or untitled editor. Run **Dragons: Export Selection for Desktop Review**. Save to a **new** file, for example `selection.dragonsrequest`. The extension does not overwrite files or export the surrounding document.
2. Create or resume a session in Dragons Desktop. In Chat, choose **Add context and options (+) → Import selected text** and choose the saved file. Check the read-only preview.
3. Click **Add to empty draft**. Edit or clear the text in the composer. Only the normal **Send request** action submits it to the attached session. **Cancel** discards the preview; an existing draft, even a space, is never replaced.
4. Delete the `.dragonsrequest` when finished. It contains unencrypted selected text and stays where you saved it; use a private local folder, not a synced or shared one. No source filename, workspace information or identity is included.

**Transport:** manual local document export/import, not a live extension connection. There is no file watcher, Finder open association, URL handler, clipboard reader, local server, application launch, or new host IPC. Remote VS Code windows and multiple selections are not supported.

**Format:** canonical UTF-8 `JSON.stringify({version: 1, text})`, no BOM, trailing whitespace or other fields. The text limit is 8,192 UTF-8 bytes. CRLF selections export as LF. Empty text, hidden control/format characters (except LF and tab), leading slash commands, Dragons inline-context references, angle-bracket markup, `scheme://` links and active URI schemes are refused. Ordinary source text is never evaluated. Until you choose Send, neither the preview nor the draft goes to the runtime or a model.
