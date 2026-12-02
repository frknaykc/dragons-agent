// The native menu owns this session; renderer IPC cannot start, pair or replace it.
// Keep the bridge object unique to one link so a pending run cannot follow a reconnect.
export const sessionExtensionId = 'amfjdmfjknepnkjfafgijjdfnebbjepd';
export function createChromeSessionMenu({ window, local, dialog, makeLink = async () => {
  const { createChromeSessionLink } = await import('./chrome-session-link.mjs');
  return createChromeSessionLink({ extensionId: sessionExtensionId });
} }) {
  let owner, disposed = false;
  function stop() {
    const old = owner;
    owner = undefined;
    if (!old) return;
    old.life.abort();
    if (local.personalBrowser === old.capability) delete local.personalBrowser;
    old.link?.close();
  }
  async function start() {
    if (disposed || window.isDestroyed() || !window.isFocused()) return;
    stop();
    const session = owner = { life: new AbortController() };
    try {
      const link = await makeLink();
      if (session !== owner) { link.close(); return; }
      session.link = link;
      const ticket = await link.start();
      if (session !== owner) return;
      const { response } = await dialog.showMessageBox(window, { title: 'Chrome tab sharing', message: 'Connect the Dragons Tab extension',
        detail: `Enter this temporary key only in the Chrome extension from this ZIP, then choose Continue here. Do not send it in chat.\n\n${ticket}`,
        buttons: ['Cancel', 'Continue'], defaultId: 0, cancelId: 0, signal: session.life.signal });
      if (owner !== session) return;
      if (response !== 1 || window.isDestroyed()) { stop(); return; }
      local.personalBrowser = session.capability = Object.freeze({ bridge: Object.freeze({
        select: signal => link.select(signal), read: (id, signal) => link.read(id, signal), google: (id, query, signal) => link.google(id, query, signal),
      }) });
    } catch {
      if (session !== owner) return;
      stop();
      if (!window.isDestroyed()) await dialog.showMessageBox(window, { message: 'Chrome tab sharing could not be started.' }).catch(() => {});
    }
  }
  return {
    items: () => disposed ? [] : [
      { label: owner ? 'Reconnect Chrome tab sharing…' : 'Connect Chrome tab sharing…', click: start },
      ...(owner ? [{ label: 'Disconnect Chrome tab sharing', click: stop }] : []), { type: 'separator' },
    ],
    close() { disposed = true; stop(); },
  };
}
