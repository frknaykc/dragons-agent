const api = globalThis.browser ?? globalThis.chrome;
const el = (id) => document.getElementById(id);
const status = {
  closed: "Doğrulanmış bağlantı veya geçerli seçim yok; okuma kapalı.", preview: "Bu sekmeyi bir istek için seçebilirsiniz. Henüz metin okunmaz.",
  parked: "Seçim park edildi. Desktop onayından sonra bu açılır pencereyi yeniden açın.", review: "Aşağıdaki uyarıyı inceleyin. Sadece Uygula bu tek okumaya izin verir.",
  reading: "Sekme ve belge doğrulanıyor…", done: "Tek okuma tamamlandı; seçim sona erdi.",
};
let port, phase;
function render(msg) {
  phase = Object.hasOwn(status, msg?.phase) ? msg.phase : "closed";
  el("status").textContent = status[phase];
  el("target").textContent = msg?.origin ? `${msg.origin} · sekme ${msg.tabId} · pencere ${msg.windowId}` : "";
  el("select").disabled = phase !== "preview"; el("apply").disabled = phase !== "review";
  el("cancel").disabled = !["preview", "parked", "review", "reading"].includes(phase);
}
function close() {
  const p = port; port = undefined; render({ phase: "closed" });
  try { p?.disconnect(); } catch { /* EOF */ }
}
try {
  if (api?.extension?.getViews?.({ type: "popup" })?.includes(window) !== true ||
      typeof navigator.userActivation?.isActive !== "boolean" || typeof document.hasFocus !== "function") throw new Error("Popup gesture unavailable.");
  port = api.runtime.connect({ name: "dragons-read-popup" });
  port.onDisconnect.addListener(() => { void api.runtime.lastError; close(); });
  port.onMessage.addListener((msg) => { if (port) render(msg); });
  for (const [button, type] of [["select", "select"], ["apply", "apply"], ["cancel", "cancel"]]) {
    el(button).addEventListener("click", (event) => {
      if (!event.isTrusted || navigator.userActivation?.isActive !== true || !document.hasFocus() ||
          document.visibilityState !== "visible" || el(button).disabled || !port) return;
      el(button).disabled = true;
      try { port.postMessage({ type }); } catch { close(); }
    });
  }
  window.addEventListener("blur", close); window.addEventListener("pagehide", close);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState !== "visible") close(); });
} catch { close(); }
