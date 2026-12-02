const button = document.getElementById("check"), status = document.getElementById("result");
const runtime = (globalThis.browser ?? globalThis.chrome)?.runtime;
button.addEventListener("click", async (event) => {
  if (!event.isTrusted || button.disabled) return;
  button.disabled = true;
  status.textContent = "Checking…";
  const nonce = crypto.randomUUID().replaceAll("-", "");
  let timer, port;
  try {
    const reply = await new Promise((resolve, reject) => {
      port = runtime.connectNative("org.dragonsagent.parent_probe");
      port.onDisconnect.addListener(() => { void runtime.lastError; reject(); });
      port.onMessage.addListener(resolve);
      timer = setTimeout(reject, 7000);
      port.postMessage(nonce);
    });
    status.textContent = reply === `parent:${nonce}` ? "PASS: browser helper launched" : "FAIL: invalid helper response";
  } catch { status.textContent = "FAIL: browser helper unavailable"; }
  finally { clearTimeout(timer); port?.disconnect(); button.disabled = false; }
});
