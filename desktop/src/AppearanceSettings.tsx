import { Field, FieldContent, FieldDescription } from "./components/ui/field.js";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem } from "./components/ui/dropdown-menu.js";
import { Card, CardTitle, CardDescription } from "./components/ui/card.js";
import { Slider as SharedSlider } from "./components/ui/slider.js";
import { ToggleGroup, ToggleGroupItem } from "./components/ui/toggle-group.js";
import { Badge } from "./components/ui/badge.js";
import { EmptyState } from "./components/ui/empty.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { useStore } from "@nanostores/react";
import { Switch } from "@/components/ui/switch";
import { Monitor, Moon, Palette, PawPrint, Settings2, Sun, Type, MessageSquare, X } from "lucide-react";
import { Button } from "./components/ui/button.js";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "./components/ui/dialog.js";
import { Input } from "./components/ui/input.js";
import { customization, customizationDraft, DEFAULT_CUSTOMIZATION, SCALE_STEPS, setCustomization, THEMES, type DesktopCustomization } from "./appearance.js";
import { compactLayout, hudMode, inspectorWidth, presentation, sidebarRight, sidebarWidth } from "./presentation.js";
import { navigatePane } from "./ConversationChrome.js";
import { isRightSidebarPane } from "./RightSidebar.js";
import { PETS, PetArt, TIPS } from "./AppearanceEffects.js";

export const APPEARANCE_PAGES = [
  { id: "general", label: "General", icon: Settings2, keywords: "language intro splash pricing launch tips tours pixel background animation motion reduce static" },
  { id: "theme", label: "Theme", icon: Palette, keywords: "light dark system palette colors" },
  { id: "typography", label: "Typography", icon: Type, keywords: "font scale text size terminal" },
  { id: "layout", label: "Window & layout", icon: Monitor, keywords: "sidebar density compact HUD width file browser" },
  { id: "chat-display", label: "Chat display", icon: MessageSquare, keywords: "bubble transparency direction reactions tools diffs embeds" },
  { id: "pet", label: "Pet", icon: PawPrint, keywords: "mascot companion dragon cat fox size roam" },
] as const;
export type AppearancePage = typeof APPEARANCE_PAGES[number]["id"];

