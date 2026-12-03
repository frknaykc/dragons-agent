import { PairDiagnostic, PairForm } from "./pair-diagnostic.js";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Button } from "../src/components/ui/button.js";
import { Input } from "../src/components/ui/input.js";
import { Badge } from "../src/components/ui/badge.js";
import { Alert, AlertDescription, FeedbackMessage } from "../src/components/ui/alert.js";
import { CodeBlockContent } from "../src/components/ui/code-block.js";
import { Field, FieldLabel } from "../src/components/ui/field.js";
import { Card, CardContent, CardHeader, CardTitle } from "../src/components/ui/card.js";
import { NativeSelect, NativeSelectOption } from "../src/components/ui/native-select.js";
import { Textarea } from "../src/components/ui/textarea.js";
import { Item, ItemDescription } from "../src/components/ui/item.js";

type DocumentProps = {
  title: string;
  children: ReactNode;
  scripts: string[];
  css?: string;
  lang?: string;
  policy?: string;
  page?: "secret" | "popup" | "dashboard";
};

// Only markup and local asset references leave this build module. Isolated clients keep their own scripts.
function Document({ title, children, scripts, css = "popup.css", lang = "en", policy, page = "popup" }: DocumentProps) {
  return <html lang={lang}><head>
    <meta charSet="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
    {policy && <meta httpEquiv="Content-Security-Policy" content={policy} />}
    <title>{title}</title><link rel="stylesheet" href={css} />
  </head><body className={page === "secret" ? "secret-page" : undefined}><main className={`surface-page surface-${page}`}>{children}</main>
    {scripts.map(src => <script key={src} type={page === "popup" ? "module" : undefined} src={src} defer={page !== "popup" || undefined} />)}
  </body></html>;
}

function Secret() {
  return <Document page="secret" title="Save provider API key" scripts={["secret.js"]} css="style.css"
    policy="default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'">
    <header><h1>Save provider API key</h1><p id="secret-description">Saved only in this profile’s OS credential storage. Provider access is not verified.</p></header>
    <form id="secret-form" autoComplete="off">
      <Field><FieldLabel htmlFor="secret">API key</FieldLabel><Input id="secret" aria-describedby="secret-description" type="password" maxLength={8192}
        autoComplete="off" spellCheck={false} autoCapitalize="off" autoFocus required /></Field>
      <div className="surface-actions"><Button type="submit">Save key</Button><Button variant="outline" id="cancel" type="button">Cancel</Button></div>
      <FeedbackMessage descriptionId="error" variant="destructive" />
    </form>
  </Document>;
}

function ShareTab() {
  return <Document title="Dragons · Share a tab" scripts={["popup.mjs"]}>
    <header><span>Dragons / Desktop</span><h1>Share a tab</h1></header><FeedbackMessage descriptionId="status">Connecting to extension…</FeedbackMessage>
    <section id="pairing" hidden><Field><FieldLabel htmlFor="card">Pairing card</FieldLabel><Input id="card" type="password"
      autoComplete="off" spellCheck={false} maxLength={8192} placeholder="Paste the card from Desktop" /></Field><Button id="pair" type="button">Connect to Desktop</Button></section>
    <section id="target" hidden><h2 id="tab">Current tab</h2><bdi id="origin" /></section>
    <section id="review" hidden><h2>Send this exact query to Google?</h2><CodeBlockContent contentId="query" dir="auto" wrap />
      <p>This replaces the selected tab with a Google Search. Its results are not shared.</p><Button id="confirm" type="button">Send query to Google</Button></section>
    <Button id="share" type="button" hidden>Share this document once</Button><Button variant="outline" id="preview" type="button" hidden>Choose current tab</Button>
    <Button variant="outline" id="cancel" type="button" hidden>Cancel sharing</Button>
    <footer><span id="privacy">Nothing is shared automatically.</span><Button variant="link" id="disconnect" type="button" hidden>Disconnect</Button></footer>
  </Document>;
}

function SelectTab() {
  return <Document title="Dragons tab selection" scripts={["popup.mjs"]}>
    <h1 id="browser">Dragons tab selection</h1><FeedbackMessage descriptionId="status">Checking available tab…</FeedbackMessage><p id="target" dir="ltr" />
    <div className="surface-actions"><Button id="select" type="button" disabled>Share selection with local host</Button><Button variant="outline" id="cancel" type="button">Cancel selection</Button></div>
    <p>Share only the browser name, tab number and site origin with the Dragons native host on this Mac. No page content, path or title is sent. This does not allow actions. Even visible page text can contain private information.</p>
    <p>Closing this popup or changing the selected tab, its page, or the focused window clears the selection.</p>
  </Document>;
}

function ReviewTab() {
  return <Document title="Dragons · Salt okuma" lang="tr" scripts={["review-popup.mjs"]}>
    <h1>Sekme okuma izni</h1><p id="target" /><FeedbackMessage descriptionId="status">Doğrulanmış Desktop bağlantısı yok; okuma kapalı.</FeedbackMessage>
    <p>Uygula, bu sekmenin görünür metninden en fazla 16.384 karakteri Desktop’a gönderir. Form alanları dışarıda bırakılır; düz metin yine de kişisel bilgi içerebilir.</p>
    <div className="surface-actions"><Button id="select" type="button" disabled>Sekmeyi seç</Button>
      <Button id="apply" type="button" disabled>Uygula</Button><Button variant="outline" id="cancel" type="button" disabled>İptal</Button></div>
  </Document>;
}

