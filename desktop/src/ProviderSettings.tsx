import { EmptyState } from "./components/ui/empty.js";
import { FieldLabel } from "./components/ui/field.js";
import { Badge } from "./components/ui/badge.js";
import { Card, CardHeader, CardTitle, CardDescription, CardFooter } from "./components/ui/card.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { useEffect, useRef, useState } from "react";
import { useStore } from "@nanostores/react";
import { Check, ChevronRight, Cpu, KeyRound, RefreshCw, Unplug, X } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./components/ui/dialog.js";
import { Input } from "./components/ui/input.js";
import { presentation } from "./presentation.js";
import { connectionSnapshot, connectionStatus, invalidateConnections, loadConnections, parseConnections, type ProviderConnection } from "./provider-connections.js";
import { loadDesktopSettings } from "./preferences.js";
import "./provider-settings.css";

export type ProviderPage = "accounts" | "api-keys" | "custom" | "local";
const keyProviders = new Set(["openai-api", "anthropic", "gemini", "openrouter"]);
// Discovery placeholder only: metadata must confirm availability before login is enabled.
const chatgptAccount: ProviderConnection = { id: "chatgpt", label: "ChatGPT Subscription", kind: "account", connected: false };

function endpointError(value: string, page: ProviderPage): string {
  try {
    if (!value || value.length > 2048 || /[\x00-\x20\x7f]/.test(value)) throw new Error();
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) throw new Error();
    if (page === "custom" && url.protocol === "https:") return "";
    // Literal loopback only, matching the host's credential-free Local boundary.
    if (page === "local" && ["http:", "https:"].includes(url.protocol)
      && ["127.0.0.1", "[::1]"].includes(url.hostname) && /^https?:\/\/(127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/.test(value)) return "";
  } catch { /* Generic bounded message: do not reflect an unsafe URL. */ }
  return page === "local" ? "Use a literal loopback URL (127.0.0.1 or [::1]) without credentials, query or fragment." : "Use a credential-free HTTPS URL without a query or fragment.";
}

