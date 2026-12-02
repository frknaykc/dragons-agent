const form = document.querySelector('form'), input = form.querySelector('input'), status = document.querySelector('#pair-status');
const messages = new Map([
  ['paired', 'PASS: paired with Dragons Desktop'], ['no-session', 'No matching Desktop session.'],
  ['desktop-identity', 'Desktop identity check failed.'], ['helper-rejected', 'Desktop did not accept the helper.'],
  ['proof', 'Desktop proof did not match.'], ['ack', 'Desktop did not confirm pairing.'],
]);
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!event.isTrusted || !navigator.userActivation.isActive || form.hidden || !/^[0-9a-f]{32}$/.test(input.value)) return;
  const ticket = input.value; input.value = ''; form.hidden = true;
  let port, timer, failure = 'Chrome could not start or reach the pairing helper.';
  try {
    const result = await new Promise((resolve, reject) => {
      port = chrome.runtime.connectNative('org.dragonsagent.desktop_pair');
      port.onMessage.addListener(resolve);
      port.onDisconnect.addListener(() => {
        const message = chrome.runtime.lastError?.message;
        if (message === 'Specified native messaging host not found.') failure = 'Chrome could not find the registered helper.';
        else if (message === 'Access to the specified native messaging host is forbidden.') failure = 'Chrome rejected this extension for the registered helper.';
        reject();
      });
      timer = setTimeout(reject, 7000);
      port.postMessage(ticket);
    });
    status.textContent = messages.get(result) ?? 'Unexpected helper response.';
    form.hidden = result === 'paired';
  } catch { status.textContent = failure; form.hidden = false; }
  finally { clearTimeout(timer); port?.disconnect(); }
});
