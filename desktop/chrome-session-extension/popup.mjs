export function setupPopup(api, doc, activation) {
  const el = id => doc.getElementById(id);
  const port = api.runtime.connect({ name: 'session-popup' });
  let view = {};
  const messages = {
    offline: 'Paste a new pairing card from the native Dragons Desktop dialog.', pairing: 'Pairing with Desktop…',
    ready: 'Choose the document to share.', checking: 'Checking the current document…',
    preview: 'Allow one read of visible text, or a Google search you review here. Visible text may contain personal information.',
    sharing: 'Checking that this is still the same document…', shared: 'Shared once. Continue in Desktop. Reopen this popup if the toolbar shows “?”.',
    'checking-selection': 'Checking the shared document…', claimed: 'Waiting for Desktop approval. For Google, reopen this popup to review the query.',
    running: 'Processing your one-time request…', review: 'Review the query before leaving this page.',
  };
  function render(state) {
    view = state;
    const { phase, origin, tabId } = state;
    el('status').textContent = [state.note, messages[phase]].filter(Boolean).join(' ');
    el('pairing').hidden = phase !== 'offline';
    el('target').hidden = !origin; el('tab').textContent = origin ? `Selected tab · #${tabId}` : 'Current tab'; el('origin').textContent = origin ?? '';
    el('review').hidden = phase !== 'review'; el('query').textContent = phase === 'review' ? state.query : '';
    el('share').hidden = phase !== 'preview'; el('preview').hidden = phase !== 'ready';
    el('cancel').hidden = !['shared', 'claimed', 'review'].includes(phase); el('cancel').textContent = phase === 'review' ? 'Decline search' : 'Cancel sharing';
    el('disconnect').hidden = phase === 'offline';
  }
  port.onMessage.addListener(render);
  port.onDisconnect.addListener(() => {
    render({ phase: 'closed', note: 'Session unavailable. Close and reopen this popup.' }); el('disconnect').hidden = true; el('card').value = '';
  });
  const phases = { pair: ['offline'], share: ['preview'], confirm: ['review'], preview: ['ready'], cancel: ['shared', 'claimed', 'review'] };
  for (const type of ['pair', 'share', 'confirm', 'preview', 'cancel', 'disconnect']) {
    el(type).addEventListener('click', event => {
      if (!event.isTrusted || !activation?.isActive || view.phase === 'closed' || (phases[type] && !phases[type].includes(view.phase))) return;
      const message = { type };
      if (type === 'pair') {
        message.ticket = el('card').value; el('card').value = '';
        if (!message.ticket) { el('status').textContent = 'Paste the card from Desktop first.'; el('card').focus(); return; }
      }
      if (type === 'share' || type === 'confirm') message.token = view.token;
      try { port.postMessage(message); } catch { /* disconnect clears the view */ }
    });
  }
}

if (globalThis.chrome?.runtime && globalThis.document) setupPopup(chrome, document, navigator.userActivation);
