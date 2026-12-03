// macOS: TMPDIR=<scratch> node scripts/verify-host-egress-live.mjs (requires current dist).
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:https";
import { createRequire } from "node:module";
import { isAbsolute, join } from "node:path";
import { AgentRunCancelledError, runAgent } from "../dist/agent.js";
import { createHostEgressTool } from "dragons-agent/host-egress";

const ip = "127.0.0.1";
const url = `https://${ip}/fixture`;
let stage = "setup";
function check(condition) {
  if (!condition) throw new Error("Fixture check failed"); // Never interpolate captured data.
}

async function certificate() {
  check(process.env.TMPDIR && isAbsolute(process.env.TMPDIR));
  const dir = await mkdtemp(join(process.env.TMPDIR, "dragons-egress-"));
  try {
    const path = join(dir, "key.pem");
    const cert = execFileSync("/usr/bin/openssl", ["req", "-new", "-x509", "-newkey", "rsa:2048",
      "-nodes", "-sha256", "-days", "1", "-config", "/dev/stdin", "-keyout", path], {
      cwd: dir, env: { HOME: dir }, timeout: 10_000, stdio: ["pipe", "pipe", "ignore"],
      input: `[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=extensions\n[dn]\nCN=loopback-fixture\n[extensions]\nsubjectAltName=IP:${ip}\nextendedKeyUsage=serverAuth\n`,
    });
    return { cert, key: await readFile(path) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function verify() {
  check(process.env.NODE_TLS_REJECT_UNAUTHORIZED !== "0" && !process.env.NODE_DEBUG && !process.env.NODE_DEBUG_NATIVE);
  // Use the already locked OpenAI SDK peer without loading the SDK, a provider or a user's config.
  const require = createRequire(import.meta.url);
  const { Agent, buildConnector, fetch } = createRequire(require.resolve("openai"))("undici");
  const identity = await certificate();
  const token = randomBytes(32).toString("hex");
  const cancel = new AbortController();
  const closed = Promise.withResolvers();
  const counts = { untrustedRejected: 0, denied: 0, approved: 0, resolutions: 0, requests: 0,
    authenticated: 0, redactedEchoes: 0, redirects: 0, redirectTargetHits: 0, cancelledConnections: 0 };
  let action = "echo";
  const body = '{"probe":true}';
  const server = createServer(identity, (req, res) => {
    counts.requests++;
    if (req.url === "/redirect-target") counts.redirectTargetHits++;
    if (req.url !== "/fixture" || req.method !== "POST" || req.headers.host !== ip ||
      req.headers.authorization !== `Bearer ${token}` || req.headers["content-type"] !== "application/json") {
      res.writeHead(403).end();
      return;
    }
    let received = "";
    req.setEncoding("utf8").on("data", (chunk) => {
      if (received.length + chunk.length > body.length) req.destroy();
      else received += chunk;
    }).on("end", () => {
      if (received !== body) return res.writeHead(400).end();
      counts.authenticated++;
      if (action === "redirect") {
        counts.redirects++;
        res.writeHead(307, { location: "/redirect-target" }).end();
      } else if (action === "cancel") {
        res.once("close", () => {
          if (!res.writableFinished) counts.cancelledConnections++;
          closed.resolve();
        });
        cancel.abort(); // The request has crossed TLS; do not send a response.
      } else {
        res.end(req.headers.authorization); // Reflect only our authenticated synthetic fixture.
      }
    });
  });

  server.listen(0, ip);
  await once(server, "listening");
  const clients = [];
  try {
    // Shipped endpoint validation forbids a non-default URL port. Only map the TCP port;
    // preserve the HTTPS origin, HTTP Host, certificate identity and all tool fetch options.
    const port = server.address().port;
    function client(ca) {
      const connect = buildConnector({ ca, rejectUnauthorized: true, timeout: 3_000 });
      const agent = new Agent({ connect(options, callback) {
        if (options.protocol !== "https:" || options.hostname !== ip || Number(options.port || 443) !== 443) {
          return callback(new Error("Non-fixture destination refused"), null);
        }
        return connect({ ...options, port }, callback);
      } });
      clients.push(agent);
      return agent;
    }
    stage = "untrusted TLS control";
    try {
      await fetch(url, { dispatcher: client([]), signal: AbortSignal.timeout(3_000) });
    } catch (error) {
      check(error.cause?.code === "DEPTH_ZERO_SELF_SIGNED_CERT");
      counts.untrustedRejected++;
    }
    check(counts.untrustedRejected === 1 && counts.requests === 0);

    const dispatcher = client(identity.cert);
    const tool = createHostEgressTool({
      services: [{ id: "fixture", url, async bearerToken() { counts.resolutions++; return token; } }],
      fetchImpl: (input, init) => fetch(input, { ...init, dispatcher }),
    });
    check(tool.operation === "EXECUTE");
    async function attempt(allow, expected, signal) {
      const call = { callId: "probe", name: tool.name, arguments: JSON.stringify({ service: "fixture", body: JSON.parse(body) }) };
      let turns = 0;
      await runAgent({ task: "Test the registered fixture.", tools: [tool], signal,
        authorize(request) {
          check(request.operation === "EXECUTE" && request.name === tool.name && request.arguments === call.arguments);
          if (allow) counts.approved++; else counts.denied++;
          return allow;
        },
        onEvent(event) { check(!JSON.stringify(event).includes(token)); },
        model: { async respond(request) {
          check(!JSON.stringify(request.toolOutputs).includes(token));
          if (++turns === 1) return { responseId: "one", text: "", toolCalls: [call] };
          check(turns === 2 && expected !== undefined && request.toolOutputs.length === 1 &&
            request.toolOutputs[0].callId === call.callId && request.toolOutputs[0].output === expected);
          if (action === "echo" && allow) counts.redactedEchoes++;
          return { responseId: "two", text: "", toolCalls: [] };
        } },
      });
      check(turns === 2);
    }

    stage = "EXECUTE denial";
    await attempt(false, `Authorization denied for ${tool.name}.`);
    check(counts.denied === 1 && counts.resolutions === 0 && counts.requests === 0);
    stage = "authorized TLS echo";
    await attempt(true, "Bearer [redacted]");
    check(counts.redactedEchoes === 1 && counts.authenticated === 1 && counts.requests === 1 && counts.resolutions === 1);
    stage = "redirect refusal";
    action = "redirect";
    await attempt(true, "Service request failed or was cancelled.");
    check(counts.redirects === 1 && counts.redirectTargetHits === 0 && counts.requests === 2);
    stage = "in-flight cancellation";
    action = "cancel";
    const run = attempt(true, undefined, cancel.signal).then(() => check(false), (error) => check(error instanceof AgentRunCancelledError));
    // Require peer disconnect well before the shipped tool's own 15-second deadline.
    let timer;
    try {
      await Promise.race([Promise.all([run, closed.promise]), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Cancel deadline exceeded")), 4_000);
      })]);
    } finally { clearTimeout(timer); }
    check(counts.approved === 3 && counts.resolutions === 3 && counts.requests === 3 &&
      counts.authenticated === 3 && counts.cancelledConnections === 1);
    return counts;
  } finally {
    cancel.abort();
    try { await Promise.all(clients.map((agent) => agent.destroy())); }
    finally {
      const stopped = once(server, "close");
      server.close();
      server.closeAllConnections();
      await stopped;
    }
  }
}

try {
  console.log("PASS loopback HTTPS", JSON.stringify(await verify()));
} catch {
  console.error(`FAIL loopback HTTPS: ${stage}`); // No raw exception, tool output, headers or payload.
  process.exitCode = 1;
}
