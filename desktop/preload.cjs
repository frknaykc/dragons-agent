const { contextBridge, ipcRenderer } = require('electron');
// No Computer Use capability is exposed to the page. This isolated preload owns
// the fixed DOM target and rechecks it synchronously in the event-dispatch task.
let computerRevision = 1;
let computerClosed = false;
let inspectedControl;
const controlId = 'kanban-refresh';
function safeControl() {
  if (computerClosed || document.readyState !== 'complete' || document.body?.classList.contains('secret-page')
    || !document.getElementById('approval')?.hidden) return;
  const button = document.getElementById(controlId);
  if (!(button instanceof HTMLButtonElement) || !button.closest('#kanban-board') || !button.isConnected || button.disabled
    || button.textContent?.trim() !== 'Refresh board' || button.type !== 'button'
    || button.closest('#approval, #composer, form, [inert], [hidden]')) return;
  const style = getComputedStyle(button);
  const rect = button.getBoundingClientRect();
  if (style.display === 'none' || style.visibility !== 'visible' || style.pointerEvents === 'none'
    || style.opacity !== '1' || !Number.isFinite(rect.x) || !Number.isFinite(rect.y)
    || rect.width < 1 || rect.height < 1 || rect.x < 0 || rect.y < 0
    || rect.right > innerWidth || rect.bottom > innerHeight
    || document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) !== button) return;
  return { button, bounds: [rect.x, rect.y, rect.width, rect.height, innerWidth, innerHeight], element: {
    id: controlId, role: 'AXButton', label: 'Refresh board', x: Math.floor(rect.x), y: Math.floor(rect.y),
    width: Math.ceil(rect.right) - Math.floor(rect.x), height: Math.ceil(rect.bottom) - Math.floor(rect.y),
    editable: false, protected: false,
  } };
}
window.addEventListener('DOMContentLoaded', () => {
  new MutationObserver(records => {
    // The EXECUTE prompt and transcript change between inspection and dispatch.
    // Invalidate board/ancestor changes, not unrelated siblings. Hit testing and
    // exact geometry are checked again synchronously before the click.
    const board = document.getElementById('kanban-board');
    if (!board || records.some(r => board.contains(r.target) ||
      (r.type === 'attributes' && r.target.contains(board)) ||
      (r.type === 'childList' && Array.from(r.removedNodes).some(node => node.contains(board))))) computerRevision++;
  }).observe(document.body, {
    subtree: true, childList: true, attributes: true, characterData: true,
  });
});
window.addEventListener('pagehide', () => { computerClosed = true; computerRevision++; });
ipcRenderer.on('dragons:computer:action', (_event, request) => {
  if (!request || typeof request !== 'object' || typeof request.id !== 'string'
    || typeof request.windowId !== 'string' || request.elementId !== controlId
    || !['capture', 'click'].includes(request.action)) return;
  const target = safeControl();
  if (!target || !inspectedControl || target.button !== inspectedControl.button ||
    target.bounds.some((n, i) => n !== inspectedControl.bounds[i])) computerRevision++;
  const revision = `owned-${computerRevision}`;
  if (request.action === 'capture') {
    inspectedControl = target;
    ipcRenderer.send('dragons:computer:reply', { id: request.id, ok: !!target,
      ...(target ? { revision, element: target.element } : {}) });
    return;
  }
  if (!target || request.revision !== revision) {
    ipcRenderer.send('dragons:computer:reply', { id: request.id, ok: false }); return;
  }
  // No await or posted task between the DOM guard, main-process authorization,
  // and this exact existing app control's click. No arbitrary selector or text path.
  const permitted = ipcRenderer.sendSync('dragons:computer:authorize', {
    id: request.id, revision, windowId: request.windowId, elementId: controlId,
  });
  if (!permitted) { ipcRenderer.send('dragons:computer:reply', { id: request.id, ok: false }); return; }
  target.button.click();
  ipcRenderer.send('dragons:computer:reply', { id: request.id, ok: true });
});
// The sandbox gets only two fixed application channels, never ipcRenderer or a Node capability.
contextBridge.exposeInMainWorld('dragons', Object.freeze({
  /** @param {import('../dist/desktop/bridge.js').DesktopCommand} message */
  request: (message) => ipcRenderer.invoke('dragons:request', message),
  events: () => ipcRenderer.invoke('dragons:events'),
}));
