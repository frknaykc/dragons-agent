import { readFileSync } from "node:fs";

// Immutable build-time documents. The packaged CLI does not depend on React or a bundler.
export const dashboardHtml = readFileSync(new URL("./dashboard.html", import.meta.url), "utf8");
export const dashboardCss = readFileSync(new URL("./dashboard.css", import.meta.url), "utf8");

export const dashboardScript = String.raw`(() => {
  "use strict";
  const el = (id) => document.getElementById(id);
  const fromTemplate = (id) => el(id).content.firstElementChild.cloneNode(true);
  let token = "", connection = "", sequence = 0, tail = Promise.resolve(), stream = null;
  let session = null, run = null, pending = new Set(), generation = 0, lastFinished = null, runRevision = 0, mcpRevision = 0;
  const ids = ["disconnect", "provider", "model", "create", "owned-sessions", "sessions-refresh", "resume-id", "resume", "refresh", "mcp-refresh"];
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function notice(text) { el("notice").textContent = text; }
  function controls() {
    for (const id of ids) el(id).disabled = !connection;
    el("create").disabled = !connection || !!run;
    el("resume").disabled = !connection || !!run;
    el("send").disabled = !connection || !session || !!run;
    el("message").disabled = !connection || !session || !!run;
    el("cancel").disabled = !connection || !run;
    el("session-id").textContent = session ? session.id : "None";
    el("state").textContent = connection ? "Connected" : "Offline";
  }
  function line(text) {
    const p = fromTemplate("activity-row"); p.textContent = String(text).slice(0, 8000);
    const log = el("events"); log.appendChild(p);
    while (log.children.length > 100) log.removeChild(log.firstChild);
    log.scrollTop = log.scrollHeight;
  }
  function reset() {
    generation++; runRevision++; mcpRevision++; if (stream) stream.abort(); stream = null;
    token = ""; connection = ""; sequence = 0; tail = Promise.resolve();
    session = null; run = null; lastFinished = null; pending.clear();
    el("approvals").replaceChildren(); el("events").replaceChildren(); el("owned-sessions").replaceChildren(); el("provider").replaceChildren(); el("provider-list").replaceChildren(); el("mcp-list").replaceChildren();
    el("status").textContent = "Not connected"; el("mcp-status").textContent = "Not connected"; el("resume-id").value = ""; el("message").value = ""; el("model").value = ""; controls();
  }
  function selectSession(value) {
    session = value; runRevision++; run = null; lastFinished = null; pending.clear();
    el("approvals").replaceChildren(); el("events").replaceChildren();
    el("message").value = ""; el("status").textContent = "Not refreshed";
    controls();
  }
  function headers(id) {
    return { authorization: "Bearer " + token, ...(id ? { "x-dragons-connection": id } : {}) };
  }
  async function json(path, method, value, id) {
    const response = await fetch(path, { method, headers: { ...headers(id), ...(value === undefined ? {} : { "content-type": "application/json" }) },
      ...(value === undefined ? {} : { body: JSON.stringify(value) }), credentials: "omit", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw Error("Remote request rejected (" + response.status + "). Reconnect before retrying.");
    const reply = await response.json();
    if (!reply || typeof reply.ok !== "boolean") throw Error("Malformed remote response.");
    if (!reply.ok) throw Error("Remote command rejected: " + String(reply.error && reply.error.code || "unknown"));
    return reply.value;
  }
  function command(value) {
    const current = generation, id = connection;
    const next = tail.then(() => {
      if (current !== generation || !id || id !== connection) throw Error("Connection changed.");
      return json("/command", "POST", { sequence: ++sequence, command: value }, id);
    }).then((reply) => {
      if (current !== generation || id !== connection) throw Error("Connection changed.");
      return reply;
    });
    tail = next.catch(() => {});
    return next;
  }
  async function action(fn) {
    const current = generation;
    try { await fn(); if (current === generation) notice(""); }
    catch (error) {
      if (current !== generation) return;
      notice(error.message || "Request failed."); await disconnect();
    }
  }
  async function disconnect() {
    const id = connection, credential = token;
    reset(); if (id) {
      try { await fetch("/connection", { method: "DELETE", headers: { authorization: "Bearer " + credential, "x-dragons-connection": id }, credentials: "omit", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000) }); }
      catch { /* Host closes abandoned streams. */ }
    }
  }
  function lspScope(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)
      || Object.keys(value).sort().join(",") !== "args,command,document"
      || typeof value.command !== "string" || !/^(?:\/|[a-zA-Z]:\\)/.test(value.command)
      || typeof value.document !== "string" || !value.document || value.document.length > 512
      || !Array.isArray(value.args) || value.args.length > 16) return null;
    const fields = [value.command, ...value.args, value.document];
    if (fields.some((text) => typeof text !== "string" || text.length > 2048
      || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(text) || text.includes("[REDACTED]")
      || /(?:^|[\s=])--?(?:api[-_]?key|access[-_]?token|refresh[-_]?token|token|password|secret|credential|authorization|auth)(?:[=\s]|$)/i.test(text))
      || new TextEncoder().encode(JSON.stringify(value)).length > 4096) return null;
    return "Command: " + JSON.stringify(value.command) + "\nArgs: " + JSON.stringify(value.args)
      + "\nDocument: " + JSON.stringify(value.document) + "\nOne document, one process; no future startup permission.";
  }
  function urlScope(value) {
    if (typeof value !== "string" || value.length > 2048 || /[\s\p{C}\\]/u.test(value)) return null;
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash
        || url.href !== value || !url.hostname.includes(".") || url.hostname.endsWith(".")
        || /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion)$/.test(url.hostname)
        || /^\d+(?:\.\d+){3}$/.test(url.hostname) || url.hostname.includes(":")) return null;
      return "HTTPS GET " + value + "\nOne request, no redirects; no future network permission.";
    } catch { return null; }
  }
  function planScope(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)
      || Object.keys(value).length !== 3 || value.kind !== "plan_set_status"
      || typeof value.taskId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value.taskId)
      || !["TODO", "IN_PROGRESS", "DONE"].includes(value.status)) return null;
    return "Plan task: " + value.taskId + "\nNew status: " + value.status + "\nOne task, one status change; no future plan permission.";
  }
  function approval(event) {
    if (!run || event.runId !== run || !session || event.sessionId !== session.id || typeof event.approvalId !== "string" || pending.has(event.approvalId)) return;
    pending.add(event.approvalId);
    const scope = event.toolName === "lsp_diagnostics_start" ? lspScope(event.lspApproval)
      : event.toolName === "inline_context_url" ? urlScope(event.contextUrl)
      : event.toolName === "plan_set_status" && event.operation === "WRITE" ? planScope(event.planApproval) : "";
    if ((event.toolName === "lsp_diagnostics_start" || event.toolName === "inline_context_url") && (event.operation !== "EXECUTE" || !scope)) {
      notice("Approval scope unavailable; request denied.");
      void command({ type: "approve", sessionId: session.id, runId: run, approvalId: event.approvalId, decision: "deny" })
        .catch(() => { void disconnect(); });
      return;
    }
    const box = fromTemplate("approval-card");
    const title = fromTemplate("approval-title"); title.textContent = "Approval requested: " + String(event.operation || "tool").slice(0, 16) + " · " + String(event.toolName || "request").slice(0, 128)
      + (scope || "\nScope unavailable: tool arguments are withheld. Deny or cancel, then retry from the CLI or Desktop to approve; this dashboard can only deny it."); box.appendChild(title);
    for (const [label, decision] of (scope ? [["Allow once", "allow_once"], ["Deny", "deny"]] : [["Deny", "deny"]])) {
      const button = fromTemplate(decision === "allow_once" ? "approval-allow" : "approval-deny"); button.textContent = label;
      button.addEventListener("click", () => action(async () => {
        if (!pending.delete(event.approvalId)) return;
        box.remove(); await command({ type: "approve", sessionId: session.id, runId: run, approvalId: event.approvalId, decision });
      })); box.appendChild(button);
    }
    el("approvals").appendChild(box);
  }
  function eventReceived(event) {
    if (!event || typeof event.type !== "string" || typeof event.runId !== "string" || typeof event.sessionId !== "string" || event.sessionId !== (session && session.id)) return;
    if (event.type === "run_started") { if (!run) { run = event.runId; runRevision++; } line("Run started"); }
    if (event.runId !== run) return;
    if (event.type === "assistant_delta") line(event.text || "");
    else if (event.type === "tool_activity") line("Tool: " + String(event.toolName || "unknown") + " · " + String(event.phase || "activity"));
    else if (event.type === "approval_requested") approval(event);
    else if (event.type === "event_stream_truncated") line("Event stream truncated; inspect status before further actions.");
    else if (event.type === "run_completed" || event.type === "run_failed" || event.type === "run_cancelled") {
      line(event.type === "run_completed" ? "Completed: " + String(event.result && event.result.finalText || "") : event.type);
      lastFinished = run; run = null; runRevision++; pending.clear(); el("approvals").replaceChildren();
    }
    controls();
  }
  async function consume(body, current) {
    const reader = body.getReader(), decoder = new TextDecoder(); let buffer = "";
    try {
      while (generation === current) {
        const part = await reader.read(); if (generation !== current || part.done) break;
        buffer += decoder.decode(part.value, { stream: true });
        if (buffer.length > 65536) throw Error("Event exceeds limit.");
        let end;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const frame = buffer.slice(0, end); buffer = buffer.slice(end + 2);
          const data = frame.split("\n").find((line) => line.startsWith("data: "));
          if (data) eventReceived(JSON.parse(data.slice(6)));
        }
      }
    } catch { /* A broken stream must disconnect, never replay actions. */ }
    finally { reader.cancel().catch(() => {}); if (generation === current) { notice("Event stream disconnected. Reconnect to inspect status; do not resend automatically."); await disconnect(); } }
  }
  let connecting = false;
  el("login").addEventListener("submit", (event) => { event.preventDefault(); if (connecting) return;
    connecting = true;
    void (async () => {
    await disconnect(); const current = generation;
    try {
      token = el("token").value; el("token").value = "";
      if (!/^[A-Za-z0-9_-]{32,256}$/.test(token)) throw Error("Invalid transport token.");
      const id = (await json("/connect", "POST", {})).connectionId;
      if (current !== generation) return;
      connection = id;
      if (typeof connection !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(connection)) throw Error("Invalid connection.");
      stream = new AbortController();
      const response = await fetch("/events", { headers: headers(connection), signal: stream.signal, credentials: "omit", redirect: "error", cache: "no-store" });
      if (current !== generation) return;
      if (!response.ok || !response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) throw Error("Event stream unavailable.");
      void consume(response.body, current);
      const providers = await command({ type: "providers" });
      if (!Array.isArray(providers)) throw Error("Invalid provider list.");
      el("provider").replaceChildren(); el("provider-list").replaceChildren();
      const defaultOption = fromTemplate("provider-option"); defaultOption.value = ""; defaultOption.textContent = "Default"; el("provider").appendChild(defaultOption);
      for (const provider of providers.slice(0, 64)) {
        if (!provider || typeof provider.id !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(provider.id)) continue;
        const option = fromTemplate("provider-option"); option.value = provider.id; option.textContent = String(provider.label || provider.id).slice(0, 128); el("provider").appendChild(option);
        const item = fromTemplate("metadata-row");
        item.textContent = option.textContent + " · " + String(provider.defaultModel || "Unknown model").slice(0, 256)
          + " · " + (["api-key", "oauth", "none"].includes(provider.credentialRequirement) ? provider.credentialRequirement : "unknown");
        el("provider-list").appendChild(item);
      }
      if (current === generation) { controls(); line("Connected. Create or resume a session."); notice(""); }
    } catch (error) { if (current === generation) { notice(error.message || "Request failed."); await disconnect(); } }
    finally { connecting = false; }
    })();
  });
  el("disconnect").addEventListener("click", () => { void disconnect(); });
  el("mcp-refresh").addEventListener("click", () => {
    const current = generation, id = connection, revision = ++mcpRevision;
    el("mcp-list").replaceChildren(); el("mcp-status").textContent = "Loading MCP servers…"; el("mcp-refresh").disabled = true;
    void (async () => {
      try {
        const servers = await command({ type: "mcp_status" });
        if (current !== generation || id !== connection || revision !== mcpRevision) return;
        if (!Array.isArray(servers) || servers.length > 100 || servers.some(server => !server
          || typeof server.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(server.id)
          || !["connected", "disconnected"].includes(server.state) || !["stdio", "http"].includes(server.transport)
          || !Number.isSafeInteger(server.toolCount) || server.toolCount < 0)) throw Error("Invalid MCP status.");
        for (const server of servers) {
          const item = fromTemplate("metadata-row");
          item.textContent = server.id + " · " + server.state + " · " + server.transport + " · " + server.toolCount + " tools";
          el("mcp-list").appendChild(item);
        }
        el("mcp-status").textContent = servers.length + " configured servers" + (servers.length === 100 ? " · limited to 100" : "");
      } catch {
        if (current !== generation || id !== connection || revision !== mcpRevision) return;
        el("mcp-list").replaceChildren(); el("mcp-status").textContent = "MCP status unavailable in this connection.";
      } finally { if (current === generation && id === connection && revision === mcpRevision) el("mcp-refresh").disabled = false; }
    })();
  });
  el("sessions-refresh").addEventListener("click", () => action(async () => {
    const current = generation, id = connection;
    const owned = await json("/sessions", "GET", undefined, id);
    if (current !== generation || id !== connection) return;
    if (!Array.isArray(owned) || owned.length > 128 || owned.some((entry) => typeof entry !== "string" || !uuid.test(entry))) throw Error("Invalid owned sessions.");
    const select = el("owned-sessions"); select.replaceChildren();
    const empty = fromTemplate("provider-option"); empty.value = ""; empty.textContent = "Choose a session"; select.appendChild(empty);
    for (const id of owned) { const option = fromTemplate("provider-option"); option.value = id; option.textContent = id; select.appendChild(option); }
    select.value = "";
  }));
  el("owned-sessions").addEventListener("change", () => { if (connection) el("resume-id").value = el("owned-sessions").value; });
  el("create").addEventListener("click", () => action(async () => {
    const provider = el("provider").value, model = el("model").value.trim();
    const value = await command({ type: "create", ...(provider ? { provider } : {}), ...(model ? { model } : {}) });
    if (!value || !uuid.test(value.id)) throw Error("Invalid session response.");
    selectSession(value); line("Session created: " + session.id);
  }));
  el("resume").addEventListener("click", () => action(async () => {
    const sessionId = el("resume-id").value.trim(); if (!uuid.test(sessionId)) { notice("Enter a valid session ID."); return; }
    const value = await command({ type: "resume", sessionId });
    if (!value || value.id !== sessionId) throw Error("Invalid session response.");
    selectSession(value); await refresh();
  }));
  async function refresh() {
    const selected = session, revision = runRevision, current = generation;
    const status = await command({ type: "status" });
    if (selected !== session || revision !== runRevision || current !== generation) return;
    el("status").textContent = JSON.stringify(status, null, 2).slice(0, 12000);
    if (status && typeof status.activeRunId === "string" && status.activeRunId && status.activeRunId !== lastFinished) {
      if (run !== status.activeRunId) { run = status.activeRunId; runRevision++; line("Active run observed; approvals belong to the original sender."); }
    } else if (run) {
      run = null; runRevision++; pending.clear(); el("approvals").replaceChildren();
    }
    controls();
  }
  el("refresh").addEventListener("click", () => action(refresh));
  el("send").addEventListener("click", () => action(async () => {
    const content = el("message").value.trim(); if (!content || !session || run) return;
    const admitted = await command({ type: "send", sessionId: session.id, content });
    if (!admitted || typeof admitted.runId !== "string" || admitted.sessionId !== session.id) throw Error("Invalid run admission.");
    run = admitted.runId === lastFinished ? null : admitted.runId;
    el("message").value = ""; controls(); line("Sent: " + content);
  }));
  el("cancel").addEventListener("click", () => action(async () => { if (run) await command({ type: "cancel", runId: run }); }));
  controls();
})();`;
