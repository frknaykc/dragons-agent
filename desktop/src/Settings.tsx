import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "./components/ui/collapsible.js";
import { Breadcrumb, BreadcrumbList, BreadcrumbItem, BreadcrumbPage, BreadcrumbSeparator } from "./components/ui/breadcrumb.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { Badge } from "./components/ui/badge.js";
import { FieldLabel, Field, FieldContent, FieldDescription } from "./components/ui/field.js";
import { EmptyState } from "./components/ui/empty.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { useId, useState, type ReactNode } from "react";
import { useStore } from "@nanostores/react";

import { NavLink, useNavigate } from "react-router";

import { Bell, Blocks, BookOpen, Box, Brain, ChevronRight, Code, Globe, Info, Layers, Lock, MessageSquare, Mic, Network, Palette, Plug, Search, Shield, Users, Waypoints, Wrench, type LucideIcon } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { InputGroup, InputGroupInput } from "./components/ui/input-group.js";
import { NativeSelect, NativeSelectOption } from "./components/ui/native-select.js";
import { compactLayout, hudMode, inspectorWidth, presentation, sessionConfiguration, sidebarRight, sidebarWidth } from "./presentation.js";
import { hasSettingsDraft, discardDesktopSettings, loadDesktopSettings, saveDesktopSettings, settingsDefaults, settingsError, settingsNotice, settingsSnapshot, settingsStatus } from "./preferences.js";
import { useAccountModels } from "./AccountModels.js";
import { ProviderSettings, type ProviderPage } from "./ProviderSettings.js";
import { connectionSnapshot } from "./provider-connections.js";
import { FallbackSettings } from "./FallbackSettings.js";
import { SubagentSettings } from "./SubagentSettings.js";
import { fallbackSettingsError, settingsFallback, settingsSubagent, subagentSettingsError } from "./preferences.js";
import "./settings.css";
import { APPEARANCE_PAGES, AppearanceSettings, type AppearancePage } from "./AppearanceSettings.js";
import { customizationDraft } from "./appearance.js";
import { PixelBackground } from "./PixelBackground.js";

type Category = { id: string; label: string; icon: LucideIcon; description: string; unavailable?: string };
const groups: { label: string; items: Category[] }[] = [
  { label: "Model", items: [
    { id: "main", label: "Main model", icon: Box, description: "Save profile defaults or inspect the attached session configuration." },
    { id: "fallback", label: "Fallback models", icon: Layers, description: "Ordered backup models with explicit context-sharing consent." },
    { id: "auxiliary", label: "Auxiliary models", icon: Box, description: "Auxiliary model configuration.", unavailable: "Desktop does not expose auxiliary model bindings. Configure supported bindings on the trusted host." },
    { id: "subagents", label: "Subagents", icon: Network, description: "Inherit the main model or save a separate Desktop subagent model with explicit context-sharing consent." },
    { id: "mixture", label: "Mixture of Agents", icon: Users, description: "Multi-model collaboration.", unavailable: "Desktop has no Mixture of Agents configuration service. This page cannot enable it." },
  ] },
  { label: "Chat", items: [
    { id: "chat", label: "Chat", icon: MessageSquare, description: "Conversation behavior.", unavailable: "There are no saved chat defaults in this view. Plan/Execute and tool policy remain explicit controls in the conversation composer." },
    { id: "appearance", label: "Appearance", icon: Palette, description: "Adjust the presentation of this Desktop window." },
    { id: "workspace", label: "Workspace", icon: Blocks, description: "Workspace scope and local session configuration." },
  ] },
  { label: "Tools", items: [
    { id: "tools", label: "Tools & Keys", icon: Wrench, description: "Tool access and credential boundaries." },
    { id: "integrations", label: "Integrations", icon: Plug, description: "External integrations.", unavailable: "Connector and plugin configuration is not available in Desktop. No integration is installed or enabled here." },
    { id: "mcp", label: "MCP Servers", icon: Network, description: "MCP connection configuration.", unavailable: "Desktop provides an MCP status view in Tools, not a connection editor. Configure server endpoints and credentials on the trusted host." },
    { id: "browser", label: "Browser", icon: Globe, description: "Browser configuration.", unavailable: "There is no browser settings editor here. Settings cannot grant browser or computer-use permissions." },
  ] },
  { label: "System", items: [
    { id: "memory", label: "Memory & Context", icon: BookOpen, description: "Memory and context defaults.", unavailable: "This page cannot edit context limits or memory defaults. Existing Memory and Skills views manage records scoped to the current profile and workspace." },
    { id: "voice", label: "Voice", icon: Mic, description: "Voice configuration.", unavailable: "Voice requires trusted-host configuration and native microphone consent. Use the conversation microphone control; no credentials or permissions are configured here." },
    { id: "notifications", label: "Notifications", icon: Bell, description: "Notification preferences.", unavailable: "Desktop has no saved notification preferences. In-window runtime notices are not OS notification settings." },

  ] },
  { label: "Advanced", items: [
    { id: "providers", label: "Providers", icon: Brain, description: "Subscription sign-in and adapter metadata from the connected runtime." },
    { id: "gateways", label: "Gateways", icon: Waypoints, description: "Gateway configuration.", unavailable: "Desktop has no gateway configuration editor. This window uses its existing local runtime connection." },
    { id: "safety", label: "Safety", icon: Shield, description: "Runtime authorization cannot be relaxed by presentation settings." },
    { id: "privacy", label: "Data & Privacy", icon: Lock, description: "Local presentation and trusted-host data boundaries." },
    { id: "developer", label: "Developer", icon: Code, description: "Developer configuration.", unavailable: "There is no developer-mode toggle or unrestricted execution setting here. Desktop remains sandboxed with allowlisted IPC." },
    { id: "about", label: "About", icon: Info, description: "The local Dragons Desktop frontend." },
  ] },
];
const mainCategory = groups[0]!.items[0]!;
const PROVIDER_PAGES: { id: ProviderPage; label: string; icon: LucideIcon }[] = [
  { id: "accounts", label: "Accounts", icon: Users }, { id: "api-keys", label: "API Keys", icon: Lock },
  { id: "custom", label: "Custom Endpoint", icon: Globe }, { id: "local", label: "Local", icon: Box },
];

