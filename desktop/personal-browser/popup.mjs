import { allowedOrigins, browserLabel, browserId } from "./package-policy.mjs";
import { openPairing } from "./popup-pairing.mjs";

const byId = (id) => document.getElementById(id);
byId("browser").textContent = `${browserLabel} · Dragons tab selection`;
const messages = {
  preview: "Review this tab before selecting it.",
  checking: "Verifying the selected tab…",
  selected: "Selection sent. This is not confirmation of Desktop pairing or action approval.",
  closed: "No tab selected. Check the configured origin and native host, then reopen to try again.",
};
const session = openPairing({ browser: globalThis.browser ?? globalThis.chrome, browserId, allowedOrigins,
  render(phase, target) {
    byId("select").disabled = phase !== "preview";
    byId("cancel").disabled = phase === "closed";
    byId("status").textContent = messages[phase];
    byId("target").textContent = target ? `${target.origin} · tab ${target.tabId} · window ${target.windowId}` : "";
  },
});
byId("select").addEventListener("click", (event) => { if (event.isTrusted) void session.confirm(); });
byId("cancel").addEventListener("click", session.cancel);
window.addEventListener("pagehide", session.cancel, { once: true });
window.addEventListener("blur", session.cancel, { once: true });
document.addEventListener("visibilitychange", () => { if (document.hidden) session.cancel(); });