function Pair({ sites = false }: { sites?: boolean }) {
  return <Document title={sites ? "Dragons Desktop" : "Dragons Desktop Pair"} scripts={sites ? ["pair-controls.js", "pair.mjs", "site-popup.mjs"] : ["pair.mjs"]}>
    {sites && <>
      <p>One-time setup: with a local Desktop workspace open, link the Chrome profile you want chat to read. This replaces any previous profile link. Chat uses the selected tab in this profile, even if you later use another profile.</p>
      <Button id="link" type="button">Link this profile for Desktop reads</Button><FeedbackMessage descriptionId="link-status" />
      <p>Let Dragons request visible text from the selected tab on this site. You control access in Desktop chat.</p>
      <Button variant="outline" id="site" type="button" disabled>Checking current site…</Button><FeedbackMessage descriptionId="site-status" />
    </>}
    {sites ? <div id="pair-diagnostic"><PairDiagnostic /></div> : <PairForm />}<FeedbackMessage descriptionId="pair-status">{sites ? "Pairing alone does not share pages." : "Connection diagnostic only. This extension cannot read pages."}</FeedbackMessage>
  </Document>;
}

function Dashboard() {
  return <Document page="dashboard" title="Dragons · Dashboard" css="/dashboard/style.css" scripts={["/dashboard/app.js"]}>
    <header><h1>Dragons / Web Dashboard</h1><Badge id="state" role="status" variant="secondary">Offline</Badge></header>
    <div className="dashboard-columns">
      <Card><CardHeader><CardTitle asChild><h2>Connection</h2></CardTitle></CardHeader><CardContent><section aria-label="Connection">
        <p>Loopback dashboard. Enter the remote transport token; it stays in this tab's memory, not in a URL or storage.</p>
        <form id="login" method="post" action="/dashboard"><Field><FieldLabel htmlFor="token">Transport token</FieldLabel><Input id="token" type="password" autoComplete="off" required minLength={32} /></Field><Button type="submit">Connect</Button></form>
        <Button variant="outline" id="disconnect" disabled>Disconnect</Button><FeedbackMessage variant="destructive" descriptionId="notice" />
      </section></CardContent></Card>
      <Card><CardHeader><CardTitle asChild><h2>Session</h2></CardTitle></CardHeader><CardContent><section aria-label="Session">
        <Field><FieldLabel htmlFor="provider">Provider</FieldLabel><NativeSelect id="provider" disabled><NativeSelectOption value="">Default</NativeSelectOption></NativeSelect></Field>
        <p>Available provider metadata (not credential status):</p><ul id="provider-list" aria-label="Providers" />
        <Field><FieldLabel htmlFor="model">Model (optional)</FieldLabel><Input id="model" maxLength={256} disabled /></Field><Button id="create" disabled>New session</Button>
        <Field><FieldLabel htmlFor="owned-sessions">Owned sessions (IDs only)</FieldLabel><NativeSelect id="owned-sessions" disabled /></Field>
        <Button variant="outline" id="sessions-refresh" disabled>List owned sessions</Button>
        <Field><FieldLabel htmlFor="resume-id">Resume owned session ID</FieldLabel><Input id="resume-id" autoComplete="off" placeholder="UUID" disabled /></Field>
        <Button variant="outline" id="resume" disabled>Resume</Button><p>Current session: <Badge variant="secondary" id="session-id">None</Badge></p>
        <Button variant="outline" id="refresh" disabled>Refresh status</Button><CodeBlockContent contentId="status" wrap>Not connected</CodeBlockContent><h2>MCP servers</h2>
        <Button variant="outline" id="mcp-refresh" disabled>Refresh MCP status</Button><FeedbackMessage descriptionId="mcp-status">Not connected</FeedbackMessage><ul id="mcp-list" aria-label="MCP servers" />
      </section></CardContent></Card>
      <Card><CardHeader><CardTitle asChild><h2>Activity</h2></CardTitle></CardHeader><CardContent><section aria-label="Activity">
        <div id="events" className="dashboard-events" role="log" aria-live="polite" /><div id="approvals" />
        <Field><FieldLabel htmlFor="message">Message</FieldLabel><Textarea id="message" maxLength={64000} disabled /></Field>
        <div className="surface-actions"><Button id="send" disabled>Send</Button><Button id="cancel" variant="destructive" disabled>Cancel run</Button></div>
        <p>WRITE and EXECUTE require per-request approval by the runtime. No automatic retry after a lost response.</p>
      </section></CardContent></Card>
    </div>
    <template id="activity-row"><ItemDescription /></template><template id="metadata-row"><Item asChild><li /></Item></template>
    <template id="provider-option"><NativeSelectOption /></template><template id="approval-card"><Alert className="approval" variant="warning" /></template>
    <template id="approval-title"><AlertDescription /></template><template id="approval-allow"><Button type="button" /></template>
    <template id="approval-deny"><Button variant="outline" type="button" /></template>
  </Document>;
}

const pages = { secret: <Secret />, share: <ShareTab />, selection: <SelectTab />, review: <ReviewTab />, pair: <Pair />, sites: <Pair sites />, dashboard: <Dashboard /> };
export function renderDocuments() {
  return Object.fromEntries(Object.entries(pages).map(([name, page]) => [name, "<!doctype html>\n" + renderToStaticMarkup(page) + "\n"]));
}