function SettingRow({ label, description, children }: { label: string; description: string; children: (id: string, descriptionId: string) => ReactNode }) {
  const id = useId();
  return <Field orientation="responsive" className="settings-row">
    <FieldContent className="settings-row-copy"><FieldLabel htmlFor={id}>{label}</FieldLabel><FieldDescription id={`${id}-description`}>{description}</FieldDescription></FieldContent>
    <div className="settings-row-control">{children(id, `${id}-description`)}</div>
  </Field>;
}

function UnavailableSetting({ label, description, value = "Not configurable here" }: { label: string; description: string; value?: string }) {
  return <SettingRow label={label} description={description}>{(id, descriptionId) => <NativeSelect id={id} aria-describedby={descriptionId} disabled value={value}><NativeSelectOption>{value}</NativeSelectOption></NativeSelect>}</SettingRow>;
}


function ProfileDefaults({ disabled }: { disabled: boolean }) {
  const snapshot = useStore(settingsSnapshot);
  const defaults = useStore(settingsDefaults);
  const connections = useStore(connectionSnapshot);
  const account = useAccountModels(defaults?.provider);
  if (!snapshot || !defaults) return null;
  const provider = snapshot.providers.find((item) => item.id === defaults.provider);
  const available = snapshot.providers.filter((item) => connections?.providers.some((entry) => entry.id === item.id && entry.connected));
  const isConnected = available.some((item) => item.id === defaults.provider);
  const models = isConnected ? account.catalogue?.models ?? provider?.models ?? [] : [];
  const model = models.find((item) => item.id === defaults.model);
  const unverifiedReasoning = defaults.reasoning !== "default" && !model?.reasoningLevels.includes(defaults.reasoning);
  return <>
    <SettingRow label="Default provider" description="Used automatically for every new session. Existing sessions and explicit draft selections are preserved.">{(id, descriptionId) => <NativeSelect id={id} aria-describedby={descriptionId} disabled={disabled || !available.length} value={defaults.provider} onChange={(event) => {
      const next = available.find((item) => item.id === event.target.value);
      if (next?.models[0]) settingsDefaults.set({ provider: next.id, model: next.models[0].id, reasoning: "default" });
    }}>{!isConnected && <NativeSelectOption value={defaults.provider} disabled>{provider?.label ?? defaults.provider} (not connected)</NativeSelectOption>}{available.map((item) => <NativeSelectOption key={item.id} value={item.id} disabled={!item.models.length}>{item.label}</NativeSelectOption>)}</NativeSelect>}</SettingRow>
    {!isConnected && <FeedbackMessage variant="warning" role="note">Connect this provider under Providers to load its models. The saved default is retained, not silently replaced.</FeedbackMessage>}
    <SettingRow label="Account models" description="Refresh from the connected account when supported. Other adapters return their curated catalogue; neither list guarantees quota or request success.">{(id, descriptionId) => <Button variant="outline" id={id} type="button" aria-describedby={descriptionId} disabled={disabled || account.loading || !isConnected} onClick={() => void account.refresh()}>{account.loading ? "Loading models…" : "Refresh account models"}</Button>}</SettingRow>
    {account.error && <FeedbackMessage variant="destructive">{account.error}</FeedbackMessage>}
    {account.catalogue && <FeedbackMessage>{account.catalogue.source === "stale" ? "Stale account models. Refresh before saving a new model or reasoning level." : account.catalogue.source === "catalogue" ? "Curated adapter catalogue; account access not verified." : "Models reported by the signed-in account."} {models.length} models.</FeedbackMessage>}
    <SettingRow label="Default model" description="Select a refreshed account model or an adapter catalogue entry. Refreshing never changes the current selection.">{(id, descriptionId) => <NativeSelect id={id} aria-describedby={descriptionId} disabled={disabled || account.loading || !isConnected} value={defaults.model} onChange={(event) => settingsDefaults.set({ ...defaults, model: event.target.value, reasoning: "default" })}>{!model && <NativeSelectOption value={defaults.model} disabled>{defaults.model} (not in current list)</NativeSelectOption>}{models.map((item) => <NativeSelectOption key={item.id} value={item.id}>{item.id}</NativeSelectOption>)}</NativeSelect>}</SettingRow>
    <SettingRow label="Default reasoning" description="Only levels supported by this model are offered. Default removes its explicit profile override. Saved unverified levels can be preserved or cleared, not newly selected.">{(id, descriptionId) => <NativeSelect id={id} aria-describedby={descriptionId} disabled={disabled || (!model?.reasoningLevels.length && !unverifiedReasoning)} value={defaults.reasoning} onChange={(event) => settingsDefaults.set({ ...defaults, reasoning: event.target.value })}><NativeSelectOption value="default">Adapter default</NativeSelectOption>{unverifiedReasoning && <NativeSelectOption value={defaults.reasoning} disabled>Saved: {defaults.reasoning} (unverified)</NativeSelectOption>}{model?.reasoningLevels.filter((level) => level !== "default").map((level) => <NativeSelectOption key={level} value={level}>{level}</NativeSelectOption>)}</NativeSelect>}</SettingRow>
  </>;
}