function Row({ label, description, children, wide = false }: { label: string; description: string; children: ReactNode; wide?: boolean }) {
  const id = useId();
  return <Field orientation="responsive" role="region" className={`appearance-row${wide ? " wide" : ""}`} aria-labelledby={id}>
    <FieldContent className="appearance-row-copy"><h2 id={id}>{label}</h2><FieldDescription>{description}</FieldDescription></FieldContent>
    <div className="appearance-control">{children}</div>
  </Field>;
}
function Toggle({ label, description, checked, change }: { label: string; description: string; checked: boolean; change: (value: boolean) => void }) {
  return <Row label={label} description={description}><Switch className="settings-switch" aria-label={label} checked={checked} onCheckedChange={change} /></Row>;
}
function Choice<T extends string | number>({ label, value, options, change }: { label: string; value: T; options: readonly { value: T; label: string; icon?: ReactNode }[]; change: (value: T) => void }) {
  return <ToggleGroup type="single" aria-label={label} value={String(value)} onValueChange={next => {
    const option = options.find(item => String(item.value) === next);
    if (option) change(option.value);
  }}>{options.map(option => <ToggleGroupItem key={option.value} value={String(option.value)}>{option.icon}{option.label}</ToggleGroupItem>)}</ToggleGroup>;
}
function Slider({ label, value, min = 0, max = 100, change }: { label: string; value: number; min?: number; max?: number; change: (value: number) => void }) {
  const id = useId();
  return <div className="appearance-slider"><SharedSlider min={min} max={max} value={[value]} thumbProps={{ id, "aria-label": label, "aria-valuetext": `${value}%` }} onValueChange={([next]) => { if (next !== undefined) change(next); }} /><output htmlFor={id}>{value}%</output></div>;
}
function Unavailable({ label, description, value = "Not supported yet" }: { label: string; description: string; value?: string }) {
  return <Row label={label} description={description}><Badge variant="secondary" className="appearance-unavailable">{value}</Badge></Row>;
}
function Tour() {
  const [step, setStep] = useState(0);
  return <Dialog onOpenChange={(open) => { if (open) setStep(0); }}><DialogTrigger type="button">Open Desktop guide</DialogTrigger>
    <DialogContent className="appearance-guide">
      <div className="dialog-heading"><DialogTitle>Get to know Dragons</DialogTitle><DialogClose variant="ghost" size="icon" aria-label="Close guide"><X size="var(--icon-md)" /></DialogClose></div>
      <DialogDescription>Quick orientation. This guide does not send requests or change permissions.</DialogDescription>
      <p>{TIPS[step]}</p><footer><span>Step {step + 1} of {TIPS.length}</span><Button variant="outline" type="button" disabled={step === 0} onClick={() => setStep(step - 1)}>Back</Button>{step < TIPS.length - 1 ? <Button variant="outline" type="button" onClick={() => setStep(step + 1)}>Next</Button> : <DialogClose>Done</DialogClose>}</footer>
    </DialogContent>
  </Dialog>;
}
function FontField({ field, label, description, preview }: { field: "chatFont" | "terminalFont"; label: string; description: string; preview: string }) {
  const value = useStore(customization);
  const [error, setError] = useState("");
  const fonts = field === "chatFont"
    ? ["Arial", "Georgia", "Verdana", "Helvetica Neue", "OpenDyslexic", "system-ui"]
    : ["Menlo", "Monaco", "Courier New", "JetBrains Mono", "MesloLGS NF", "monospace"];
  const choose = (font: string) => {
    try { setCustomization(field, font); setError(""); }
    catch { setError("Use a font family or comma-separated font stack, without CSS rules."); }
  };
  return <Row label={label} description={description} wide><div className="appearance-font">
    <div><Input aria-label={label} maxLength={128} value={value[field]} placeholder={field === "chatFont" ? "Use theme font" : "Use system monospace"} onChange={event => choose(event.target.value)} />
      <DropdownMenu><DropdownMenuTrigger asChild><Button type="button" variant="outline" aria-label={`Suggested fonts for ${label}`}>Suggested fonts</Button></DropdownMenuTrigger>
        <DropdownMenuContent><DropdownMenuGroup>{fonts.map(font => <DropdownMenuItem key={font} onSelect={() => choose(font)}>{font}</DropdownMenuItem>)}</DropdownMenuGroup></DropdownMenuContent>
      </DropdownMenu>
      <Button variant="outline" type="button" onClick={() => choose("")}>Use {field === "chatFont" ? "theme font" : "default"}</Button></div>
    <p className="appearance-font-preview" style={{ fontFamily: value[field] || (field === "terminalFont" ? "monospace" : "inherit") }}><span>Preview</span> {preview}</p>
    {error && <FeedbackMessage variant="destructive">{error}</FeedbackMessage>}
  </div></Row>;
}
export function AppearanceSettings({ page }: { page: AppearancePage }) {
  const value = useStore(customization);
  const compact = useStore(compactLayout); const right = useStore(sidebarRight); const hud = useStore(hudMode);
  const leftWidth = useStore(sidebarWidth); const rightWidth = useStore(inspectorWidth);
  const pane = useStore(presentation.pane); const activity = useStore(presentation.activity);
  const [themeSearch, setThemeSearch] = useState(""); const [petSearch, setPetSearch] = useState("");
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true);
  // The live app follows OS changes; theme thumbnails update when this selector is used.
  const previewMode = value.mode === "system" ? systemDark ? "dark" : "light" : value.mode;
  const toggle = (field: { [K in keyof DesktopCustomization]: DesktopCustomization[K] extends boolean ? K : never }[keyof DesktopCustomization], label: string, description: string) => <Toggle label={label} description={description} checked={value[field]} change={(next) => setCustomization(field, next)} />;
  const themes = THEMES.filter((theme) => `${theme.name} ${theme.description}`.toLowerCase().includes(themeSearch.trim().toLowerCase()));
  const pets = PETS.filter((pet) => `${pet.name} ${pet.id}`.toLowerCase().includes(petSearch.trim().toLowerCase()));
  return <div className="appearance-settings" data-page={page}>
    {page === "general" && <>
      <Row label="Pixel background motion" description="Follow system (default) keeps the background still when your OS reduces motion. Animated enables idle movement and pointer effects. Reduce motion keeps slow movement without pointer effects. Static keeps the texture still." wide>
        <Choice label="Pixel background motion" value={value.pixelMotion} options={[{ value: "system", label: "Follow system" }, { value: "animated", label: "Animated" }, { value: "reduced", label: "Reduce motion" }, { value: "static", label: "Static" }]} change={(next) => setCustomization("pixelMotion", next)} />
      </Row>
      <Unavailable label="Language" description="The Desktop interface currently ships in English. Additional translations are not bundled." value="English" />
      {toggle("introSplash", "Show conversation wordmark", "Display the Dragons Agent icon and name in empty conversations.")}
      <Unavailable label="Model Pricing" description="The model catalogue does not report verified prices. No estimated or invented prices are displayed." />
      <Unavailable label="Reopen Last Chat on Launch" description="Desktop starts without attaching a saved session. Resume a conversation explicitly from the sidebar." />
      {toggle("inAppTips", "In-App Tips", "Show a short Desktop tip on the welcome screen. Dismissed tips stay hidden for this window; this preference is saved with your profile.")}
      <Row label="Guided Tours" description="Read a short, step-by-step Desktop guide. Automatic spotlight tours are not available."><Tour /></Row>
    </>}
    {page === "theme" && <>
      <Row label="Theme" description="Bundled Desktop palettes. Light, dark and system modes apply immediately."><Choice label="Theme mode" value={value.mode} options={[{ value: "light", label: "Light", icon: <Sun size="var(--icon-sm)" /> }, { value: "dark", label: "Dark", icon: <Moon size="var(--icon-sm)" /> }, { value: "system", label: "System", icon: <Monitor size="var(--icon-sm)" /> }]} change={(next) => { setSystemDark(window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true); setCustomization("mode", next); }} /></Row>
      <Input className="appearance-search" type="search" aria-label="Search themes" placeholder="Search bundled themes…" value={themeSearch} onChange={(event) => setThemeSearch(event.target.value)} />
      <ToggleGroup type="single" className="appearance-theme-grid" aria-label="Theme palette" value={value.theme} onValueChange={id => { const theme = themes.find(item => item.id === id); if (theme) setCustomization("theme", theme.id); }}>{themes.map((theme) => {
        const colors = theme[previewMode];
        return <Card size="sm" key={theme.id}><ToggleGroupItem value={theme.id} className="appearance-theme-card" aria-label={`${theme.name} theme`}>
          <span className="appearance-theme-preview" style={{ "--preview-bg": colors.background, "--preview-side": colors.surface, "--preview-text": colors.foreground, "--preview-muted": colors["muted-foreground"], "--preview-accent": colors.signal } as CSSProperties}><i /><b /><em /><small /></span>
          <CardTitle asChild><strong>{theme.name}</strong></CardTitle><CardDescription asChild><span>{theme.description}</span></CardDescription>
        </ToggleGroupItem></Card>;
      })}</ToggleGroup>{!themes.length && <EmptyState size="compact" description="No matching themes." announce />}
      <p className="settings-footnote">{THEMES.length} bundled palettes. No Marketplace requests or extension downloads.</p>
    </>}
    {page === "typography" && <>
      <Row label="UI Scale" description="Scale text and controls throughout this window. Cmd/Ctrl with +, − and 0 also works."><Choice label="UI Scale" value={value.uiScale} options={SCALE_STEPS.map((scale) => ({ value: scale, label: `${scale}%` }))} change={(next) => setCustomization("uiScale", next)} /></Row>
      <Row label="Chat Text Size" description="Scale conversation prose and the composer relative to UI Scale. Sidebars and controls keep their size."><Choice label="Chat Text Size" value={value.chatScale} options={SCALE_STEPS.map((scale) => ({ value: scale, label: `${scale}%` }))} change={(next) => setCustomization("chatScale", next)} /></Row>
      <FontField field="chatFont" label="Chat Font" description="Choose a locally installed font for conversation text and the composer. Suggestions are not an installed-font inventory; unavailable fonts fall back to the system font." preview="The quick brown fox jumps over the lazy dog. 0123456789" />
      <FontField field="terminalFont" label="Terminal Font" description="Font for read-only terminal output and code. No fonts are downloaded. An unavailable font falls back to system monospace." preview="~/project git:main ❯ const ready = true;" />
    </>}
    {page === "layout" && <>
      <Row label="Interface mode" description="Simple hides secondary composer shortcuts and extra status metadata. Permissions, approvals, cancel and tools remain unchanged."><Choice label="Interface mode" value={value.interfaceMode} options={[{ value: "simple", label: "Simple" }, { value: "advanced", label: "Advanced" }]} change={(next) => setCustomization("interfaceMode", next)} /></Row>
      <Row label="Session List Density" description="Choose how much context appears beneath session titles in the sidebar."><Choice label="Session List Density" value={value.sessionDensity} options={[{ value: "compact", label: "Compact" }, { value: "comfortable", label: "Comfortable" }, { value: "detailed", label: "Detailed" }]} change={(next) => setCustomization("sessionDensity", next)} /></Row>
      <Unavailable label="Tab Strip" description="Desktop currently has a single conversation per window; multi-pane chat tabs are not implemented." />
      <Row label="App Actions" description="Place command and inspector buttons on the left or right of the titlebar. Native window controls stay in their system position."><Choice label="App Actions" value={value.appActions} options={[{ value: "right", label: "Right" }, { value: "left", label: "Left" }]} change={(next) => setCustomization("appActions", next)} /></Row>
      <Unavailable label="Minimize to tray" description="This build does not create a system tray item. Closing and quitting retain the existing host lifecycle." />
      <Unavailable label="Window Translucency" description="Native desktop blur, tint and glass effects are not exposed by this host. Themes stay opaque and readable." />
      {toggle("chatBackdrop", "Chat Backdrop", "Show a faint, locally rendered dragon mark behind the conversation.")}
      <Row label="File Browser" description="Show or hide the existing file inspector. This changes the current window only; it does not change the workspace root."><Switch className="settings-switch" aria-label="File Browser" checked={isRightSidebarPane(pane)} disabled={activity.stopped} onCheckedChange={(next) => next ? navigatePane("files") : presentation.showPane(null)} /></Row>
      <Unavailable label="Floating Composer" description="The composer stays docked so operation approvals and cancellation remain visible. Undocking is not supported." />
      <Toggle label="Compact workspace spacing" description="Reduce workspace spacing without changing session data." checked={compact} change={compactLayout.set} />
      <Toggle label="Sidebar on the right" description="Move the workspace sidebar. The navigation rail stays on the left." checked={right} change={sidebarRight.set} />
      <Toggle label="HUD mode" description="Reduce workspace chrome. This is not an OS overlay or always-on-top mode." checked={hud} change={hudMode.set} />
      <Row label="Sidebar width" description="180–360 px. Shared with the workspace resize handle."><Input aria-label="Sidebar width" type="number" min={180} max={360} value={leftWidth} onChange={(event) => { if (Number.isFinite(event.target.valueAsNumber)) sidebarWidth.set(Math.max(180, Math.min(360, Math.round(event.target.valueAsNumber)))); }} /></Row>
      <Row label="Inspector width" description="280–520 px. Narrow windows may constrain the visible width."><Input aria-label="Inspector width" type="number" min={280} max={520} value={rightWidth} onChange={(event) => { if (Number.isFinite(event.target.valueAsNumber)) inspectorWidth.set(Math.max(280, Math.min(520, Math.round(event.target.valueAsNumber)))); }} /></Row>
    </>}
    {page === "chat-display" && <>
      <Row label="Message Bubble" description="Transparency of your message background. Solid at 0%; only the border remains at 100%. Text stays opaque."><Slider label="Message Bubble" value={value.messageTransparency} change={(next) => setCustomization("messageTransparency", next)} /></Row>
      <Row label="Text direction" description="Direction for conversation prose and the composer. Auto follows the text; code and terminal output always stay left-to-right."><Choice label="Text direction" value={value.textDirection} options={[{ value: "auto", label: "Auto" }, { value: "rtl", label: "Right-to-left" }, { value: "ltr", label: "Left-to-right" }]} change={(next) => setCustomization("textDirection", next)} /></Row>
      {toggle("hideTimeline", "Hide thread timeline bars", "Hide the conversation outline navigation. Messages and tool results remain in chronological order.")}
      {toggle("messageReactions", "Message Reactions", "Enable local emoji reactions. Reactions stay in this rendered conversation; they are not saved or sent to the model.")}
      {toggle("vibeHearts", "Vibe Hearts", "Show a brief heart animation after a new message containing thanks, teşekkür, ily, good bot or a heart. Respects reduced motion.")}
      <Row label="Tool Call Display" description="Product starts with compact summaries. Technical opens bounded output by default. Details remain explicitly expandable in either mode."><Choice label="Tool Call Display" value={value.toolDisplay} options={[{ value: "product", label: "Product" }, { value: "technical", label: "Technical" }]} change={(next) => setCustomization("toolDisplay", next)} /></Row>
      {toggle("hideCodeDiffs", "Hide code diffs", "Hide write-tool output in conversation cards. Use View changes for the separate workspace diff review; warnings are never hidden.")}
      <Unavailable label="Collapse thinking by default" description="Desktop does not expose a separate streamed reasoning section. This control cannot change provider reasoning behavior." />
      <Unavailable label="Inline Embeds" description="Messages render as inert text and fenced code. Remote previews are disabled by the sandbox; this page cannot relax that boundary." value="Off · sandbox policy" />
    </>}
    {page === "pet" && <>
      <p className="appearance-introduction">A small companion that reacts while Dragons works, celebrates completed runs and pauses when disconnected. Original bundled artwork; no installation needed.</p>
      {toggle("petEnabled", "Choose a pet", "Show your selected companion over the app. Click it for a greeting.")}
      <Input className="appearance-search" type="search" aria-label="Search pets" placeholder="Search pets…" value={petSearch} onChange={(event) => setPetSearch(event.target.value)} />
      <ToggleGroup type="single" className="appearance-pet-grid" aria-label="Companion" value={value.petEnabled ? value.pet : ""} onValueChange={id => { const pet = pets.find(item => item.id === id); if (pet) { setCustomization("pet", pet.id); setCustomization("petEnabled", true); } }}>{pets.map((pet) => <Card size="sm" key={pet.id}><ToggleGroupItem value={pet.id} aria-label={`${pet.name} pet`}><PetArt kind={pet.id} /><span><strong>{pet.name}</strong><small>{pet.description}</small><Badge variant="secondary">Bundled · ready</Badge></span></ToggleGroupItem></Card>)}</ToggleGroup>
      {!pets.length && <EmptyState size="compact" description="No matching pets." announce />}
      <p className="settings-footnote">{PETS.length} bundled companions.</p>
      <Row label="Size" description="Resize the floating companion instantly. 100% is 100 CSS pixels before UI Scale."><Slider label="Pet size" min={35} max={150} value={value.petSize} change={(next) => setCustomization("petSize", next)} /></Row>
      {toggle("petRoam", "Roam", "Let the companion wander along the lower edge while idle. Motion stops when reduced motion is enabled.")}
    </>}
    <div className="appearance-reset"><Button variant="outline" type="button" onClick={() => customizationDraft.set({ ...DEFAULT_CUSTOMIZATION })}>Reset customization defaults</Button><span>Preview only. Save to keep changes, or discard to restore your saved settings.</span></div>
  </div>;
}
