/** Captures the presentation boundary for VM controller tests. Mounted React tests
 * separately verify the slots, roles, focus, filtering and resulting controls. */
export function controllerScreen(element: (id: string) => any) {
  const lists: Record<string, any[]> = {};
  const options: Record<string, any[]> = {};
  const notices: Record<string, { text: string; kind: string; action?: { activate(): void } }> = {};
  const capture = { diff: "", preview: null as { path: string; image?: string; text?: string } | null, lists, options, notices, board: [] as any[], suggestions: null as any, pane: null as string | null, providersDisabled: false };
  const screen = {
    rows(id: string, value: any[] = []) { lists[id] = value; },
    options(id: string, value: any[] = []) { options[id] = value; },
    preview(value: typeof capture.preview = null) { capture.preview = value; },
    diff(value = "") { capture.diff = value; },
    board(value: any[] = []) { capture.board = value; },
    notice(id: string, kind: string, text: string, action?: { activate(): void }) {
      notices[id] = { text, kind, action };
      element(id).textContent = text;
    },
    suggestions(value: unknown) { capture.suggestions = value; },
    disableProviders(value: boolean) { capture.providersDisabled = value; },
  };
  const chat = {
    status() {},
    showPane(name: string | null) { capture.pane = name; },
    pane: { get: () => capture.pane, listen: () => () => {} },
    reset() { element("messages").replaceChildren(); },
    message(role: string, text: string) {
      const message = { role, textContent: text.slice(-32000) };
      element("messages").append(message);
      return message;
    },
  };
  return { capture, screen, chat };
}
