import { WorkspaceNotice } from "../../WorkspaceCollections.js";
import { Label } from "../ui/label.js";
import { Command, CommandItem, CommandList } from "../ui/command.js";
import { workspaceOptions, slashSuggestions } from "../../workspace-view.js";
import { Fragment, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useStore } from "@nanostores/react";
import { ArrowUp, Square } from "lucide-react";
import { presentation } from "../../presentation.js";
import { Button } from "../ui/button.js";
import { InputGroup, InputGroupInput, InputGroupTextarea } from "../ui/input-group.js";
import { Item, ItemDescription } from "../ui/item.js";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu.js";

/** The controller binds these persistent elements once. No React submit, cancel or approve handler. */
export function PromptInput({ workspace, shortcuts }: { workspace: ReactNode; shortcuts: ReactNode }) {
  const suggestions = useStore(slashSuggestions);
  const menu = useRef<HTMLDivElement>(null);
  const [activeOption, setActiveOption] = useState<string>();
  const [listId, setListId] = useState<string>();
  // cmdk assigns list and item IDs. Keep the textarea focused, including during completion.
  useLayoutEffect(() => {
    const list = menu.current?.querySelector('[role="listbox"]');
    if (!list) { setListId(undefined); setActiveOption(undefined); return; }
    const sync = () => setActiveOption(list.querySelector('[aria-selected="true"]')?.id);
    const observer = new MutationObserver(sync);
    observer.observe(list, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-selected"] });
    setListId(list.id); sync();
    return () => observer.disconnect();
  }, [suggestions]);
  return <InputGroup asChild><form id="composer">{workspace}<Label className="sr-only" htmlFor="prompt">Coding request</Label>
    <InputGroupTextarea aria-autocomplete="list" aria-controls={listId} aria-activedescendant={activeOption}
      onKeyDown={event => {
        if (!suggestions || !menu.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (event.key === "Escape") { event.preventDefault(); suggestions.dismiss(); return; }
        if (!["Tab", "Enter", "ArrowDown", "ArrowUp"].includes(event.key)) return;
        event.preventDefault();
        menu.current.dispatchEvent(new KeyboardEvent("keydown", { key: event.key === "Tab" ? "Enter" : event.key, bubbles: true, cancelable: true }));
      }} id="prompt" maxLength={16000} rows={1} placeholder="Ask anything, or describe what to build…" required />
    <div className="composer-actions">{shortcuts}<Button variant="outline" size="icon-lg" id="cancel" type="button" disabled aria-label="Cancel run" title="Cancel run"><Square size="var(--icon-sm)" aria-hidden="true" /></Button>
      <Button size="icon-lg" id="send" type="submit" disabled aria-label="Send request" title="Send request"><ArrowUp size="var(--icon-lg)" aria-hidden="true" /></Button></div>
    {suggestions && <Command ref={menu} id="slash-choices" label="Command suggestions" shouldFilter={false} loop vimBindings={false}>
      <CommandList aria-label="Command suggestions">{suggestions.items.map(choice => <CommandItem key={choice.value} value={choice.value}
        onMouseDown={event => event.preventDefault()} onSelect={suggestions.select}>{choice.value} — {choice.label}</CommandItem>)}</CommandList>
    </Command>}
  </form></InputGroup>;
}

export function Confirmation() {
  const region = useRef<HTMLElement>(null);
  const [generation, renew] = useReducer(n => n + 1, 0);
  useLayoutEffect(() => {
    const element = region.current!;
    // Presentation-only handshake: commit fresh native buttons before the controller
    // binds its request-local handlers. No event data, decision or IPC enters React.
    const replaceButtons = () => flushSync(renew);
    element.addEventListener("dragons:renew-approval-controls", replaceButtons);
    return () => element.removeEventListener("dragons:renew-approval-controls", replaceButtons);
  }, []);
  return <Item asChild><section ref={region} id="approval" hidden aria-label="Operation approval"><strong id="approval-label" />
    <ItemDescription>Allow only if you trust this operation. Allow once applies only to this request.</ItemDescription>
    <Fragment key={generation}><Button variant="outline" type="button" id="deny" aria-describedby="approval-label">Deny</Button><Button variant="outline" type="button" id="allow" aria-describedby="approval-label">Allow once</Button><Button variant="outline" type="button" id="allow-site" hidden aria-describedby="approval-label">Remember site</Button></Fragment>
    <WorkspaceNotice id="approval-notice" /></section></Item>;
}

export function Suggestion({ report }: { report: (message: string) => void }) {
  const lifecycle = useStore(presentation.sessionLifecycle);
  const messages = useStore(presentation.messages), tools = useStore(presentation.tools);
  const activity = useStore(presentation.activity);
  if (messages.length || tools.length) return null;
  return <Button variant="outline" key={lifecycle} type="button" disabled={activity.busy || activity.stopped} onClick={event => {
    const prompt = document.getElementById("prompt");
    const state = presentation.activity.get();
    if (lifecycle !== presentation.sessionLifecycle.get() || !event.currentTarget.isConnected || state.busy || state.stopped
      || presentation.messages.get().length || presentation.tools.get().length || !(prompt instanceof HTMLTextAreaElement) || prompt.disabled || prompt.readOnly) return;
    if (prompt.value === "") { prompt.value = "Summarize this project"; prompt.dispatchEvent(new Event("input", { bubbles: true })); report(""); }
    else report("Your existing draft was kept.");
    prompt.focus();
  }}>Summarize this project</Button>;
}

/** Editable IDs and the shared menu consume the same account-scoped model snapshot. */
export function ModelSelector() {
  const input = useRef<HTMLInputElement>(null);
  const choices = useStore(workspaceOptions, { keys: ["model"] }).model ?? [];
  const [disabled, setDisabled] = useState(false);
  const [menuContainer, setMenuContainer] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const field = input.current!;
    const update = () => setDisabled(field.disabled);
    const watcher = new MutationObserver(update);
    watcher.observe(field, { attributes: true, attributeFilter: ["disabled"] }); update();
    return () => watcher.disconnect();
  }, []);
  return <><Label>Model<InputGroupInput ref={input} id="model" maxLength={256} placeholder="Provider default" aria-describedby="model-help model-status" /></Label>
    {choices.length > 0 && <DropdownMenu onOpenChange={open => {
      if (open) setMenuContainer(input.current?.closest<HTMLElement>('[role="dialog"]') ?? null);
    }}><DropdownMenuTrigger asChild><Button variant="outline" type="button" disabled={disabled}>Provider models</Button></DropdownMenuTrigger>
      <DropdownMenuContent container={menuContainer} aria-label="Provider model choices"><DropdownMenuGroup>{choices.map(({ value, label }) => <DropdownMenuItem key={value} onSelect={() => {
        const field = input.current;
        if (!field || field.disabled || !workspaceOptions.get().model?.some(option => option.value === value)) return;
        field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); field.dispatchEvent(new Event("change", { bubbles: true }));
      }} title={label}>{value}</DropdownMenuItem>)}</DropdownMenuGroup></DropdownMenuContent></DropdownMenu>}
    <Button variant="outline" id="model-refresh" type="button" disabled>Refresh models</Button></>;
}