function SavedSettingsActions({ appearance = false, fallback = false, subagent = false }: { appearance?: boolean; fallback?: boolean; subagent?: boolean }) {
  const snapshot = useStore(settingsSnapshot);
  useStore(settingsDefaults);
  const status = useStore(settingsStatus);
  const error = useStore(settingsError);
  const notice = useStore(settingsNotice);
  const fallbackDraft = useStore(settingsFallback);
  const subagentDraft = useStore(settingsSubagent);
  const activity = useStore(presentation.activity);
  // Subscribe to presentation changes made outside Settings, including the resize handles.
  useStore(compactLayout); useStore(sidebarRight); useStore(hudMode); useStore(sidebarWidth); useStore(inspectorWidth);
  useStore(customizationDraft);
  const dirty = hasSettingsDraft();
  const pending = status === "loading" || status === "saving";
  const disabled = pending || activity.stopped || activity.busy;
  return <>
    {error && <FeedbackMessage variant="destructive">{error}</FeedbackMessage>}
    {notice && <FeedbackMessage className="settings-notice">{notice}</FeedbackMessage>}
    <footer className="settings-actions">
      <div>{pending ? <LoadingStatus>{status === "saving" ? "Saving…" : "Loading saved settings…"}</LoadingStatus> : <Badge variant={dirty ? "warning" : "secondary"}>{dirty ? "Unsaved changes" : snapshot ? "Saved profile settings" : "Profile defaults not loaded"}</Badge>}</div>
      <Button variant="outline" type="button" disabled={disabled} onClick={() => void loadDesktopSettings()}>Reload saved settings</Button>
      <Button variant="outline" type="button" disabled={disabled || !dirty || status !== "ready"} onClick={discardDesktopSettings}>Discard unsaved changes</Button>
      <Button size="lg" className="settings-primary" type="button" disabled={disabled || !dirty || status !== "ready" || !!fallbackSettingsError(fallbackDraft) || !!subagentSettingsError(subagentDraft)} onClick={() => void saveDesktopSettings()}>{subagent ? "Save subagent settings" : fallback ? "Save fallback settings" : appearance ? "Save appearance" : "Save profile defaults"}</Button>
    </footer>
  </>;
}