export function ProviderSettings({ page }: { page: ProviderPage }) {
  const snapshot = useStore(connectionSnapshot);
  const status = useStore(connectionStatus);
  const activity = useStore(presentation.activity);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [account, setAccount] = useState<ProviderConnection | null>(null);
  const [endpoint, setEndpoint] = useState("");
  const [endpointDirty, setEndpointDirty] = useState(false);
  const generation = useRef(0);
  const locked = useRef(false);
  useEffect(() => {
    if (connectionStatus.get() === "idle") void loadConnections();
    const unsubscribe = presentation.activity.listen((state) => {
      if (state.stopped) { generation.current++; locked.current = false; setPending(false); setNotice(""); setError(""); setAccount(null); }
    });
    return () => { generation.current++; unsubscribe(); };
  }, []);
  useEffect(() => { setEndpointDirty(false); setEndpoint(connectionSnapshot.get()?.localEndpoint ?? ""); setError(""); setNotice(""); }, [page]);
  useEffect(() => { if (!endpointDirty) setEndpoint(snapshot?.localEndpoint ?? ""); }, [snapshot?.localEndpoint, endpointDirty]);

  const blocked = pending || activity.busy || activity.stopped;

  // Stored credentials can belong to the previous account during a reconnect.
  const accountComplete = !pending && status === "ready" && snapshot?.providers.some((p) => p.id === account?.id && p.connected && p.loginPending === false);
  const verificationCode = account && !accountComplete ? /^Open https:\/\/auth\.openai\.com\/codex\/device and enter code ([A-Za-z0-9-]{1,32})\. Run \/auth chatgpt to check completion, or \/logout chatgpt to cancel\.$/.exec(notice)?.[1] : undefined;
  const closeAccount = () => { setAccount(null); setNotice(""); };

  async function action(provider: ProviderConnection, verb: "login" | "logout" | "auth") {
    if (locked.current || presentation.activity.get().busy || presentation.activity.get().stopped
      || !(provider.id === "chatgpt" || keyProviders.has(provider.id))
      || (verb === "login" && !connectionSnapshot.get()?.providers.some((item) => item.id === provider.id))) return;
    const token = ++generation.current;
    locked.current = true; setPending(true); setError(""); setNotice("");
    if (verb === "login" && provider.kind === "account") setAccount(provider);
    // Invalidate every consumer before a credential operation can change its scope.
    window.dispatchEvent(new Event("dragons:account-changed"));
    try {
      const reply = await window.dragons.request({ type: "slash", content: `/${verb} ${provider.id}` });
      if (token !== generation.current || presentation.activity.get().stopped) return;
      if (!reply.ok || !reply.value || typeof reply.value !== "object" || !("text" in reply.value)
        || typeof reply.value.text !== "string" || reply.value.text.length > 4096) throw new Error();
      setNotice(reply.value.text);
      if (verb === "logout") setAccount(null);
    } catch {
      if (token === generation.current) setError("Provider operation unavailable. No successful connection is assumed; refresh status before retrying.");
    } finally {
      if (token === generation.current) {
        locked.current = false; setPending(false);
        // Host credential presence, not operation prose, determines the UI state.
        await loadConnections();
      }
    }
  }
  async function saveEndpoint(clear = false) {
    const current = connectionSnapshot.get();
    if (locked.current || presentation.activity.get().busy || presentation.activity.get().stopped || !current) return;
    const validation = clear ? "" : endpointError(endpoint.trim(), page);
    if (validation) { setError(validation); return; }
    const token = ++generation.current;
    locked.current = true; setPending(true); setError(""); setNotice("");
    try {
      const reply = await window.dragons.request({ type: "provider_endpoint_save", revision: current.revision, endpoint: clear ? "" : endpoint.trim() });
      if (token !== generation.current || presentation.activity.get().stopped) return;
      if (!reply.ok) throw new Error();
      const saved = parseConnections(reply.value);
      invalidateConnections(); connectionSnapshot.set(saved); connectionStatus.set("ready");
      setEndpointDirty(false); setEndpoint(saved.localEndpoint);
      setNotice(clear ? "Endpoint disconnected from the model selectors. Local runs use the adapter’s default loopback endpoint until another endpoint is configured." : "Endpoint saved for future Local runs. Server availability and model access are checked when used.");
      window.dispatchEvent(new Event("dragons:account-changed"));
      await loadConnections();
      await loadDesktopSettings();
    } catch {
      if (token === generation.current) setError("Endpoint was not saved. Your URL is kept. Refresh connection status before retrying if the profile changed.");
    } finally { if (token === generation.current) { locked.current = false; setPending(false); } }
  }
  const cards = activity.stopped ? [] : snapshot?.providers.filter((provider) => page === "accounts" ? provider.kind === "account" : provider.kind === "api-key") ?? (page === "accounts" ? [chatgptAccount] : []);
  const renderCard = (provider: ProviderConnection) => <Card size="sm" key={provider.id} asChild><article className="provider-card">
    <CardHeader className="provider-card-copy"><CardTitle asChild><h2>{provider.kind === "account" ? <Unplug size="var(--icon-lg)" /> : <KeyRound size="var(--icon-lg)" />}{provider.label}
      {provider.connected && <Badge variant="success" className="provider-connected"><Check size="var(--icon-sm)" />Connected</Badge>}</h2></CardTitle>
      {!snapshot && <FeedbackMessage>Connection status unknown. Refresh connections to enable sign-in.</FeedbackMessage>}
      <CardDescription asChild><p>{provider.kind === "account" ? "Sign in using your subscription. Complete verification through the trusted host; no API key is needed." : "Enter the key in the separate secure Desktop prompt. It stays in your profile’s OS credential store."}</p></CardDescription></CardHeader>
    <CardFooter className="provider-card-actions">
      <Button variant="outline" type="button" disabled={blocked || !snapshot} aria-label={`${provider.connected ? "Reconnect" : "Connect"} ${provider.label}`} onClick={() => void action(provider, "login")}>{provider.connected ? "Reconnect" : "Connect"}<ChevronRight size="var(--icon-md)" /></Button>
      {provider.connected && <Button variant="outline" type="button" disabled={blocked} aria-label={`Disconnect ${provider.label}`} onClick={() => void action(provider, "logout")}><Unplug size="var(--icon-md)" />Disconnect</Button>}
    </CardFooter>
  </article></Card>;
  return <section className="provider-settings" aria-label="Provider connections">
    <div className="provider-toolbar"><p>Connections belong to this profile. Connected means configured credentials or endpoint, not verified quota or model access.</p>
      <Button variant="outline" type="button" disabled={blocked || status === "loading"} onClick={() => void loadConnections()}><RefreshCw size="var(--icon-sm)" />Refresh connections</Button></div>
    {status === "loading" && <LoadingStatus>Checking provider connections…</LoadingStatus>}
    {status === "unavailable" && <FeedbackMessage variant="destructive">Connection status unavailable. Refresh to retry; no connection is assumed.</FeedbackMessage>}
    {(page === "accounts" || page === "api-keys") && <>
      {cards.some((provider) => provider.connected) && <><h2 className="provider-group-title">Connected</h2>{cards.filter((provider) => provider.connected).map(renderCard)}</>}
      <h2 className="provider-group-title">{page === "accounts" ? "Connect an account" : "Connect with an API key"}</h2>
      {cards.filter((provider) => !provider.connected).map(renderCard)}
      {snapshot && !cards.length && <EmptyState size="compact" description="No supported providers are available for this connection method." />}
      {page === "accounts" && <p className="settings-footnote">Only subscription adapters implemented in Dragons are listed. Other providers can be connected under API Keys when supported.</p>}
      {page === "api-keys" && <p className="settings-footnote">Environment credentials can keep a provider connected after an OS-stored key is removed. Named key slots remain managed through the existing /login commands.</p>}
    </>}
    {(page === "custom" || page === "local") && <Card className="provider-endpoint">
      <h2><Cpu size="var(--icon-lg)" />{page === "local" ? "Run models locally" : "OpenAI-compatible endpoint"}</h2>
      <p>{page === "local" ? "Start Ollama, LM Studio or another OpenAI-compatible server yourself, then connect its literal loopback URL." : "Connect a credential-free HTTPS server using the existing Local adapter. Authenticated custom endpoints are not supported."}</p>
      <p className="settings-footnote">Custom Endpoint and Local share one endpoint per profile and appear as Local in model selectors. Changing it affects future Local runs, including existing sessions. In-flight requests keep their captured endpoint.</p>
      <form onSubmit={(event) => { event.preventDefault(); void saveEndpoint(); }}>
        <FieldLabel htmlFor="provider-endpoint">Endpoint URL</FieldLabel>
        <Input id="provider-endpoint" type="url" maxLength={2048} autoComplete="off" spellCheck={false} value={endpoint} placeholder={page === "local" ? "http://127.0.0.1:11434/v1" : "https://models.example.com/v1"} disabled={blocked} onChange={(event) => { setEndpoint(event.target.value); setEndpointDirty(true); setError(""); }} />
        <div className="settings-actions"><Button variant="outline" type="submit" disabled={blocked || !snapshot}>Connect endpoint</Button>
          {snapshot?.localEndpoint && <Button variant="outline" type="button" disabled={blocked} onClick={() => void saveEndpoint(true)}>Disconnect endpoint</Button>}</div>
      </form>
    </Card>}
    {error && !activity.stopped && <FeedbackMessage variant="destructive">{error}</FeedbackMessage>}
    {notice && !account && !activity.stopped && <FeedbackMessage className="settings-notice">{notice}</FeedbackMessage>}
    <Dialog open={!!account} onOpenChange={(open) => { if (!open && account && !pending) { if (accountComplete) closeAccount(); else void action(account, "logout"); } }}>
      <DialogContent overlayClassName="provider-dialog-overlay" className="provider-dialog" onEscapeKeyDown={(event) => { if (pending) event.preventDefault(); }} onPointerDownOutside={(event) => event.preventDefault()}>
        <div className="dialog-heading"><DialogTitle>Sign in to {account?.label}</DialogTitle><DialogClose variant="ghost" size="icon" disabled={pending} aria-label="Close sign-in"><X size="var(--icon-lg)" /></DialogClose></div>
        <DialogDescription>Your browser opens the ChatGPT verification page. Sign in there and enter the code below. This window updates automatically after verification. Cancelling also removes any stored ChatGPT sign-in.</DialogDescription>
        {verificationCode ? <div className="provider-verification">
          <span>Verification code</span><output aria-label="Verification code">{verificationCode}</output>
          <p>Enter this code at <span>https://auth.openai.com/codex/device</span></p>
          <LoadingStatus>Waiting for you to finish signing in…</LoadingStatus>
        </div> : <>{accountComplete ? <FeedbackMessage variant="success">Connected. Account model lists will refresh automatically.</FeedbackMessage> : <LoadingStatus>{pending ? "Contacting account service…" : notice || "Waiting for authorization…"}</LoadingStatus>}</>}
        {error && <FeedbackMessage variant="destructive">{error}</FeedbackMessage>}
        <div className="settings-actions"><Button variant="outline" type="button" disabled={blocked || status === "loading"} onClick={() => void loadConnections()}>Check connection</Button>
          {accountComplete ? <DialogClose disabled={blocked}>Done</DialogClose> : <Button variant="outline" type="button" disabled={blocked} onClick={() => { if (account) void action(account, "logout"); }}>Cancel sign-in</Button>}</div>
      </DialogContent>
    </Dialog>
  </section>;
}