/** Credential-free presentation; profile persistence remains behind the host settings service. */
export function Settings() {
  const [selected, setSelected] = useState("main");
  const [collapsedCategory, setCollapsedCategory] = useState<string | null>(null);
  const [appearancePage, setAppearancePage] = useState<AppearancePage>("general");
  const [providerPage, setProviderPage] = useState<ProviderPage>("accounts");
  const [search, setSearch] = useState("");
  const navigate = useNavigate();
  const activity = useStore(presentation.activity);
  const profiles = useStore(presentation.profiles);
  const currentSession = useStore(presentation.currentSession);
  const model = useStore(presentation.sessionModel);
  const sessions = useStore(presentation.sessions);

  const saved = useStore(settingsSnapshot);
  const savedStatus = useStore(settingsStatus);
  const category = groups.flatMap((group) => group.items).find((item) => item.id === selected) ?? mainCategory;
  const group = groups.find((entry) => entry.items.includes(category))!;
  const query = search.trim().toLocaleLowerCase();
  const appearanceMatches = APPEARANCE_PAGES.filter((page) => `${page.label} ${page.keywords}`.toLowerCase().includes(query));
  const providerMatches = PROVIDER_PAGES.filter((page) => page.label.toLowerCase().includes(query));
  const filtered = groups.map((entry) => ({ ...entry, items: entry.items.filter((item) => `${entry.label} ${item.label} ${item.description}`.toLocaleLowerCase().includes(query) || (item.id === "appearance" && appearanceMatches.length > 0) || (item.id === "providers" && providerMatches.length > 0)) })).filter((entry) => entry.items.length > 0);
  const blocked = activity.busy || activity.stopped;
  const provider = !activity.stopped && currentSession ? sessions.find((session) => session.id === currentSession)?.provider : undefined;
  const openConfiguration = (focus: "model" | "reasoning") => {
    // Recheck the live guard; opening this existing dialog neither submits nor changes a session.
    const state = presentation.activity.get();
    if (state.busy || state.stopped) return;
    hudMode.set(false);
    presentation.showPane(null);
    navigate("/");
    sessionConfiguration.set(focus);
  };
  const scope = !activity.stopped ? saved?.profile ?? profiles?.current ?? "Profile not reported" : "Disconnected";
  return <section className="settings-page pixel-surface" aria-label="Desktop settings">
    <PixelBackground />
    <aside className="settings-sidebar" aria-label="Settings categories">
      <InputGroup className="settings-search"><Search size="var(--icon-md)" aria-hidden="true" /><InputGroupInput type="search" aria-label="Search settings" placeholder="Search settings…" value={search} onChange={(event) => setSearch(event.target.value)} /></InputGroup>
      <nav aria-label="Settings navigation">
        {filtered.map((entry) => <div className="settings-category-group" key={entry.label}>
          <h2>{entry.label}</h2>
          {entry.items.map(({ id, label, icon: Icon }) => {
            const nested = id === "appearance" || id === "providers";
            if (!nested) return <Button key={id} variant="ghost" type="button" aria-current={selected === id ? "page" : undefined} onClick={() => setSelected(id)}>
              <Icon size="var(--icon-md)" aria-hidden="true" /><span>{label}</span>
            </Button>;
            const expanded = !!query || (selected === id && collapsedCategory !== id);
            const navigate = (page: string) => {
              setSelected(id); setCollapsedCategory(null);
              if (id === "appearance") setAppearancePage(page as AppearancePage);
              else setProviderPage(page as ProviderPage);
            };
            const pages = id === "appearance" ? (query && appearanceMatches.length ? appearanceMatches : APPEARANCE_PAGES)
              : (query && providerMatches.length ? providerMatches : PROVIDER_PAGES);
            return <Collapsible key={id} open={expanded} onOpenChange={open => { setSelected(id); setCollapsedCategory(open || query ? null : id); }}>
              <CollapsibleTrigger asChild><Button variant="ghost" type="button" aria-current={selected === id ? "page" : undefined}>
                <Icon size="var(--icon-md)" aria-hidden="true" /><span>{label}</span><ChevronRight className={expanded ? "appearance-chevron open" : "appearance-chevron"} size="var(--icon-sm)" />
              </Button></CollapsibleTrigger>
              <CollapsibleContent className="appearance-subnav" aria-label={`${label} sections`}>
                {pages.map(page => <Button variant="ghost" type="button" key={page.id}
                  aria-current={selected === id && (id === "appearance" ? appearancePage : providerPage) === page.id ? "page" : undefined}
                  onClick={() => navigate(page.id)}><page.icon size="var(--icon-md)" aria-hidden="true" /><span>{page.label}</span></Button>)}
              </CollapsibleContent>
            </Collapsible>;
          })}
        </div>)}
        {!filtered.length && <EmptyState size="compact" description="No matching settings." announce><Button variant="outline" type="button" onClick={() => setSearch("")}>Clear search</Button></EmptyState>}
      </nav>
    </aside>
    <div className="settings-content">
      <Breadcrumb aria-label="Settings breadcrumb"><BreadcrumbList><BreadcrumbItem>Settings</BreadcrumbItem><BreadcrumbSeparator /><BreadcrumbItem>{selected === "appearance" ? "Appearance" : selected === "providers" ? "Providers" : group.label}</BreadcrumbItem><BreadcrumbSeparator /><BreadcrumbItem><BreadcrumbPage>{selected === "appearance" ? APPEARANCE_PAGES.find((page) => page.id === appearancePage)!.label : selected === "providers" ? PROVIDER_PAGES.find((page) => page.id === providerPage)!.label : category.label}</BreadcrumbPage></BreadcrumbItem></BreadcrumbList></Breadcrumb>
      {selected === "appearance" ? <h1 className="sr-only">Appearance</h1> : <header className="settings-heading"><h1>{selected === "providers" ? PROVIDER_PAGES.find((page) => page.id === providerPage)!.label : category.label}</h1><p>{category.description}</p></header>}
      <section className="settings-scope" aria-label="Settings scope">
        <span className="settings-scope-label">{selected === "appearance" ? "Applies to" : "Current scope"}</span>
        <div><Badge variant="secondary" className="settings-scope-chip">{scope}</Badge></div>
        <p className="settings-scope-note">{selected === "appearance" ? "Preview changes immediately; save to restore them when this profile reopens." : selected === "main" ? "Save defaults explicitly. Every new session uses them without restarting Desktop. This does not switch profiles." : "Credentials and session configuration stay on the trusted host."}</p>
        <p>{selected === "main" ? "Existing sessions retain their provider/model; attached-session controls remain explicit." : "Settings cannot grant tool permissions or change workspace roots."}</p>
      </section>
      {activity.stopped && <FeedbackMessage variant="destructive">Disconnected. Restart Dragons Desktop to reconnect.</FeedbackMessage>}
      {activity.busy && selected === "main" && <FeedbackMessage variant="warning" className="settings-notice">A run is active. Session configuration is available when it finishes.</FeedbackMessage>}
      <div className="settings-fields">
        {selected === "fallback" && <><FallbackSettings /><SavedSettingsActions fallback /></>}
        {selected === "subagents" && <><SubagentSettings /><SavedSettingsActions subagent /></>}
        {selected === "main" && <>
          <ProfileDefaults disabled={blocked || savedStatus !== "ready"} />
          <SavedSettingsActions />
          <UnavailableSetting label="Provider" description="Attached-session provider, when reported. Change it in session configuration." value={provider ?? "Not reported"} />
          <UnavailableSetting label="Model" description="The attached model, not a saved default for future conversations." value={!activity.stopped && currentSession && model ? model : "No attached model reported"} />
          <UnavailableSetting label="Context length" description="The detected context limit is not exposed by Desktop Settings." value="Not reported" />
          <SettingRow label="Reasoning effort" description="Provider-supported options live in the existing attached-session controls.">{(id, descriptionId) => <Button variant="outline" id={id} type="button" aria-label="Configure reasoning" aria-describedby={descriptionId} disabled={blocked} onClick={() => openConfiguration("reasoning")}>Configure reasoning <ChevronRight size="var(--icon-sm)" aria-hidden="true" /></Button>}</SettingRow>
          <UnavailableSetting label="Response style" description="Desktop does not expose a response-style default." />
          <UnavailableSetting label="Temperature" description="Sampling temperature is not editable in this Desktop view." />
          <UnavailableSetting label="Top p" description="Nucleus sampling is not editable in this Desktop view." />
          <UnavailableSetting label="Stream responses" description="Streaming follows runtime/provider behavior; there is no Desktop toggle." value="Runtime managed" />
          <UnavailableSetting label="Use structured output" description="Protocol and tool schemas are managed by the provider adapter, not this page." value="Adapter managed" />
          <UnavailableSetting label="Main model context window (override)" description="Desktop has no context-window override control. No token limit is inferred or saved." />
          <footer className="settings-actions"><p>Session controls are separate from saved defaults.</p><Button size="lg" className="settings-primary" type="button" disabled={blocked} onClick={() => openConfiguration("model")}>Open session configuration <ChevronRight size="var(--icon-sm)" aria-hidden="true" /></Button></footer>
        </>}
        {selected === "appearance" && <>
          <AppearanceSettings page={appearancePage} />
          <p className="settings-footnote">Appearance and panel widths are saved together with the staged model defaults to the current profile. Unsaved changes remain window-local.</p>
          <SavedSettingsActions appearance />
        </>}
        {selected === "providers" && <ProviderSettings key={providerPage} page={providerPage} />}
        {selected === "workspace" && <>
          <UnavailableSetting label="Workspace folder" description="This window uses its launch workspace. Settings cannot switch workspace roots." value="Launch workspace" />
          <UnavailableSetting label="Profile switching" description="Use the existing profile controls. Selecting another local profile reopens this workspace automatically." value="Managed by the host" />
          <SettingRow label="Session configuration" description="Open the existing model and reasoning controls without creating a session or discarding your draft.">{(id, descriptionId) => <Button variant="outline" id={id} type="button" aria-describedby={descriptionId} disabled={blocked} onClick={() => openConfiguration("model")}>Open session configuration</Button>}</SettingRow>
        </>}
        {selected === "tools" && <>
          <UnavailableSetting label="Provider keys" description="Credentials are entered and stored by the trusted host, never by this page." value="Trusted host only" />
          <UnavailableSetting label="Tool permissions" description="Use explicit runtime approvals. Settings cannot grant WRITE or EXECUTE authority." value="Runtime controlled" />
        </>}
        {selected === "safety" && <>
          <UnavailableSetting label="Operation approvals" description="WRITE and EXECUTE fail closed without runtime authorization. This page cannot bypass approvals." value="Runtime controlled" />
          <UnavailableSetting label="Workspace containment" description="File and tool access remain bounded by the trusted runtime." value="Runtime controlled" />
        </>}
        {selected === "privacy" && <>
          <UnavailableSetting label="Session storage" description="The host owns saved sessions. This page does not export, clear or upload them." value="Trusted host only" />
          <UnavailableSetting label="Credentials" description="Providers invokes trusted host sign-in and isolated secret prompts. No API keys are entered or cached in this page." value="Trusted host only" />
          <p className="settings-footnote">Local UI assets do not mean model requests stay offline. Requests use the provider selected for the session.</p>
        </>}
        {selected === "about" && <>
          <SettingRow label="Local runtime connection" description="Electron sandbox · Dragons runtime · allowlisted IPC">{(id) => <Badge asChild variant={activity.stopped ? "destructive" : "success"}><output id={id}>{activity.stopped ? "Disconnected" : "Local host"}</output></Badge>}</SettingRow>
          <SettingRow label="Frontend" description="Local assets only. No hosted dashboard or separate Python runtime.">{(id) => <output id={id}>React 19 · TypeScript<br />Vite 8 · Tailwind CSS 4</output>}</SettingRow>
        </>}
        {category.unavailable && <><UnavailableSetting label={category.label} description={category.unavailable} value="Unavailable in Settings" /><p className="settings-footnote">No changes can be applied from this section.</p></>}
      </div>
      <Button asChild variant="link" size="sm"><NavLink className="settings-return" to="/">Return to workspace</NavLink></Button>
    </div>
  </section>;
}
