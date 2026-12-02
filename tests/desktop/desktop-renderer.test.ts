import { controllerScreen } from "../fixtures/controller-screen.js";
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import test from "node:test";

async function renderer() {
  const nodes = new Map<string, any>();
  const element = (id: string): any => {
    if (!nodes.has(id)) nodes.set(id, { textContent: "", value: "", disabled: false, hidden: true, children: [], attributes: {}, dataset: {}, parent: undefined,
      setAttribute(name: string, value: string) { this.attributes[name] = value; }, focus() { this.focused = true; },
      removeAttribute(name: string) { delete this.attributes[name]; },
      dispatchEvent(event: Event) {
        // Model only the presentation's synchronous replacement; mounted React is
        // covered by conversation.test.tsx and the isolated Electron test.
        if (id === "approval" && event.type === "dragons:renew-approval-controls") {
          nodes.delete("allow"); nodes.delete("deny");
        }
      },
      append(node: any) { this.children.push(node); node.parent = this; },
      replaceChildren(...items: any[]) { for (const child of this.children) child.parent = undefined; this.children = items; for (const child of items) child.parent = this; },
      get isConnected(): boolean { return this.parent ? this.parent.isConnected : !id.startsWith("generated-"); },
      get childElementCount() { return this.children.length; } });
    return nodes.get(id);
  };
  let status: () => Promise<unknown> = async () => ({ session: { id: "session" } });
  const listeners = new Map<string, Array<(event: Event) => void>>();
  const { screen, capture, chat } = controllerScreen(element);
  let ui: typeof chat = chat;
  const context = vm.createContext({ document: { getElementById: element, createElement: () => element(`generated-${nodes.size}`) },
    window: { dragonsWorkspace: screen,
      get dragonsPresentation() { return ui; }, set dragonsPresentation(value) { ui = { ...chat, ...value }; },
      addEventListener(type: string, listener: (event: Event) => void) { listeners.set(type, [...(listeners.get(type) ?? []), listener]); },
      dispatchEvent(event: Event) { for (const listener of listeners.get(event.type) ?? []) listener(event); }, dragons: { events: () => new Promise(() => {}),
      request: async (message: { type: string }) => ({ ok: true, value: message.type === "status" ? await status() : [] }) } },
    setTimeout, Error, Promise, TextEncoder, Event });
  vm.runInContext(await readFile(new URL("../../desktop/renderer.js", import.meta.url), "utf8"), context);
  await new Promise((resolve) => setImmediate(resolve));
  vm.runInContext("session={id:'session',provider:'fixture',model:'fixture'};connectedProviderIds=new Set(['fixture']);mayControl=false;controls();", context);
  return { context, nodes, capture, setStatus: (next: typeof status) => { status = next; }, run: (code: string): any => vm.runInContext(code, context) };
}

test("renderer forwards owned historical evidence without approval, workspace reads or composer changes", async () => {
  const f = await renderer();
  f.run(`globalThis.observed=[];globalThis.requests=[];window.dragonsPresentation={status(){},event:e=>observed.push(e)};
    window.dragons.request=async r=>{requests.push(r);return {ok:true,value:[]}};
    $('prompt').value='keep draft'; receive({type:'run_started',sessionId:'session',runId:'r',operationLifecycle:'attachment'});
    globalThis.patchEvent={type:'operation_patch',sessionId:'session',runId:'r',projection:{changes:{state:'unavailable'}}};
    receive({...patchEvent,sessionId:'other'}); receive({...patchEvent,runId:'stale'}); receive(patchEvent);`);
  assert.equal(f.run("observed.length"), 2);
  assert.equal(f.run("observed[0].operationLifecycle"), "attachment");
  assert.equal(f.run("observed[1]===patchEvent"), true);
  assert.equal(f.run("requests.length"), 0);
  assert.equal(f.run("approval"), undefined);
  assert.equal(f.nodes.get("prompt").value, "keep draft");
});

async function prefixRenderer() {
  const f = await renderer();
  const { validateChatPrefixBranchResult } = await import("../../dist/chat-presentation-contracts.js");
  f.context.validateResult = (value: unknown, request: Parameters<typeof validateChatPrefixBranchResult>[1]) =>
    validateChatPrefixBranchResult(structuredClone(value), structuredClone(request));
  f.run(`globalThis.source='10000000-0000-4000-8000-000000000001';globalThis.target='20000000-0000-4000-8000-000000000002';
    globalThis.bound={sessionId:source,sourceId:source,lifecycle:'30000000-0000-4000-8000-000000000003',sourceRevision:'a'.repeat(64),boundary:{kind:'legacy',locator:'40000000-0000-4000-8000-000000000004'}};
    session={id:source,model:'fixture',provider:'fixture'};mayControl=true;globalThis.requests=[];globalThis.complete=undefined;
    window.crypto={randomUUID:()=> '50000000-0000-4000-8000-000000000005'};
    window.dragonsPresentation={status(){},reset(){},messageBinding:(id,epoch)=>id==='message-2'&&epoch===3?bound:undefined,prefixResult:validateResult};
    window.dragons.request=async r=>{requests.push(r);if(r.type==='session_branch_prefix')return new Promise(resolve=>{complete=result=>{const {confirmed,...base}=JSON.parse(r.content);resolve({ok:true,value:{...base,...result}})}});
      return {ok:true,value:r.type==='resume'?{id:r.sessionId,model:'fixture',provider:'fixture'}:r.type==='status'?{}:[]}};
    globalThis.confirmPrefix=(id='message-2',epoch=3)=>window.dispatchEvent({type:'dragons:branch-message',detail:{messageId:id,lifecycle:epoch}});
    globalThis.success={ok:true,targetId:target,createdAt:'2026-11-26T11:00:00.000Z',sourcePreserved:true,runStarted:false,durability:'unconfirmed',history:{omittedMessages:0,truncatedMessages:0,omittedTextBytes:0}}`);
  return f;
}
const settled = () => new Promise<void>(resolve => setImmediate(resolve));

async function liveRenderer() {
  const f = await renderer();
  f.run(`globalThis.rows=[]; globalThis.calls=[];
    globalThis.pair={user:{id:'10000000-0000-4000-8000-000000000001',at:'2026-11-26T11:00:00.000Z'},assistant:{id:'20000000-0000-4000-8000-000000000002',at:'2026-11-26T11:01:00.000Z'}};
    window.dragonsPresentation={status(){},reset(){},message(role,text,metadata,preview){const row={role,textContent:text,metadata,preview,present(value,p){this.metadata=value;this.preview=p}};rows.push(row);return row}};
    window.dragons.request=async r=>{calls.push(r.type);if(r.type==='send')return new Promise(resolve=>{globalThis.admit=id=>resolve({ok:true,value:{sessionId:'session',runId:id}})});
      if(r.type==='session_transcript')return new Promise(resolve=>{globalThis.transcript=messages=>resolve({ok:true,value:{messages}})});
      return {ok:true,value:r.type==='status'?{}:[]}};
    globalThis.send=()=>{$('prompt').value='identical';return $('composer').onsubmit({preventDefault(){}})};
    globalThis.ev=(type,other={})=>receive({type,sessionId:'session',runId:'owned',...other});
    globalThis.startRun=()=>{ev('run_started');ev('assistant_delta',{text:'identical'});ev('tool_activity',{toolName:'fixture',phase:'finished'});ev('assistant_delta',{text:'identical'})};
    globalThis.finish=()=>ev('run_completed',{result:{finalText:'identical'},committedMessages:pair});
    globalThis.item=(role,id)=>({role,id,content:'identical',presentation:{time:{at:pair[role].at,provenance:role==='user'?'host_submission':'host_completion'},branch:{state:'available',binding:{sessionId:'session',boundary:{kind:'message',messageId:id}}}},prefixPreview:{omittedMessages:1}});`);
  return f;
}

test("live metadata binds only admitted user and final assistant sinks; saved IDs, not duplicated text, enable branch", async () => {
  for (const order of ["admit-first", "completion-first"]) {
    const f = await liveRenderer(); const sent = f.run("send()");
    if (order === "admit-first") { f.run("admit('owned')"); await sent; }
    f.run("startRun();finish()"); await settled();
    assert.equal(f.run("rows[1].metadata"), undefined);
    assert.equal(f.run("rows[2].metadata.time.at"), f.run("pair.assistant.at"));
    assert.equal(f.run("rows[2].metadata.branch.reason"), "unpersisted");
    if (order === "completion-first") assert.equal(f.run("rows[0].metadata"), undefined);
    else assert.equal(f.run("rows[0].metadata.time.provenance"), "host_submission");
    f.run("transcript([item('assistant','other'),item('assistant',pair.assistant.id),item('user',pair.user.id)])"); await settled();
    if (order === "completion-first") { f.run("admit('owned')"); await sent; }
    assert.equal(f.run("rows.length"), 3);
    assert.equal(f.run("rows[0].metadata.branch.binding.boundary.messageId"), f.run("pair.user.id"));
    assert.equal(f.run("rows[1].metadata"), undefined);
    assert.equal(f.run("rows[2].metadata.branch.binding.boundary.messageId"), f.run("pair.assistant.id"));
    assert.equal(f.run("rows[2].preview.omittedMessages"), 1);
  }
});

test("late or ambiguous transcript evidence cannot grant a live branch", async () => {
  for (const transition of ["session={...session}", "eventVersion++", "stopped=true", "window.dispatchEvent(new Event('dragons:account-changed'))", ""]) {
    const f = await liveRenderer(); const sent = f.run("send()");
    f.run("startRun();finish()"); await settled();
    f.run(transition);
    f.run(transition
      ? "transcript([item('user',pair.user.id),item('assistant',pair.assistant.id)])"
      : "transcript([item('assistant',pair.user.id),item('assistant',pair.assistant.id),item('assistant',pair.assistant.id)])");
    await settled(); f.run("admit('different-run')"); await sent;
    assert.equal(f.run("rows[0].metadata"), undefined);
    assert.equal(f.run("rows[2].metadata.branch.state"), "unavailable", transition);
  }
});

test("only a completed run on the attached source refreshes sidebar titles, without changing the draft or selection", async () => {
  for (const transition of ["current", "reattach", "account", "disconnect", "newer-list", "read-failed"]) {
    const f = await renderer();
    f.run(`const id='10000000-0000-4000-8000-000000000001'; session={id,provider:'fixture',model:'fixture'};
      const owner=session; $('resume-id').value=id; $('prompt').value='unsent draft';
      const entry={id,provider:'fixture',updatedAt:'2026-11-26T12:00:00.000Z'};
      const titles=[]; const reads=[]; const calls=[];
      window.dragonsPresentation={status(){},message(){return {}},sessionList:items=>titles.push(items?.[0]?.title)};
      window.dragons.request=async cmd=>{calls.push(cmd.type); if(cmd.type==='session_list')return new Promise(resolve=>reads.push(resolve));
        return {ok:true,value:cmd.type==='status'?{}:[]}};
      const ev=(type,extra={})=>receive({type,sessionId:id,runId:'run',result:{finalText:'done'},...extra});
      ev('run_started'); ev('run_completed',{sessionId:'other'}); ev('run_completed',{runId:'foreign'});
      ev('run_failed'); ev('run_started'); ev('run_cancelled');
      ev('run_started'); window.dispatchEvent(new Event('dragons:account-changed')); ev('run_completed');`);
    await settled(); assert.equal(f.run("reads.length"), 0);
    f.run("ev('run_started'); ev('run_completed'); ev('run_completed')"); await settled();
    assert.equal(f.run("reads.length"), 1, transition);
    if (transition === "reattach") f.run("session={...session}"); // Same ID, new attachment.
    if (transition === "account") f.run("window.dispatchEvent(new Event('dragons:account-changed'))");
    if (transition === "disconnect") f.run("ev('client_disconnected')");
    if (transition === "newer-list") {
      f.run("$('sessions-refresh').onclick(); reads[1]({ok:true,value:[{...entry,title:'Manual rename'}]})"); await settled();
    }
    f.run(transition === "read-failed" ? "reads[0]({ok:false})" : "reads[0]({ok:true,value:[{...entry,title:'Stored title'}]})");
    await settled();
    assert.deepEqual(Array.from(f.run("titles")), transition === "current" ? ["Stored title"] : transition === "newer-list" ? ["Manual rename"] : [], transition);
    assert.equal(f.nodes.get("prompt").value, "unsent draft");
    assert.equal(f.nodes.get("resume-id").value, f.run("id"));
    assert.equal(f.run("session === owner"), transition !== "reattach");
    assert.equal(f.run("calls.includes('send') || calls.includes('resume')"), false);
  }
});

test("resume forwards host legacy time and prefix preview without inventing metadata for other saved rows", async () => {
  const f = await liveRenderer(); const attaching = f.run("useSession({...session})"); await settled();
  f.run(`globalThis.old={time:{at:'2020-01-01T00:00:00.000Z',provenance:'legacy_completion'},branch:{state:'unavailable',reason:'unavailable'}};
    globalThis.preview={omittedMessages:1}; transcript([{role:'user',content:'legacy',presentation:old,prefixPreview:preview},{role:'assistant',content:'unknown'}])`); await attaching;
  assert.equal(f.run("rows[0].metadata===old"), true);
  assert.equal(f.run("rows[0].preview===preview"), true);
  assert.equal(f.run("rows[1].metadata"), undefined);
});

test("completion during an in-flight status refresh reconciles once after the old read releases admission", async () => {
  const f = await liveRenderer(); const sent = f.run("send()"); f.run("admit('owned')"); await sent;
  f.run(`startRun(); const host=window.dragons.request;
    window.dragons.request=r=>{window.dragons.request=host;return new Promise(resolve=>{globalThis.oldStatus=()=>resolve({ok:true,value:{activeRunId:'owned'}})})};
    globalThis.reading=refresh();finish();oldStatus()`); await settled();
  assert.equal(f.run("calls.filter(c=>c==='session_transcript').length"), 1);
  f.run("transcript([item('user',pair.user.id),item('assistant',pair.assistant.id)])"); await f.run("reading");
  assert.equal(f.run("rows[0].metadata.branch.binding.boundary.messageId"), f.run("pair.user.id"));
});

test("message prefix requires a current confirmed boundary and idle draft-free controller; Open is separate", async () => {
  const f = await prefixRenderer();
  for (const guard of ["busy=true", "refreshing=true", "sessionLoads=1", "reasoningLoading=true", "stopped=true", "$('prompt').value=' '", "runId='other'", "mayControl=false"]) {
    f.run(`busy=refreshing=reasoningLoading=stopped=false;sessionLoads=0;mayControl=true;runId=undefined;$('prompt').value='';${guard};confirmPrefix()`);
    assert.equal(f.run("requests.length"), 0, guard);
  }
  f.run("mayControl=true;confirmPrefix('message-1');confirmPrefix('message-2',4);confirmPrefix();confirmPrefix()");
  assert.equal(f.run("requests.map(r=>r.type).join()"), "session_branch_prefix");
  assert.equal(f.run("JSON.stringify(JSON.parse(requests[0].content).expected)"), f.run("JSON.stringify(bound)"));
  assert.equal(f.run("JSON.parse(requests[0].content).confirmed"), true);
  f.run("$('prompt').value='late draft'; complete(success)"); await settled();
  assert.equal(f.run("session.id"), f.run("source"));
  assert.match(f.capture.notices["prefix-notice"]!.text, /unconfirmed/i);
  const open = f.capture.notices["prefix-notice"]!.action!;
  await open.activate(); assert.equal(f.nodes.get("prompt").value, "late draft");
  assert.equal(f.run("requests.length"), 1);
  f.run("$('prompt').value=''"); await open.activate();
  assert.equal(f.run("session.id"), f.run("target"));
  assert.equal(f.run("requests.filter(r=>['send','create','session_branch','session_branch_prefix'].includes(r.type)).length"), 1);
});

test("message prefix ignores late commits after reattachment, navigation, revision change or disconnect", async () => {
  for (const transition of ["session={...session}", "eventVersion++", "bound={...bound,sourceRevision:'b'.repeat(64)}", "window.dispatchEvent(new Event('hashchange'))", "window.dispatchEvent(new Event('dragons:account-changed'))", "stopped=true"]) {
    const f = await prefixRenderer();
    f.run(`confirmPrefix();${transition};$('error').textContent='new view';complete(success)`); await settled();
    assert.equal(f.nodes.get("error").textContent, "new view", transition);
    assert.equal(!f.capture.notices["prefix-notice"]?.text, true, transition);
    assert.equal(f.run("requests.some(r=>r.type==='resume'||r.type==='session_branch')"), false);
  }
});

test("message prefix distinguishes no-publication failures, uncertain targets and malformed success", async () => {
  for (const [result, pattern] of [["{ok:false,code:'STALE_SOURCE'}", /STALE_SOURCE/], ["{ok:false,code:'COMMIT_UNKNOWN',targetId:target}", /20000000.*|unknown/i], ["{...success,requestId:target}", /unknown|unconfirmed/i]] as const) {
    const f = await prefixRenderer(); f.run(`confirmPrefix();complete(${result})`); await settled();
    assert.match(f.capture.notices["prefix-notice"]!.text, pattern);
    assert.equal(f.run("session.id"), f.run("source")); assert.equal(f.run("requests.length"), 1);
  }
});

test("message prefix retains the created target when Open is rejected; an explicit second Open preserves a draft typed in flight", async () => {
  const f = await prefixRenderer(); f.run("confirmPrefix();complete(success)"); await settled();
  f.run(`globalThis.host=window.dragons.request;window.dragons.request=async r=>{if(r.type!=='resume')return host(r);requests.push(r);return {ok:false,error:{code:'NOT_FOUND',message:'Open rejected.'}}}`);
  const open = f.capture.notices["prefix-notice"]!.action!; await open.activate();
  assert.equal(f.nodes.get("error").textContent, "Open rejected.");
  assert.match(f.capture.notices["prefix-notice"]!.text, new RegExp(f.run("target")));
  f.run(`confirmPrefix();window.dragons.request=async r=>{if(r.type!=='resume')return host(r);requests.push(r);
    return new Promise(resolve=>{globalThis.finishOpen=()=>resolve({ok:true,value:{id:target,provider:'fixture',model:'fixture'}})})}`);
  const opening = open.activate(); f.run("$('prompt').value='a new draft';finishOpen()"); await opening;
  assert.equal(f.nodes.get("prompt").value, "a new draft");
  assert.equal(f.run("session.id"), f.run("target"));
  assert.equal(f.run("requests.filter(r=>r.type==='resume').length"), 2);
  assert.equal(f.run("requests.filter(r=>['session_branch_prefix','session_branch','send','create'].includes(r.type)).length"), 1);
});

test("Snapshot Open uses the existing guarded resume path and reports host rejection without creating or running", async () => {
  const f = await renderer();
  f.run(`globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return r.type==='resume'?{ok:false,error:{code:'NOT_FOUND',message:'Session unavailable.'}}:{ok:true,value:[]}}`);
  for (const guard of ["busy=true", "refreshing=true", "sessionLoads=1", "stopped=true", "$('prompt').value='keep draft'"]) {
    f.run(`busy=false;refreshing=false;sessionLoads=0;stopped=false;$('prompt').value='';${guard}`);
    assert.equal(await f.run("new Promise(complete=>window.dispatchEvent({type:'dragons:snapshot-open',detail:{sessionId:'target',complete}}))"), false);
    assert.equal(f.run("requests.length"), 0);
  }
  f.run("busy=false;refreshing=false;sessionLoads=0;stopped=false;$('prompt').value=''");
  assert.equal(await f.run("new Promise(complete=>window.dispatchEvent({type:'dragons:snapshot-open',detail:{sessionId:'target',complete}}))"), false);
  assert.equal(f.run("JSON.stringify(requests)"), '[{"type":"resume","sessionId":"target"}]');
  assert.equal(f.run("session.id"), "session");
  f.run(`requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:r.type==='resume'?{id:'target',provider:'fixture',model:'fixture'}:r.type==='status'?{session:{id:'target'}}:[]}}`);
  assert.equal(await f.run("new Promise(complete=>window.dispatchEvent({type:'dragons:snapshot-open',detail:{sessionId:'target',complete}}))"), true);
  assert.equal(f.run("session.id"), "target");
  assert.equal(f.run("requests.filter(r=>['send','create','session_snapshot','session_remove'].includes(r.type)).length"), 0);
});

test("Desktop new sessions use current host defaults unless configuration was explicitly edited", async () => {
  const f = await renderer();
  f.run(`$('provider').value='fixture';$('model').value='old-session-model';globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:r.type==='create'?{id:'next',provider:'fixture',model:'saved-default'}:{session:{id:'next'}}}}`);
  await f.run("$('create').onclick()");
  assert.equal(f.run("JSON.stringify(requests.find(r=>r.type==='create'))"), '{"type":"create"}');
  f.run("$('model').value='explicit-model';$('model').oninput()");
  await f.run("$('create').onclick()");
  assert.equal(f.run("requests.filter(r=>r.type==='create').at(-1).model"), "explicit-model");
});

test("Desktop late startup defaults preserve edits, attached sessions, drafts and newer defaults", async () => {
  for (const transition of [
    "$('model').oninput()",
    "session={id:'attached',provider:'fixture',model:'keep-model'}",
    "$('prompt').value='unsent draft'",
    "defaultsVersion++",
  ]) {
    const f = await renderer();
    f.run(`session=undefined;selectionEdited=false;
      window.dragons.request=async r=>r.type==='settings_read'?new Promise(resolve=>{globalThis.finishSettings=resolve}):
        {ok:true,value:r.type==='providers'?[{id:'fixture',label:'Fixture',defaultModel:'static'}]:[]};void start()`);
    await new Promise((resolve) => setImmediate(resolve));
    f.run(`$('model').value='keep-model';${transition};finishSettings({ok:true,value:{defaults:{provider:'fixture',model:'saved-default'}}})`);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(f.nodes.get("model").value, "keep-model", transition);
    f.run("stopped=true");
  }
});

for (const command of ["/login chatgpt", "/logout chatgpt", "/auth chatgpt"]) test(`Desktop account slash ${command} refreshes connection metadata after releasing admission`, async () => {
  const f = await renderer();
  f.run(`globalThis.refreshed=false;window.addEventListener('dragons:connections-changed',()=>{refreshed=!busy});
    $('prompt').value=${JSON.stringify(command)};window.dragons.request=async()=>({ok:true,value:{kind:'text',text:'Host status.'}})`);
  await f.run("$('composer').onsubmit({preventDefault(){}})");
  assert.equal(f.run("refreshed"), true);
});

test("Desktop connection changes filter choices but preserve attached session and unsent draft", async () => {
  const f = await renderer();
  f.run("providers=[{id:'fixture',label:'Fixture',defaultModel:'static'}];$('provider').value='fixture';$('model').value='keep-model';$('prompt').value='keep draft'");
  f.run("applyConnections({providers:[{id:'fixture',connected:false}]})");
  assert.equal(f.capture.options.model!.length, 0);
  assert.match(f.nodes.get("model-status").textContent, /not connected/i);
  assert.equal(f.nodes.get("prompt").value, "keep draft");
  assert.equal(f.run("session.id"), "session");
  f.run("applyConnections({providers:[{id:'fixture',connected:true}]})");
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(f.capture.options.model!.length > 0);
});

test("Desktop account models refresh without changing typed model, session or unsent draft", async () => {
  const f = await renderer();
  f.run(`providers=[{id:'fixture',defaultModel:'static-model'}];$('provider').value='fixture';$('model').value='keep-model';$('prompt').value='keep draft';
    globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:{provider:'fixture',source:'live',models:[{id:'account-only',label:'Account only',reasoningLevels:['high']}]}}}`);
  await f.run("$('model-refresh').onclick()");
  assert.equal(f.run("JSON.stringify(requests)"), '[{"type":"settings_models","provider":"fixture","refresh":"true"}]');
  assert.equal(f.capture.options.model![0].value, "account-only");
  assert.equal(f.nodes.get("model").value, "keep-model"); assert.equal(f.nodes.get("prompt").value, "keep draft");
  assert.equal(f.run("session.id"), "session"); assert.match(f.nodes.get("model-status").textContent, /Live account list/);
  f.run("window.dispatchEvent(new Event('dragons:account-changed'))");
  assert.equal(f.run("discoveredModels"), undefined); assert.equal(f.nodes.get("model").value, "keep-model");
});

test("Desktop discards pending model lists on account, provider, run and disconnect changes", async () => {
  for (const transition of ["window.dispatchEvent(new Event('dragons:account-changed'))", "$('provider').value='other';invalidateModels()", "busy=true;controls()", "stopped=true;controls()", "session={id:'other'}"]) {
    const f = await renderer();
    f.run("providers=[{id:'fixture',defaultModel:'static'}];$('provider').value='fixture';globalThis.finish=undefined;window.dragons.request=()=>new Promise(resolve=>{finish=resolve})");
    const pending = f.run("refreshModels(true)");
    f.run(transition);
    f.run("finish({ok:true,value:{provider:'fixture',source:'live',models:[{id:'late-model',label:'Late',reasoningLevels:[]}]}})");
    await pending;
    assert.equal(f.run("discoveredModels"), undefined, transition);
    assert.equal(f.run("modelsLoading"), false);
  }
});

test("Desktop attached reasoning uses account metadata and never offers stale effort", async () => {
  const f = await renderer();
  f.run(`session={id:'session',provider:'fixture',model:'account-only'};globalThis.source='live';globalThis.requests=[];
    window.dragons.request=async r=>{requests.push(r);return {ok:true,value:r.type==='settings_models'?{provider:'fixture',source,models:[{id:'account-only',label:'Account',reasoningLevels:['high']}]}:{text:'Host reasoning status'}}}`);
  await f.run("refreshReasoning()");
  assert.equal(f.run("JSON.stringify(reasoningOptions.map(o=>o.value))"), '["/reasoning default","/reasoning high"]');
  assert.equal(f.run("requests[0].provider"), "fixture");
  f.run("source='stale'"); await f.run("refreshReasoning()");
  assert.equal(f.run("JSON.stringify(reasoningOptions.map(o=>o.value))"), '["/reasoning default"]');
  assert.match(f.nodes.get("reasoning-status").textContent, /Stale/);
});

test("Desktop model discovery rejects malformed lists and uses an explicitly unverified catalogue on failure", async () => {
  const f = await renderer();
  f.run("providers=[{id:'fixture',defaultModel:'static'}];$('provider').value='fixture';window.dragons.request=async()=>({ok:true,value:{provider:'fixture',source:'live',models:[{id:'bad\\nmodel',label:'Bad',reasoningLevels:[]}]}})");
  await f.run("refreshModels()");
  assert.equal(f.run("discoveredModels"), undefined);
  assert.match(f.nodes.get("model-status").textContent, /discovery unavailable.*Catalogue only/);
});

test("Desktop session changes preserve unsent drafts and never send a request while stopped or busy", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:{id:'next'}}};$('prompt').value='unsent draft'");
  await f.run("$('create').onclick()"); await f.run("$('resume').onclick()");
  assert.equal(f.run("requests.length"), 0);
  assert.equal(f.nodes.get("prompt").value, "unsent draft");
  assert.match(f.nodes.get("error").textContent, /Send or clear your draft/);
  f.run("$('prompt').value='';busy=true");
  await f.run("$('create').onclick()"); await f.run("$('resume').onclick()");
  f.run("busy=false;stopped=true");
  await f.run("$('create').onclick()"); await f.run("$('resume').onclick()");
  assert.equal(f.run("requests.length"), 0);
});

test("Desktop branching attaches the selected session without releasing the busy guard", async () => {
  const f = await renderer();
  f.run(`globalThis.requests=[];window.dragons.request=async r=>{
    requests.push(r);
    if(r.type==='resume') return {ok:true,value:{id:r.sessionId,provider:'fixture',model:'fixture'}};
    if(r.type==='session_branch') { globalThis.branchBusy=busy; return {ok:true,value:{session:{id:'branched',provider:'fixture',model:'fixture'}}}; }
    return {ok:true,value:r.type==='status'?{session:{id:'branched'}}:[]};
  }`);
  await f.run("managedSession({type:'session_branch',sessionId:'selected'})");
  assert.equal(f.run("JSON.stringify(requests.slice(0,2))"), '[{"type":"resume","sessionId":"selected"},{"type":"session_branch","sessionId":"selected"}]');
  assert.equal(f.run("branchBusy"), true);
  assert.equal(f.run("session.id"), "branched");
  assert.equal(f.run("busy"), false);
});

test("Desktop branching preserves drafts and stops after a failed or disconnected resume", async () => {
  for (const mode of ["draft", "busy", "stopped", "resume-failed", "disconnected", "branch-failed"]) {
    const f = await renderer();
    f.run(`globalThis.requests=[];window.dragons.request=async r=>{
      requests.push(r);
      if(r.type==='resume') {
        if(${JSON.stringify(mode)}==='resume-failed') throw new Error('Resume failed');
        if(${JSON.stringify(mode)}==='disconnected') stopped=true;
        return {ok:true,value:{id:r.sessionId,provider:'fixture',model:'fixture'}};
      }
      if(r.type==='session_branch') throw new Error('Branch failed');
      return {ok:true,value:r.type==='status'?{session:{id:'selected'}}:[]};
    }`);
    if (mode === "draft") f.run("$('prompt').value='keep draft'");
    if (mode === "busy") f.run("busy=true");
    if (mode === "stopped") f.run("stopped=true");
    await f.run("managedSession({type:'session_branch',sessionId:'selected'})");
    if (["draft", "busy", "stopped"].includes(mode)) assert.equal(f.run("requests.length"), 0);
    if (mode === "draft") assert.equal(f.nodes.get("prompt").value, "keep draft");
    if (["resume-failed", "disconnected"].includes(mode)) assert.equal(f.run("requests.some(r=>r.type==='session_branch')"), false);
    if (mode === "branch-failed") {
      assert.equal(f.run("session.id"), "selected");
      assert.match(f.nodes.get("error").textContent, /Branch failed/);
    }
  }
});

for (const transition of ["refresh", "attach", "run_completed", "run_failed", "run_cancelled"]) {
  test(`automatic transcript waits for controller metadata: ${transition} (real bridge)`, async (t) => {
    const { DesktopBridge } = await import("../../dist/desktop/bridge.js");
    const f = await renderer();
    const current = { id: "12345678-1234-1234-1234-123456789012", provider: "local", model: "fixture" };
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let external = false;
    const runtime = {
      providers: () => [], createSession: async () => current, status: async () => ({ session: current }),
      listBackgroundTasks: async () => [], dispose: async () => {},
    };
    const serviceIdentity = Object.freeze({});
    const local = { sessionManagement: { readIdentity: () => serviceIdentity, transcript: async () => {
      if (external) await held;
      return { messages: [], skills: [] };
    } }, close: async () => {} };
    const bridge = new DesktopBridge(runtime as unknown as import("../../dist/runtime.js").DragonsRuntime,
      () => {}, local as unknown as import("../../dist/desktop/bridge.js").DesktopLocalControls);
    t.after(async () => { release(); await bridge.close(); });
    assert.equal((await bridge.request({ type: "create" })).ok, true);
    const replies: Array<{ type: string; code: string }> = [];
    f.context.hostRequest = async (input: any) => {
      const reply = await bridge.request(structuredClone(input));
      replies.push({ type: input.type, code: reply.ok ? "OK" : reply.error.code });
      return reply;
    };
    let observed = false;
    let observation: Promise<unknown> | undefined;
    // Deterministic equivalent of ComposerContext's idle/session subscriber:
    // keep its real host transcript read admitted until the next event-loop turn.
    f.context.onStatus = (state: { busy: boolean; stopped: boolean }) => {
      if (state.busy || state.stopped || observed) return;
      observed = true; external = true;
      observation = f.context.hostRequest({ type: "session_transcript", sessionId: current.id });
      external = false;
    };
    f.context.current = current;
    f.run("session=current;mayControl=true;$('error').textContent='';window.dragons.request=hostRequest;window.dragonsPresentation={status:onStatus,attachSession(){},model(){},reset(){},message(){return {textContent:''}}};");
    let pending: Promise<unknown> | undefined;
    if (transition === "refresh") pending = f.run("refresh().catch(fail)");
    else if (transition === "attach") pending = f.run("useSession(current).catch(fail)");
    else {
      f.run(`runId='run';busy=true;receive({type:${JSON.stringify(transition)},sessionId:current.id,runId:'run',message:'Fixture terminal error',result:{finalText:'Done'}})`);
    }
    await new Promise((resolve) => setImmediate(resolve));
    release(); await pending; await observation;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(f.nodes.get("error").textContent, ["run_failed", "run_cancelled"].includes(transition) ? "Fixture terminal error" : "");
    assert.deepEqual(replies.filter((reply) => reply.code === "BUSY"), []);
    assert.equal(observed, true, "metadata must resume after the controller becomes idle");
    assert.equal(f.run("refreshing"), false);
  });
}

test("Desktop keeps assistant segments on either side of inline tool activity", async () => {
  const f = await renderer();
  f.run(`globalThis.timeline=[];window.dragonsPresentation={
    status(){},
    message(role,text){const item={role,textContent:text};timeline.push(item);return item},
    event(event){if(event.type==='tool_activity')timeline.push({tool:event.toolName})}
  };
  receive({type:'run_started',sessionId:'session',runId:'run'});
  receive({type:'assistant_delta',sessionId:'session',runId:'run',text:'Inspecting'});
  receive({type:'tool_activity',sessionId:'session',runId:'run',toolName:'read_file',phase:'started'});
  receive({type:'assistant_delta',sessionId:'session',runId:'run',text:'Finished'});
  receive({type:'run_completed',sessionId:'session',runId:'run',result:{finalText:'Finished'}});`);
  assert.equal(f.run("JSON.stringify(timeline)"), JSON.stringify([
    { role: "assistant", textContent: "Inspecting" }, { tool: "read_file" }, { role: "assistant", textContent: "Finished" },
  ]));
});

test("LSP Desktop rejects missing, oversized and hostile scope without an allow action", async () => {
  const f = await renderer();
  f.run("mayControl=true;runId='run';globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:true}};");
  for (const lspApproval of [undefined, {command:"/node",args:["x\u001b[2J"],document:"a.ts"}, {command:"/node",args:["x\u202ejs"],document:"a.ts"}, {command:"/node",args:["x".repeat(2049)],document:"a.ts"}, {command:"/node",args:Array(16).fill("x".repeat(500)),document:"a.ts"}]) {
    f.run(`receive(${JSON.stringify({type:"approval_requested",sessionId:"session",runId:"run",approvalId:"approval",toolName:"lsp_diagnostics_start",operation:"EXECUTE",lspApproval})})`);
    assert.equal(f.run("approval"), undefined); assert.equal(f.nodes.get("approval").hidden,true);
    assert.equal(f.nodes.get("approval-label").textContent, "");
    assert.equal(f.run("$('allow').onclick"), undefined);
  }
  assert.equal(f.run("requests.length"),5);
  assert.equal(f.run("requests.every(r=>r.decision==='deny')"),true);
});

test("LSP Desktop approval distinguishes interpreter scripts and renders full document scope", async () => {
  const f = await renderer();
  f.run("runId='run'");
  const labels: string[] = [];
  for (const script of ["/trusted/server-A.js", "/trusted/server-B.js"]) {
    const event = { type: "approval_requested", sessionId: "session", runId: "run", approvalId: `approval-${labels.length}`, operation: "EXECUTE", toolName: "lsp_diagnostics_start", lspApproval: { command: "/usr/bin/node", args: [script], document: "src/a.ts" } };
    f.run(`receive(${JSON.stringify(event)})`);
    const label = f.nodes.get("approval-label").textContent;
    assert.ok(label.includes(script)); assert.ok(label.includes("src/a.ts")); labels.push(label);
  }
  assert.notEqual(labels[0], labels[1]);
});

test("Inline URL approval renders the full destination and denies missing or hostile scopes", async () => {
  const f = await renderer();
  f.run("mayControl=true;runId='run';globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:true}};");
  const base = { type: "approval_requested", sessionId: "session", runId: "run", approvalId: "approval", operation: "EXECUTE", toolName: "inline_context_url" };
  f.run(`receive(${JSON.stringify({ ...base, contextUrl: "https://www.wikipedia.org/guide" })})`);
  assert.match(f.nodes.get("approval-label").textContent, /HTTPS GET https:\/\/www.wikipedia.org\/guide/);
  assert.match(f.nodes.get("approval-label").textContent, /One request, no redirects/);
  for (const contextUrl of [undefined, "http://local/", "https://www.wikipedia.org/\u202e", "https://www.wikipedia.org/" + "x".repeat(2049)]) {
    f.run(`receive(${JSON.stringify({ ...base, contextUrl })})`);
    assert.equal(f.run("approval"), undefined);
  }
  assert.equal(f.run("requests.length"), 4);
  assert.equal(f.run("requests.every(r=>r.decision==='deny')"), true);
});

test("M78 update UI uses intent-only requests and keeps disabled/unavailable honest", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:{state:'disabled',canCheck:false,canCancel:false,canInstall:false}}}");
  await f.run("updateAction('update_status')");
  assert.match(f.nodes.get('update-status').textContent, /Updates disabled/);
  await f.run("$('update-check').onclick()");
  assert.equal(f.run('requests.length'), 1);
  f.run("updateStatus={state:'idle',canCheck:true};window.dragons.request=async r=>{requests.push(r);return {ok:true,value:{state:'available',canCheck:true,canInstall:false,version:'<script>unsafe</script>'}}};updateControls()");
  await f.run("$('update-check').onclick()");
  assert.equal(f.run("requests[1].type"), 'update_check');
  assert.equal(f.run("Object.keys(requests[1]).length"), 1);
  assert.match(f.nodes.get('update-status').textContent, /Installation unavailable/);
  assert.ok(!f.nodes.get('update-status').textContent.includes('<script>'));
  f.run("window.dragons.request=async()=>{throw new Error('private')}");
  await f.run("updateAction('update_status')");
  assert.equal(f.nodes.get('update-check').disabled, true);
  assert.match(f.nodes.get('update-status').textContent, /unavailable/);
});

test("M78 update UI cancel wins over late polling and disconnect blocks checks", async () => {
  const f = await renderer();
  f.run("updateStatus={state:'checking',canCancel:true};globalThis.pending=undefined;window.dragons.request=r=>r.type==='update_status'?new Promise(resolve=>{pending=resolve}):Promise.resolve({ok:true,value:{state:'cancelled',canCheck:true,canCancel:false}})");
  const pending = f.run("updateAction('update_status')");
  await f.run("$('update-cancel').onclick()");
  f.run("pending({ok:true,value:{state:'available',canCheck:true}})"); await pending;
  assert.match(f.nodes.get('update-status').textContent, /cancelled/);
  f.run("receive({type:'client_disconnected',message:'Closed'})");
  assert.equal(f.nodes.get('update-check').disabled, true);
  assert.equal(f.nodes.get('update-cancel').disabled, true);
  assert.match(f.nodes.get('update-status').textContent, /disconnected/);
});

test("M78 prepare requires an explicit trusted capability and sends only intent", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:{state:'preparing',canPrepare:false,canCancel:true}}}");
  for (const capability of ["undefined", "false", "'true'", "1"]) {
    f.run(`updateStatus={state:'idle',canCheck:true,canPrepare:${capability}};updateControls()`);
    assert.equal(f.nodes.get('update-prepare').disabled, true);
    await f.run("$('update-prepare').onclick()");
  }
  assert.equal(f.run('requests.length'), 0);
  f.run("updateStatus={state:'idle',canPrepare:true};updateControls()");
  assert.equal(f.nodes.get('update-prepare').disabled, false);
  await f.run("$('update-prepare').onclick()");
  assert.equal(f.run('JSON.stringify(requests)'), '[{"type":"update_prepare"}]');
  assert.match(f.nodes.get('update-status').textContent, /Preparing/);
  assert.equal(f.nodes.get('update-prepare').disabled, true);
  assert.equal(f.nodes.get('update-cancel').disabled, false);
});

test("M78 prepare blocks double clicks, fails closed on errors and disconnect", async () => {
  const f = await renderer();
  f.run("updateStatus={state:'idle',canPrepare:true};globalThis.requests=[];window.dragons.request=r=>{requests.push(r);return new Promise(resolve=>{globalThis.finish=resolve})};updateControls()");
  const pending = f.run("$('update-prepare').onclick()");
  await f.run("$('update-prepare').onclick()");
  assert.equal(f.run('requests.length'), 1);
  assert.equal(f.nodes.get('update-prepare').disabled, true);
  f.run("finish({ok:false,error:{message:'private host failure'}})"); await pending;
  assert.equal(f.nodes.get('update-prepare').disabled, true);
  assert.match(f.nodes.get('update-status').textContent, /unavailable/);
  assert.ok(!f.nodes.get('update-status').textContent.includes('private'));
  f.run("updateStatus={state:'idle',canPrepare:true};receive({type:'client_disconnected',message:'Closed'})");
  await f.run("$('update-prepare').onclick()");
  assert.equal(f.run('requests.length'), 1);
  assert.equal(f.nodes.get('update-prepare').disabled, true);
});

test("M78 preparing polls to prepared without exposing installation", async () => {
  const f = await renderer();
  f.run("updateStatus={state:'preparing',canCancel:true};updatePoll=19;globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:{state:'prepared',canPrepare:false,canCancel:false,canInstall:false}}}");
  await f.run('pollUpdate()');
  assert.equal(f.run('JSON.stringify(requests)'), '[{"type":"update_status"}]');
  assert.match(f.nodes.get('update-status').textContent, /prepared.*Installation unavailable/i);
  assert.equal(f.nodes.get('update-prepare').disabled, true);
  for (let i = 0; i < 25; i++) await f.run('pollUpdate()');
  assert.equal(f.run('requests.length'), 1);
  const html = await readFile(new URL('../../desktop/src/Workspace.tsx', import.meta.url), 'utf8');
  assert.match(html, /id="update-prepare" disabled/);
  assert.doesNotMatch(html, /id="update-install"/);
});

test("M78 prepare cancellation deduplicates and polls until cleanup completes", async () => {
  const f = await renderer();
  f.run("updateStatus={state:'preparing',canCancel:true};globalThis.requests=[];window.dragons.request=r=>{requests.push(r);return new Promise(resolve=>{globalThis.finish=resolve})};updateControls()");
  const pending = f.run("$('update-cancel').onclick()");
  await f.run("$('update-cancel').onclick()");
  assert.equal(f.run('JSON.stringify(requests)'), '[{"type":"update_cancel"}]');
  f.run("finish({ok:true,value:{state:'cancelled',canCheck:false,canPrepare:false,canCancel:false}})"); await pending;
  assert.match(f.nodes.get('update-status').textContent, /cleanup/i);
  f.run("updatePoll=19;window.dragons.request=async r=>{requests.push(r);return {ok:true,value:{state:'cancelled',canCheck:true,canPrepare:true,canCancel:false}}}");
  await f.run('pollUpdate()');
  assert.equal(f.run('requests.length'), 2);
  assert.equal(f.nodes.get('update-prepare').disabled, false);
  assert.doesNotMatch(f.nodes.get('update-status').textContent, /cleanup/i);
  for (let i = 0; i < 25; i++) await f.run('pollUpdate()');
  assert.equal(f.run('requests.length'), 2);
});

test("desktop model picker isolates provider drafts and only requests discovery metadata", async () => {
  const f = await renderer();
  f.run("connectedProviderIds=new Set(['one','two'])");
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:[]}};providers=[{id:'one',defaultModel:'a',modelCatalogue:['a','vendor/b','bad id']},{id:'two',defaultModel:'z'}];$('provider').value='one';$('provider').onchange();");
  assert.deepEqual(Array.from(f.capture.options.model!, (n: any) => n.value), ['a', 'vendor/b']);
  f.run("$('model').value='custom/exact-ID';$('model').oninput();$('provider').value='two';$('provider').onchange();$('provider').value='one';$('provider').onchange();");
  assert.equal(f.nodes.get('model').value, 'custom/exact-ID');
  assert.equal(f.run('requests.length'), 3);
  assert.equal(f.run("requests.every(r=>r.type==='settings_models')"), true);
});

test("Desktop Kanban board renders host tasks as text and sends no model request", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:[{id:'task-id',title:'<img src=x onerror=alert(1)>',assignee:'alpha',createdBy:'beta',status:'todo',progress:0,revision:2,dependsOn:[],handoffTo:'<script>alert(1)</script>'}]}};");
  await f.run("$('kanban-refresh').onclick()");
  assert.equal(f.run('JSON.stringify(requests)'), '[{"type":"kanban_board"}]');
  assert.equal(f.nodes.get('kanban-status').textContent, '1 task · refreshed');
  const columns = f.capture.board;
  assert.match(columns[0].cards[0].title, /<img src=x/);
  assert.match(columns[0].cards[0].description, /offered to <script>alert\(1\)<\/script>/);
  f.run("receive({type:'client_disconnected',message:'Closed'})");
  await f.run("$('kanban-refresh').onclick()");
  assert.equal(f.run('requests.length'), 1);
});

test("Desktop pane selection delegates each bounded local READ once and ignores unknown panes", async () => {
  const f = await renderer();
  f.run(`globalThis.requests=[];globalThis.selected=[];
    window.dragonsPresentation={...window.dragonsPresentation,showPane:name=>selected.push(name)};
    window.dragons.request=async r=>{requests.push(r);return {ok:true,value:r.type==='profile_list'?{current:'default',names:['default']}:r.type==='git_status'?{entries:[],truncated:false}:r.type==='workspace_list'?{path:'',entries:[],truncated:false}:[]}};
    for(const name of ['invalid','files','board','memory','automation','skills','providers','mcp','tasks','profiles','sessions','branch','git','files'])
      window.dispatchEvent({type:'dragons:navigate-pane',detail:name,preventDefault(){}});
  `);
  await settled();
  assert.deepEqual(JSON.parse(f.run("JSON.stringify(selected)")), ["files","board","memory","automation","skills","providers","mcp","tasks","profiles","sessions","branch","git","files"]);
  assert.deepEqual(JSON.parse(f.run("JSON.stringify(requests.map(r=>r.type))")), ["workspace_list","memory_list","automation_list","skill_list","mcp_status","background","profile_list","session_list","git_branches","git_worktrees","git_status","workspace_list"]);
});

test("Desktop Memory pane shows scoped metadata only and drops stale replies", async () => {
  const f = await renderer();
  const entry = { id: '00000000-0000-4000-8000-000000000001', scope: 'PROJECT', createdAt: '2027-01-01T00:00:00.000Z',
    body: 'private note', workspaceId: 'private-id', workingDirectory: '/private/path' };
  f.run(`globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:[${JSON.stringify(entry)}]}};selectPane('memory')`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.run('JSON.stringify(requests)'), '[{"type":"memory_list"}]');
  assert.equal(f.capture.lists["memory-list"]!.length, 1);
  assert.match(JSON.stringify(f.capture.lists["memory-list"]![0]), /PROJECT.*2027/);
  assert.doesNotMatch(JSON.stringify(f.capture.lists["memory-list"]![0]), /private/);
  f.run("globalThis.lateMemory=undefined;window.dragons.request=()=>new Promise(resolve=>{lateMemory=resolve});$('memory-refresh').onclick()");
  f.run("window.dragons.request=async()=>({ok:true,value:[]});$('memory-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  f.run(`lateMemory({ok:true,value:[${JSON.stringify(entry)}]})`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["memory-list"]!.length, 0);
  f.run("window.dragons.request=async()=>({ok:true,value:[{id:'../escape',scope:'USER',createdAt:'2027-01-01T00:00:00.000Z'}]});$('memory-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(f.nodes.get('memory-status').textContent, /unavailable/);
  f.run("window.dragons.request=async()=>({ok:true,value:Array.from({length:101},(_,i)=>({id:'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),scope:'USER',createdAt:'2027-01-01T00:00:00.000Z'}))});$('memory-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["memory-list"]!.length, 0);
  f.run("receive({type:'client_disconnected',message:'Closed'});$('memory-refresh').onclick()");
  assert.equal(f.nodes.get('memory-refresh').disabled, true);
});

test("Desktop Automation pane lists only bounded cron metadata and drops stale replies", async () => {
  const f = await renderer();
  const task = { id: '00000000-0000-4000-8000-000000000001', state: 'active', kind: 'cron', nextRunAt: '2027-01-01T00:00:00.000Z', prompt: 'private prompt', workingDirectory: '/private/path', expression: 'private expression' };
  f.run(`globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:[${JSON.stringify(task)}]}};selectPane('automation')`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.run('JSON.stringify(requests)'), '[{"type":"automation_list"}]');
  assert.equal(f.capture.lists["automation-list"]!.length, 1);
  assert.match(JSON.stringify(f.capture.lists["automation-list"]![0]), /active.*cron.*2027/);
  assert.doesNotMatch(JSON.stringify(f.capture.lists["automation-list"]![0]), /private/);
  f.run("globalThis.lateAutomation=undefined;window.dragons.request=()=>new Promise(resolve=>{lateAutomation=resolve});$('automation-refresh').onclick()");
  f.run("window.dragons.request=async()=>({ok:true,value:[]});$('automation-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  f.run(`lateAutomation({ok:true,value:[${JSON.stringify(task)}]})`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["automation-list"]!.length, 0);
  f.run("window.dragons.request=async()=>({ok:true,value:[{id:'../escape',state:'active',kind:'once'}]});$('automation-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(f.nodes.get('automation-status').textContent, /unavailable/);
  f.run("window.dragons.request=async()=>({ok:true,value:Array.from({length:101},(_,i)=>({id:'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),state:'active',kind:'cron'}))});$('automation-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["automation-list"]!.length, 0);
  f.run("receive({type:'client_disconnected',message:'Closed'});$('automation-refresh').onclick()");
  assert.equal(f.nodes.get('automation-refresh').disabled, true);
});

test("Desktop Skills pane shows IDs and scopes only, rejects invalid and stale replies", async () => {
  const f = await renderer();
  const skill = { id: 'read-health', scope: 'PROJECT', body: 'private body', description: 'private description', location: '/private/path' };
  f.run(`globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:[${JSON.stringify(skill)}]}};selectPane('skills')`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.run('JSON.stringify(requests)'), '[{"type":"skill_list"}]');
  assert.equal(f.capture.lists["skills-list"]!.length, 1);
  assert.match(JSON.stringify(f.capture.lists["skills-list"]![0]), /read-health.*PROJECT/);
  assert.doesNotMatch(JSON.stringify(f.capture.lists["skills-list"]![0]), /private/);
  f.run("globalThis.lateSkills=undefined;window.dragons.request=()=>new Promise(resolve=>{lateSkills=resolve});$('skills-refresh').onclick()");
  f.run("window.dragons.request=async()=>({ok:true,value:[]});$('skills-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  f.run(`lateSkills({ok:true,value:[${JSON.stringify(skill)}]})`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["skills-list"]!.length, 0);
  f.run("window.dragons.request=async()=>({ok:true,value:[{id:'../escape',scope:'USER'}]});$('skills-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(f.nodes.get('skills-status').textContent, /unavailable/);
  f.run("window.dragons.request=async()=>({ok:true,value:Array.from({length:101},(_,i)=>({id:'skill-'+i,scope:'USER'}))});$('skills-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["skills-list"]!.length, 0);
  assert.match(f.nodes.get('skills-status').textContent, /unavailable/);
  f.run("receive({type:'client_disconnected',message:'Closed'});$('skills-refresh').onclick()");
  assert.equal(f.nodes.get('skills-refresh').disabled, true);
});

test("Desktop Providers pane shows bounded metadata and only selects for a future session", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:[]}};providers=[{id:'fixture',label:'<script>private</script>',defaultModel:'model-1',credentialRequirement:'api-key',token:'do not render',capabilities:{}}];const option=document.createElement('option');option.value='fixture';$('provider').append(option);selectPane('providers')");
  assert.equal(f.run('requests.length'), 0);
  assert.equal(f.capture.lists["providers-list"]!.length, 1);
  const item = f.capture.lists["providers-list"]![0];
  assert.match(item.description, /<script>private<\/script>.*fixture.*model-1.*API key/);
  assert.doesNotMatch(item.description, /do not render/);
  item.activate();
  assert.equal(f.nodes.get('provider').value, 'fixture');
  assert.equal(f.nodes.get('model').value, 'model-1');
  assert.equal(f.run('session.provider'), 'fixture');
  assert.equal(f.run('JSON.stringify(requests)'), '[{"type":"settings_models","provider":"fixture"}]');
  f.run("providers=Array.from({length:101},(_,i)=>({id:`provider-${i}`,label:'Provider',defaultModel:'model',credentialRequirement:'none'}));connectedProviderIds=new Set(providers.map(p=>p.id));selectPane('providers')");
  assert.equal(f.capture.lists["providers-list"]!.length, 100);
  assert.match(f.nodes.get('providers-status').textContent, /limited to 100/);
  f.run("busy=true;controls()");
  assert.equal(f.capture.providersDisabled, true);
  f.run("receive({type:'client_disconnected',message:'Closed'})");
  assert.equal(f.capture.lists["providers-list"]!.length, 0);
});

test("Desktop MCP pane displays only bounded server status and drops stale replies", async () => {
  const f = await renderer();
  const status = { id: 'fixture', state: 'connected', transport: 'stdio', toolCount: 2, url: 'private-url', error: 'private-error' };
  f.run(`globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:[${JSON.stringify(status)}]}};selectPane('mcp')`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.run('JSON.stringify(requests)'), '[{"type":"mcp_status"}]');
  assert.equal(f.capture.lists["mcp-list"]!.length, 1);
  assert.match(JSON.stringify(f.capture.lists["mcp-list"]![0]), /fixture.*connected.*2 tools/);
  assert.doesNotMatch(JSON.stringify(f.capture.lists["mcp-list"]![0]), /private/);
  f.run("globalThis.lateMcp=undefined;window.dragons.request=()=>new Promise(resolve=>{lateMcp=resolve});$('mcp-refresh').onclick()");
  f.run("window.dragons.request=async()=>({ok:true,value:[]});$('mcp-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  f.run(`lateMcp({ok:true,value:[${JSON.stringify(status)}]})`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["mcp-list"]!.length, 0);
  f.run("receive({type:'client_disconnected',message:'Closed'});$('mcp-refresh').onclick()");
  assert.equal(f.nodes.get('mcp-refresh').disabled, true);
});

test("Desktop Tasks pane shows owned background task status only and discards stale or foreign replies", async () => {
  const f = await renderer();
  const task = {id:'00000000-0000-4000-8000-000000000001',sessionId:'session',state:'running',createdAt:'2026-10-21T00:00:00.000Z',report:'do not display private report',error:'do not display private error'};
  f.run(`globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:[${JSON.stringify(task)}]}};selectPane('tasks')`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.run('JSON.stringify(requests)'), '[{"type":"background"}]');
  assert.equal(f.capture.lists["tasks-list"]!.length, 1);
  assert.match(JSON.stringify(f.capture.lists["tasks-list"]![0]), /running/);
  assert.doesNotMatch(JSON.stringify(f.capture.lists["tasks-list"]![0]), /private/);
  f.run("globalThis.lateTasks=undefined;window.dragons.request=()=>new Promise(resolve=>{lateTasks=resolve});$('tasks-refresh').onclick()");
  f.run("window.dragons.request=async()=>({ok:true,value:[]});$('tasks-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  f.run(`lateTasks({ok:true,value:[${JSON.stringify(task)}]})`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["tasks-list"]!.length, 0);
  f.run(`window.dragons.request=async()=>({ok:true,value:[{...${JSON.stringify(task)},sessionId:'foreign'}]});$('tasks-refresh').onclick()`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["tasks-list"]!.length, 0);
  assert.match(f.nodes.get('tasks-status').textContent, /unavailable/);
  f.run("session=undefined;$('tasks-refresh').onclick()");
  assert.match(f.nodes.get('tasks-status').textContent, /Create or resume/);
  f.run("receive({type:'client_disconnected',message:'Closed'});$('tasks-refresh').onclick()");
  assert.equal(f.nodes.get('tasks-refresh').disabled, true);
});

test("Desktop Profiles pane lists bounded host names and explicitly selects via the existing restart path", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:r.type==='profile_list'?{current:'default',names:['default','work']}:{kind:'restart',text:'Restart Dragons Desktop to continue.'}}}");
  f.run("selectPane('profiles')");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["profiles-list"]!.length, 2);
  assert.equal(f.capture.lists["profiles-list"]![0].disabled, true);
  assert.equal(f.run('JSON.stringify(requests)'), '[{"type":"profile_list"}]');
  await f.capture.lists["profiles-list"]![1].activate();
  assert.equal(f.run('JSON.stringify(requests)'), '[{"type":"profile_list"},{"type":"slash","content":"/profile select work"}]');
  assert.equal(f.run('stopped'), true);
  assert.match(f.nodes.get('profiles-status').textContent, /Restart/);
  assert.equal(f.nodes.get('profiles-refresh').disabled, true);
  const other = await renderer();
  other.run("window.dragons.request=async()=>({ok:true,value:{current:'default',names:['default','../unsafe']}});selectPane('profiles')");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(other.capture.lists["profiles-list"]!.length, 0);
  assert.match(other.nodes.get('profiles-status').textContent, /unavailable/);
  other.run("globalThis.lateProfiles=undefined;window.dragons.request=()=>new Promise(resolve=>{lateProfiles=resolve});$('profiles-refresh').onclick()");
  other.run("window.dragons.request=async()=>({ok:true,value:{current:'default',names:['default']}});$('profiles-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  other.run("lateProfiles({ok:true,value:{current:'default',names:['default','work']}})");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(other.capture.lists["profiles-list"]!.length, 1);
});

test("profile picker keeps drafts without requesting a switch and locks new input during a committed switch", async () => {
  const f = await renderer();
  f.run(`globalThis.switches=0;globalThis.dirty=false;globalThis.finish=undefined;
    window.addEventListener('dragons:check-profile-draft',e=>{if(dirty)e.preventDefault()});
    window.dragons.request=async r=>{if(r.type==='profile_list')return {ok:true,value:{current:'default',names:['default','work']}};
      switches++;return new Promise(resolve=>{finish=()=>resolve({ok:false,error:{message:'unavailable'}})})};`);
  await f.run("refreshProfiles()");
  const select = f.capture.lists["profiles-list"]![1];
  f.nodes.get("prompt").value = "keep"; await select.activate();
  assert.equal(f.nodes.get("prompt").value, "keep"); assert.equal(f.run("switches"), 0);
  f.nodes.get("prompt").value = ""; f.run("dirty=true"); await select.activate();
  assert.equal(f.run("switches"), 0); assert.match(f.nodes.get("profiles-status").textContent, /not switched/);
  f.run("dirty=false"); const pending = select.activate();
  assert.equal(f.nodes.get("root").inert, true); assert.equal(f.run("switches"), 1);
  f.run("finish()"); await pending;
  assert.equal(f.nodes.get("root").inert, false); assert.equal(f.run("stopped"), false);
});

test("Desktop Sessions pane uses local discovery, resumes explicitly and drops stale results", async () => {
  const f = await renderer();
  const id = '00000000-0000-4000-8000-000000000001';
  f.run(`globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:r.type==='session_list'
    ? [{id:'${id}',provider:'local',updatedAt:'2026-10-21T00:00:00.000Z'}]
    : r.type==='resume'?{id:r.sessionId,provider:'local',model:'fixture'}:r.type==='background'?[]:{}}}`);
  f.run("selectPane('sessions')");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["sessions-list"]!.length, 1);
  assert.equal(f.run('JSON.stringify(requests)'), '[{"type":"session_list"}]');
  f.capture.lists["sessions-list"]![0].activate();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.nodes.get('resume-id').value, id);
  assert.equal(f.run('requests.filter(r=>r.type===\'resume\').length'), 1);
  assert.match(f.nodes.get('session').textContent, new RegExp(id));
  f.run("globalThis.lateSessions=undefined;window.dragons.request=()=>new Promise(resolve=>{lateSessions=resolve});$('sessions-refresh').onclick()");
  f.run("window.dragons.request=async()=>({ok:true,value:[]});$('sessions-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  f.run(`lateSessions({ok:true,value:[{id:'${id}',provider:'local',updatedAt:'2026-10-21T00:00:00.000Z'}]})`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["sessions-list"]!.length, 0);
  f.run("window.dragons.request=async()=>({ok:true,value:[{id:'bad-id',provider:'local',updatedAt:'2026-10-21T00:00:00.000Z'}]});$('sessions-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["sessions-list"]!.length, 0);
  assert.match(f.nodes.get('sessions-status').textContent, /unavailable/);
  f.run("receive({type:'client_disconnected',message:'Closed'})");
  f.run("$('sessions-refresh').onclick()");
  assert.equal(f.nodes.get('sessions-refresh').disabled, true);
});

test("Desktop Git pane shows bounded text metadata and rejects stale or malformed replies", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:{entries:[{path:'<img src=x>',status:' M'}],truncated:false}}}");
  f.run("selectPane('git')");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.run("JSON.stringify(requests)"), '[{"type":"git_status"}]');
  assert.equal(f.capture.lists["git-list"]![0].text, ' M <img src=x>');
  assert.equal(f.capture.lists["git-list"]![0].title, "<img src=x>");
  f.run("globalThis.late=undefined;window.dragons.request=()=>new Promise(resolve=>{late=resolve});$('git-refresh').onclick()");
  f.run("window.dragons.request=async()=>({ok:true,value:{entries:[],truncated:false}});$('git-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  f.run("late({ok:true,value:{entries:[{path:'stale',status:'??'}],truncated:false}})");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["git-list"]!.length, 0);
  f.run("window.dragons.request=async()=>({ok:true,value:{entries:[{path:'unexpected',status:'bad'}],truncated:false}});$('git-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["git-list"]!.length, 0);
  assert.match(f.nodes.get("git-status").textContent, /unavailable/);
  f.run("receive({type:'client_disconnected',message:'Closed'})");
  assert.equal(f.nodes.get("git-refresh").disabled, true);
});

test("Desktop Git diff selects only tracked changes, renders inert text and discards late previews", async () => {
  const f = await renderer();
  f.run(`globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:r.type==='git_status'
    ? {entries:[{path:'tracked.txt',status:' M'},{path:'untracked.txt',status:'??'}],truncated:false}
    : {path:r.path,diff:'<script>alert(1)</script>'}}}`);
  f.run("selectPane('git')");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["git-list"]![1].disabled, true);
  assert.equal(f.capture.lists["git-list"]![1].activate, undefined);
  f.capture.lists["git-list"]![0].activate();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.run("JSON.stringify(requests)"), '[{"type":"git_status"},{"type":"git_diff","path":"tracked.txt"}]');
  assert.equal(f.capture.diff, '<script>alert(1)</script>');
  f.run("globalThis.lateDiff=undefined;window.dragons.request=r=>r.type==='git_diff'?new Promise(resolve=>{lateDiff=resolve}):Promise.resolve({ok:true,value:{entries:[],truncated:false}})");
  f.capture.lists["git-list"]![0].activate();
  f.run("$('git-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  f.run("lateDiff({ok:true,value:{path:'tracked.txt',diff:'stale'}})");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.diff, '');
  assert.equal(f.capture.lists["git-list"]!.length, 0);
});

test("Desktop worktree listing renders inert names and ignores stale or malformed replies", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:{names:['fixture'],truncated:false}}};$('git-worktrees-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.run("JSON.stringify(requests)"), '[{"type":"git_worktrees"}]');
  assert.equal(f.capture.lists["git-worktrees-list"]![0].text, 'fixture');
  f.run("globalThis.lateTree=undefined;window.dragons.request=()=>new Promise(resolve=>{lateTree=resolve});$('git-worktrees-refresh').onclick()");
  f.run("window.dragons.request=async()=>({ok:true,value:{names:[],truncated:false}});$('git-worktrees-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  f.run("lateTree({ok:true,value:{names:['stale'],truncated:false}})");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["git-worktrees-list"]!.length, 0);
  f.run("window.dragons.request=async()=>({ok:true,value:{names:['../bad'],truncated:false}});$('git-worktrees-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(f.nodes.get("git-worktrees-status").textContent, /unavailable/);
  f.run("receive({type:'client_disconnected',message:'Closed'})");
  assert.equal(f.capture.lists["git-worktrees-list"]!.length, 0);
  assert.equal(f.nodes.get("git-worktrees-refresh").disabled, true);
});

test("Desktop branches use bounded READ metadata and discard stale or disconnected replies", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:{entries:[{name:'main',current:true}],truncated:false,detached:false}}};$('git-branches-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.run("JSON.stringify(requests)"), '[{"type":"git_branches"}]');
  assert.equal(f.capture.lists["git-branches-list"]![0].badge, "current");
  f.run("globalThis.lateBranches=undefined;window.dragons.request=()=>new Promise(resolve=>{lateBranches=resolve});$('git-branches-refresh').onclick()");
  f.run("window.dragons.request=async()=>({ok:true,value:{entries:[],truncated:false,detached:true}});$('git-branches-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  f.run("lateBranches({ok:true,value:{entries:[{name:'stale',current:true}],truncated:false,detached:false}})");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.lists["git-branches-list"]!.length, 0);
  assert.match(f.nodes.get("git-branches-status").textContent, /Detached HEAD/);
  f.run("window.dragons.request=async()=>({ok:true,value:{entries:[{name:'<script>',current:true}],truncated:false,detached:false}});$('git-branches-refresh').onclick()");
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(f.nodes.get("git-branches-status").textContent, /unavailable/);
  f.run("receive({type:'client_disconnected',message:'Closed'})");
  assert.equal(f.capture.lists["git-branches-list"]!.length, 0);
  assert.equal(f.nodes.get("git-branches-refresh").disabled, true);
});

test("Desktop file pane uses READ-only requests, text rendering and bounded previews", async () => {
  const f = await renderer();
  f.run(`globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:r.type==='workspace_list'
    ? {path:r.path,entries:[{name:'<img onerror=alert(1)>',path:'note.txt',kind:'file'}],truncated:false}
    : {path:r.path,mimeType:'text/plain',bytes:6,preview:'<script>alert(1)</script>'}}}`);
  await f.run("selectPane('files')");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.capture.pane, "files");
  assert.equal(f.run("JSON.stringify(requests)"), '[{"type":"workspace_list","path":""}]');
  assert.match(f.capture.lists["files-list"]![0].text, /<img onerror/);
  await f.capture.lists["files-list"]![0].activate();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.run("JSON.stringify(requests[1])"), '{"type":"workspace_preview","path":"note.txt"}');
  assert.equal(f.capture.preview?.text ?? "", '<script>alert(1)</script>');
  f.run("globalThis.visiblePane='files';window.dragonsPresentation={showPane(name){visiblePane=name}}");
  f.run("selectPane('tools')");
  assert.equal(f.run("visiblePane"), null);
});

test("Desktop Files inserts only a validated small text reference into the draft without sending", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:{path:r.path,mimeType:'text/plain',bytes:6,preview:'sample'}}}");
  await f.run("previewFile('notes/readme.txt')");
  assert.equal(f.nodes.get('context-file').disabled, false);
  f.nodes.get('prompt').value = 'Review this.';
  f.nodes.get('context-file').onclick();
  assert.equal(f.nodes.get('prompt').value, '@file(notes/readme.txt) Review this.');
  assert.equal(f.run('requests.some(r=>r.type==="send")'), false);
  for (const invalid of [
    { path: 'notes/a) @url(https://example.com/).txt', mimeType: 'text/plain', bytes: 6, preview: 'sample' },
    { path: 'notes/big.txt', mimeType: 'text/plain', bytes: 16385, preview: 'sample' },
    { path: 'notes/report.pdf', mimeType: 'application/pdf', bytes: 6, preview: 'sample' },
  ]) {
    f.run(`window.dragons.request=async()=>({ok:true,value:${JSON.stringify(invalid)}})`);
    await f.run(`previewFile(${JSON.stringify(invalid.path)})`);
    assert.equal(f.nodes.get('context-file').disabled, true);
  }
  f.run("window.dragons.request=async r=>({ok:true,value:{path:r.path,mimeType:'text/plain',bytes:6,preview:'sample'}})");
  await f.run("previewFile('notes/readme.txt')");
  f.nodes.get('prompt').value = '/help';
  f.nodes.get('context-file').onclick();
  assert.equal(f.nodes.get('prompt').value, '/help');
  await f.run("browseFiles('')");
  assert.equal(f.nodes.get('context-file').disabled, true);
  assert.equal(f.nodes.get('prompt').value, '/help');
  await f.run("previewFile('notes/readme.txt')");
  f.nodes.get('prompt').value = 'New draft';
  f.nodes.get('context-file').onclick();
  await f.run("useSession({id:'other',provider:'fixture',model:'fixture'})");
  assert.equal(f.nodes.get('prompt').value, '');
  assert.equal(f.nodes.get('context-file').disabled, true);
});

test("Desktop native file picker re-previews local files, never sends, and ignores stale or hostile picks", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:r.type==='workspace_pick'?{path:'notes/readme.txt',privatePath:'/outside'}:{path:r.path,mimeType:'text/plain',bytes:6,preview:'sample'}}}");
  await f.nodes.get('files-pick').onclick();
  assert.equal(f.run('JSON.stringify(requests)'), '[{"type":"workspace_pick"},{"type":"workspace_preview","path":"notes/readme.txt"}]');
  assert.equal(f.capture.preview?.text ?? "", 'sample');
  assert.equal(f.nodes.get('context-file').disabled, false);
  assert.equal(f.run('requests.some(r=>r.type==="send")'), false);
  f.run("window.dragons.request=async r=>{requests.push(r);return {ok:true,value:null}}");
  await f.nodes.get('files-pick').onclick();
  assert.equal(f.nodes.get('context-file').disabled, true);
  assert.match(f.nodes.get('preview-status').textContent, /cancelled/);
  f.run("window.dragons.request=async r=>{requests.push(r);return {ok:true,value:{path:'../outside.txt'}}}");
  await f.nodes.get('files-pick').onclick();
  assert.equal(f.run("requests.filter(r=>r.type==='workspace_preview').length"), 1);
  f.run("window.dragons.request=()=>new Promise(resolve=>{globalThis.finishPick=resolve})");
  const pending = f.nodes.get('files-pick').onclick();
  f.run("session={id:'other',provider:'fixture',model:'fixture'};filesVersion++;controls();finishPick({ok:true,value:{path:'notes/readme.txt'}})");
  await pending;
  assert.equal(f.run("requests.filter(r=>r.type==='workspace_preview').length"), 1);
  assert.equal(f.nodes.get('context-file').disabled, true);
});

test("Desktop Files inserts only validated PNG/JPEG image references and never sends on selection", async () => {
  const f = await renderer();
  const imageBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLytQAAAABJRU5ErkJggg==';
  f.run(`globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:{path:r.path,mimeType:'image/png',bytes:70,imageBase64:${JSON.stringify(imageBase64)}}}}`);
  await f.run("previewFile('images/tiny.png')");
  assert.equal(f.nodes.get('context-file').disabled, false);
  assert.match(f.nodes.get('context-file').textContent, /image/);
  f.nodes.get('prompt').value = 'Describe.';
  f.nodes.get('context-file').onclick();
  assert.equal(f.nodes.get('prompt').value, '@image(images/tiny.png) Describe.');
  assert.equal(f.run('requests.some(r=>r.type==="send")'), false);
  f.run("window.dragons.request=async r=>({ok:true,value:{path:r.path,mimeType:'image/jpeg',bytes:4,imageBase64:'/9j/2Q=='}})");
  await f.run("previewFile('images/tiny.jpeg')");
  assert.equal(f.nodes.get('context-file').disabled, false);
  f.nodes.get('prompt').value = 'Describe JPEG.';
  f.nodes.get('context-file').onclick();
  assert.equal(f.nodes.get('prompt').value, '@image(images/tiny.jpeg) Describe JPEG.');
  for (const invalid of [
    { path: 'images/tiny.svg', mimeType: 'image/png', bytes: 70, imageBase64 },
    { path: 'images/a) @url(https://example.org/).png', mimeType: 'image/png', bytes: 70, imageBase64 },
    { path: 'images/tiny.png', mimeType: 'image/png', bytes: 262145, imageBase64 },
    { path: 'images/tiny.png', mimeType: 'image/png', bytes: 70, imageBase64: 'not-a-valid-image' },
  ]) {
    f.run(`window.dragons.request=async()=>({ok:true,value:${JSON.stringify(invalid)}})`);
    await f.run(`previewFile(${JSON.stringify(invalid.path)})`);
    assert.equal(f.nodes.get('context-file').disabled, true);
  }
  assert.equal(f.nodes.get('prompt').value, '@image(images/tiny.jpeg) Describe JPEG.');
});

test("Desktop internal Files drag-drop revalidates before inserting context and ignores external payloads", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:r.type==='workspace_list'?{path:'',entries:[{name:'note.txt',path:'note.txt',kind:'file'},{name:'report.pdf',path:'report.pdf',kind:'file'}]}:{path:r.path,mimeType:r.path.endsWith('.pdf')?'application/pdf':'text/plain',bytes:6,preview:'sample'}}}");
  await f.run("browseFiles('')");
  f.nodes.get('prompt').value = 'Review.';
  const external = { prevented: false, dataTransfer: { types: ['Files'], getData: () => 'outside.txt' }, preventDefault() { this.prevented = true; } };
  await f.nodes.get('composer').ondrop(external);
  assert.equal(external.prevented, true);
  assert.equal(f.nodes.get('prompt').value, 'Review.');
  assert.equal(f.run("requests.filter(r=>r.type==='workspace_preview').length"), 0);
  const entry = f.capture.lists["files-list"]![0];
  assert.equal(typeof entry.dragStart, 'function');
  const payload: Record<string, string> = {};
  const dataTransfer = { types: ['application/x-dragons-workspace'], setData(key: string, value: string) { payload[key] = value; }, getData(key: string) { return payload[key]; } };
  entry.dragStart({ dataTransfer });
  assert.ok(!JSON.stringify(payload).includes('note.txt'));
  await f.nodes.get('composer').ondrop({ dataTransfer, preventDefault() {} });
  assert.equal(f.run("JSON.stringify(requests.filter(r=>r.type==='workspace_preview'))"), '[{"type":"workspace_preview","path":"note.txt"}]');
  assert.equal(f.nodes.get('prompt').value, '@file(note.txt) Review.');
  assert.equal(f.run("requests.some(r=>r.type==='send')"), false);
  const unsupported = f.capture.lists["files-list"]![1];
  unsupported.dragStart({ dataTransfer });
  await f.nodes.get('composer').ondrop({ dataTransfer, preventDefault() {} });
  assert.equal(f.nodes.get('prompt').value, '@file(note.txt) Review.');
});

test("Desktop file drop cannot insert a late preview into a new session", async () => {
  const f = await renderer();
  f.run("window.dragons.request=async r=>({ok:true,value:r.type==='workspace_list'?{path:'',entries:[{name:'note.txt',path:'note.txt',kind:'file'}]}:[]})");
  await f.run("browseFiles('')");
  const dataTransfer = { types: ['application/x-dragons-workspace'], setData() {}, getData: () => '1' };
  f.capture.lists["files-list"]![0].dragStart({ dataTransfer });
  f.run("window.dragons.request=r=>r.type==='workspace_preview'?new Promise(resolve=>{globalThis.resolvePreview=resolve}):Promise.resolve({ok:true,value:r.type==='status'?{}:[]})");
  const pending = f.nodes.get('composer').ondrop({ dataTransfer, preventDefault() {} });
  await f.run("useSession({id:'other',provider:'fixture',model:'fixture'})");
  f.run("resolvePreview({ok:true,value:{path:'note.txt',mimeType:'text/plain',bytes:6,preview:'sample'}})");
  await pending;
  assert.equal(f.nodes.get('prompt').value, '');
  assert.equal(f.nodes.get('context-file').disabled, true);
});

test("Desktop run failure remains visible after automatic status and background refresh", async () => {
  const f = await renderer();
  f.run("mayControl=true;runId='run';window.dragons.request=async r=>({ok:true,value:r.type==='status'?{activeRunId:undefined}:[]})");
  f.run("receive({type:'run_failed',sessionId:'session',runId:'run',message:'Inline context: reference 1 (file) failed.'})");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.nodes.get('error').textContent, 'Inline context: reference 1 (file) failed.');
});

test("Desktop file pane drops stale replies and clears failed previews", async () => {
  const f = await renderer();
  f.run("globalThis.finish=undefined;window.dragons.request=r=>new Promise(resolve=>{finish=resolve})");
  const stale = f.run("browseFiles('old')");
  f.run("window.dragons.request=async r=>({ok:true,value:{path:r.path,entries:[],truncated:false}})");
  await f.run("browseFiles('new')");
  f.run("finish({ok:true,value:{path:'old',entries:[{name:'stale',path:'stale',kind:'file'}]}})");
  await stale;
  assert.equal(f.nodes.get("files-path").textContent, "/new");
  assert.equal(f.capture.lists["files-list"]!.length, 0);
  f.run("window.dragons.request=async()=>({ok:false,error:{message:'private error'}})");
  await f.run("previewFile('new/secret.txt')");
  assert.equal(f.capture.preview?.text ?? "", "");
  assert.equal(f.nodes.get("preview-status").textContent, "Preview unavailable.");
});

test("Desktop Files shows bounded image data only and clears previews on navigation or disconnect", async () => {
  const html = await readFile(new URL("../../desktop/index.html", import.meta.url), "utf8");
  assert.match(html, /img-src data:/);
  const f = await renderer();
  const imageBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLytQAAAABJRU5ErkJggg==';
  const image = { path: 'tiny.png', mimeType: 'image/png', bytes: 70, imageBase64 };
  f.run(`window.dragons.request=async()=>({ok:true,value:${JSON.stringify(image)}})`);
  await f.run("previewFile('tiny.png')");
  assert.equal(f.capture.preview?.image ?? "", `data:image/png;base64,${imageBase64}`);
  assert.equal(!f.capture.preview?.image, false);
  assert.equal(f.capture.preview?.text ?? "", '');
  f.run("window.dragons.request=async r=>({ok:true,value:{path:r.path,entries:[],truncated:false}})");
  await f.run("browseFiles('')");
  assert.equal(f.capture.preview?.image ?? "", '');
  assert.equal(!f.capture.preview?.image, true);
  for (const invalid of [
    { ...image, mimeType: 'image/svg+xml' },
    { ...image, imageBase64: 'data:text/html;base64,YWJjZA==' },
    { ...image, bytes: 300000 },
  ]) {
    f.run(`window.dragons.request=async()=>({ok:true,value:${JSON.stringify(invalid)}})`);
    await f.run("previewFile('tiny.png')");
    assert.equal(!f.capture.preview?.image, true);
    assert.equal(f.capture.preview?.image ?? "", '');
  }
  f.run("globalThis.lateImage=undefined;window.dragons.request=()=>new Promise(resolve=>{lateImage=resolve})");
  const pending = f.run("previewFile('tiny.png')");
  f.run("receive({type:'client_disconnected',message:'Closed'})");
  f.run(`lateImage({ok:true,value:${JSON.stringify(image)}})`);
  await pending;
  assert.equal(f.capture.preview?.image ?? "", '');
  assert.equal(!f.capture.preview?.image, true);
});

test("Desktop Files renders PDF extraction as inert text without embedding a PDF", async () => {
  const f = await renderer();
  f.run("window.dragons.request=async()=>({ok:true,value:{path:'report.pdf',mimeType:'application/pdf',bytes:570,preview:'<script>unsafe</script> Hello PDF'}})");
  await f.run("previewFile('report.pdf')");
  assert.equal(f.capture.preview?.text ?? "", '<script>unsafe</script> Hello PDF');
  assert.equal(f.capture.preview?.image ?? "", '');
  assert.equal(!f.capture.preview?.image, true);
});

test("Desktop attachment cards are bounded, inert, session-scoped and use only local preview", async () => {
  const f = await renderer();
  const emit = (output: string, overrides: Record<string, unknown> = {}) => f.run(`receive(${JSON.stringify({
    type: 'tool_activity', sessionId: 'session', runId: 'run', phase: 'completed',
    toolName: 'attach_file', operation: 'READ', ok: true, output, ...overrides,
  })})`);
  f.run("runId='run';globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:r.type==='workspace_list'?{path:r.path,entries:[],truncated:false}:{path:r.path,mimeType:'text/plain',bytes:4,preview:'safe'}}}");
  emit('Local attachment: docs/report.txt (4 bytes, text/plain).');
  assert.equal(f.run("attachedFiles.size"), 1);
  const card = f.run("attachedFiles.get('attachment-1')");
  assert.match(card.path, /docs\/report\.txt/);
  await f.run("attachmentAction('attachment-1', 'open')");
  assert.equal(f.run('JSON.stringify(requests)'), '[{"type":"workspace_list","path":"docs"},{"type":"workspace_preview","path":"docs/report.txt"}]');
  assert.equal(f.capture.pane, "files");
  for (const invalid of [
    { output: 'Local attachment: ../private.txt (4 bytes, text/plain).' },
    { output: 'Local attachment: docs/[REDACTED].txt (4 bytes, text/plain).' },
    { output: 'Local attachment: docs/report.txt (4 bytes, text/plain).', ok: false },
    { output: 'Local attachment: docs/report.txt (4 bytes, text/plain).', toolName: 'other' },
    { output: 'Local attachment: docs/report.txt (4 bytes, text/plain).', runId: 'old' },
  ]) emit(invalid.output, invalid);
  assert.equal(f.run("attachedFiles.size"), 1);
  for (let i = 0; i < 25; i++) emit(`Local attachment: report-${i}.txt (4 bytes, text/plain).`);
  assert.equal(f.run("attachedFiles.size"), 20);
  await f.run("useSession({id:'other',provider:'fixture',model:'fixture'})");
  assert.equal(f.run("attachedFiles.size"), 0);
  f.run("receive({type:'client_disconnected',message:'Closed'})");
  assert.equal(f.run("attachedFiles.size"), 0);
});

test("Desktop attachment preview discards a pending listing after session switch", async () => {
  const f = await renderer();
  f.run("runId='run';globalThis.resolveListing=undefined;globalThis.requests=[];window.dragons.request=r=>{requests.push(r);return r.type==='workspace_list'?new Promise(resolve=>{resolveListing=resolve}):Promise.resolve({ok:true,value:r.type==='status'?{}:[]})}");
  f.run("receive({type:'tool_activity',sessionId:'session',runId:'run',phase:'completed',toolName:'attach_file',operation:'READ',ok:true,output:'Local attachment: docs/report.txt (4 bytes, text/plain).'})");
  const pending = f.run("attachmentAction('attachment-1', 'open')");
  const switched = f.run("useSession({id:'other',provider:'fixture',model:'fixture'})");
  f.run("resolveListing({ok:true,value:{path:'docs',entries:[],truncated:false}})");
  await pending; await switched;
  assert.equal(f.run('requests.some(r=>r.type==="workspace_preview")'), false);
  assert.equal(f.run("attachedFiles.size"), 0);
  assert.equal(f.capture.lists["files-list"]!.length, 0);
});

test("Desktop Kanban refresh drops stale replies and clears stale cards on failure", async () => {
  const f = await renderer();
  f.run("globalThis.firstDone=undefined;globalThis.requests=[];window.dragons.request=r=>{requests.push(r);return requests.length===1?new Promise(resolve=>{firstDone=resolve}):Promise.resolve({ok:true,value:[]})};");
  const old = f.run("$('kanban-refresh').onclick()");
  await f.run("$('kanban-refresh').onclick()");
  f.run("firstDone({ok:true,value:[{status:'todo',title:'stale',assignee:'a',progress:0,revision:0,id:'id',dependsOn:[]}]})");
  await old;
  assert.equal(f.nodes.get('kanban-status').textContent, '0 tasks · refreshed');
  f.run("window.dragons.request=async()=>({ok:false,error:{code:'RUNTIME_ERROR',message:'Board unavailable'}})");
  await f.run("$('kanban-refresh').onclick()");
  assert.equal(f.capture.board.length, 0);
  assert.match(f.nodes.get('kanban-status').textContent, /Board unavailable/);
});

test("desktop reasoning applies only explicitly through local slash and reads host state", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:r.type==='settings_models'?{provider:'fixture',source:'live',models:[{id:'fixture',label:'Fixture',reasoningLevels:['high']}]}:{kind:'text',text:'Reasoning: high. Available: default, high.'}}};");
  await f.run('refreshReasoning()');
  assert.equal(f.nodes.get('reasoning').disabled, false);
  f.run("$('reasoning').value='high';$('reasoning').onchange()");
  assert.equal(f.run("requests.some(r=>r.content==='/reasoning high')"), false);
  await f.run("$('apply-reasoning').onclick()");
  assert.equal(f.run("requests.filter(r=>r.content==='/reasoning high').length"), 1);
  assert.match(f.nodes.get('reasoning-status').textContent, /Reasoning: high/);
  assert.equal(f.run("requests.every(r=>r.type==='settings_models'||r.type==='slash')"), true);
  f.run('busy=true;controls()');
  assert.equal(f.nodes.get('reasoning').disabled, true);
  assert.equal(f.nodes.get('apply-reasoning').disabled, true);
});

test("desktop reasoning ignores stale session metadata and unsupported models", async () => {
  const f = await renderer();
  f.run('globalThis.resolveChoices=undefined;window.dragons.request=r=>new Promise(resolve=>{resolveChoices=resolve});');
  const pending = f.run('refreshReasoning()');
  f.run("session={id:'other',provider:'two',model:'unknown'};resolveChoices({ok:true,value:[{value:'/reasoning high',description:'old'}]});");
  await pending;
  assert.equal(f.capture.options.reasoning!.length, 0);
  f.run('window.dragons.request=async()=>({ok:true,value:[]})');
  await f.run('refreshReasoning()');
  assert.equal(f.nodes.get('reasoning').disabled, true);
  assert.match(f.nodes.get('reasoning-status').textContent, /unavailable|unsupported/i);
});

test("desktop model creation preserves exact IDs and resume synchronizes picker", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return r.type==='create'?{ok:false,error:{message:'Invalid model'}}:{ok:true,value:r.type==='resume'?{id:'saved',provider:'two',model:'custom/saved'}:r.type==='status'?{}:[]}};$('provider').value='one';$('model').value=' custom/id ';");
  f.run("$('model').oninput()");
  await f.run("$('create').onclick()");
  assert.equal(f.run('requests[0].model'), ' custom/id ');
  assert.match(f.nodes.get('error').textContent, /Invalid model/);
  await f.run("$('resume').onclick()");
  assert.equal(f.nodes.get('provider').value, 'two');
  assert.equal(f.nodes.get('model').value, 'custom/saved');
  assert.equal(f.run("requests.some(r=>r.type==='send'||r.content?.startsWith('/login'))"), false);
});

test("desktop reasoning rejection retains host state and disconnect blocks selection", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[];window.dragons.request=async r=>{requests.push(r);return {ok:true,value:r.type==='settings_models'?{provider:'fixture',source:'live',models:[{id:'fixture',label:'Fixture',reasoningLevels:['high']}]}:{kind:'text',text:r.content==='/reasoning default'?'Unable to set reasoning: profile could not be saved.':'Reasoning: high.'}}};");
  await f.run('refreshReasoning()');
  f.run("$('reasoning').value='default'");
  await f.run("$('apply-reasoning').onclick()");
  assert.equal(f.nodes.get('reasoning-status').textContent, 'Reasoning: high.');
  assert.match(f.nodes.get('messages').children[0].textContent, /Unable to set/);
  f.run("receive({type:'client_disconnected',message:'Closed'});globalThis.before=requests.length;$('reasoning').value='high'");
  await f.run("$('apply-reasoning').onclick()");
  assert.equal(f.run('requests.length===before'), true);
  assert.equal(f.nodes.get('reasoning').disabled, true);
});

test("Desktop completion publishes choices that only fill the draft and can be dismissed", async () => {
  const f = await renderer();
  f.run("globalThis.requests=[]; window.dragons.request=async(input)=>{requests.push(input);return {ok:true,value:[{value:'/login chatgpt',description:'OAuth'},{value:'/login local',description:'No auth'}]}}; $('prompt').value='/login ';");
  await f.run("updateChoices()");
  f.capture.suggestions.select(f.capture.suggestions.items[1].value);
  assert.equal(f.nodes.get("prompt").value, "/login local ");
  await new Promise((resolve) => setImmediate(resolve));
  f.capture.suggestions.select(f.capture.suggestions.items[0].value);
  assert.equal(f.nodes.get("prompt").value, "/login chatgpt ");
  await new Promise((resolve) => setImmediate(resolve));
  f.capture.suggestions.dismiss();
  assert.equal(f.capture.suggestions === null, true);
  assert.equal(f.run("requests.every(r=>r.type==='choices')"), true);
});

test("M75 renderer does not resurrect a completed run from a late status reply", async () => {
  const f = await renderer(); let resolve!: (value: unknown) => void;
  f.setStatus(() => new Promise((yes) => { resolve = yes; }));
  f.run("receive({type:'run_started',runId:'run',sessionId:'session'});");
  const refreshed = f.run("refresh()");
  f.run("receive({type:'run_completed',runId:'run',sessionId:'session',result:{finalText:'done'}});");
  resolve({ activeRunId: "run", session: { id: "session" }, shared: { clientId: "observer", ownerClientId: "owner", revision: 1 } });
  await refreshed;
  assert.equal(f.run("busy"), false); assert.equal(f.run("runId"), undefined);
  assert.equal(f.nodes.get("send").disabled, false);
});

test("M75 renderer reconciles an idle status and ignores a stale refresh after session switch", async () => {
  const f = await renderer();
  f.run("runId='stale';busy=true;");
  await f.run("refresh()"); assert.equal(f.run("busy"), false); assert.equal(f.run("runId"), undefined);
  let resolve!: (value: unknown) => void;
  f.setStatus(() => new Promise((yes) => { resolve = yes; }));
  const refreshed = f.run("refresh()");
  f.run("session={id:'new-session',provider:'fixture',model:'other'};");
  resolve({ activeRunId: "old-session-run", session: { id: "session" } }); await refreshed;
  assert.equal(f.run("runId"), undefined);
});

test("M75 renderer accepts matching ownership metadata when run-start arrives before status", async () => {
  const f = await renderer(); let resolve!: (value: unknown) => void;
  f.run("mayControl=true;"); f.setStatus(() => new Promise((yes) => { resolve = yes; }));
  const refreshed = f.run("refresh()");
  f.run("receive({type:'run_started',runId:'run',sessionId:'session'});");
  resolve({ activeRunId: "run", session: { id: "session" }, shared: { clientId: "observer", ownerClientId: "owner", revision: 1 } });
  await refreshed; assert.equal(f.run("busy"), true); assert.equal(f.nodes.get("cancel").disabled, true);
});

test("desktop renderer routes slash before session admission and applies session/restart replies", async () => {
  const f = await renderer();
  f.run("session=undefined;controls();globalThis.requests=[];window.dragons.request=async (input)=>{requests.push(input);return {ok:true,value:{kind:'text',text:'Commands: /new'}}};");
  assert.equal(f.nodes.get("send").disabled, false);
  f.run("$('prompt').value='/help'");
  await f.run("$('composer').onsubmit({preventDefault(){}})");
  assert.equal(f.run("requests[0].type"), "slash");
  assert.equal(f.nodes.get("messages").children[0].textContent, "Commands: /new");
  f.run("window.dragons.request=async (input)=>({ok:true,value:input.type==='slash'?{kind:'session',session:{id:'new',provider:'fixture',model:'fixture'}}:input.type==='status'?{}:[]});");
  f.nodes.get("prompt").value = "/new";
  await f.run("$('composer').onsubmit({preventDefault(){}})");
  assert.equal(f.run("session.id"), "new");
  f.run("window.dragons.request=async()=>({ok:true,value:{kind:'restart',text:'Restart required'}});");
  f.nodes.get("prompt").value = "/profile select work";
  await f.run("$('composer').onsubmit({preventDefault(){}})");
  assert.equal(f.run("stopped"), true); assert.equal(f.run("session"), undefined);
  assert.equal(f.nodes.get("send").disabled, true);
});

test("Desktop composer creates and manages a durable cron task without opening a chat session", async (t) => {
  const { saveDragonsConfig } = await import("../../dist/config.js");
  const { DesktopBridge } = await import("../../dist/desktop/bridge.js");
  const { createDesktopRuntime, desktopLocalControls } = await import("../../dist/desktop/host.js");
  const { createDragonsProfileStore } = await import("../../dist/profiles.js");
  const root = await realpath(await mkdtemp(join(tmpdir(), "desktop-cron-composer-")));
  let close = async () => {};
  t.after(async () => { try { await close(); } finally { await rm(root, { recursive: true, force: true }); } });
  const configPath = join(root, "config.json");
  const profile = await createDragonsProfileStore({ configPath }).create("cron-ui-fixture");
  await saveDragonsConfig({ provider: "local", model: "fixture" }, profile.configPath);
  const runtime = await createDesktopRuntime(root, { configPath, profileName: "cron-ui-fixture" });
  const bridge = new DesktopBridge(runtime, () => {}, desktopLocalControls(runtime));
  close = () => bridge.close();
  const f = await renderer();
  f.context.hostRequest = (input: unknown) => bridge.request(structuredClone(input));
  f.run("session=undefined;controls();window.dragons.request=hostRequest");
  const at = new Date(Date.now() + 3_600_000).toISOString();
  f.nodes.get("prompt").value = `/cron once ${at} -- Read workspace status`;
  await f.run("$('composer').onsubmit({preventDefault(){}})");
  assert.equal(f.run("session"), undefined);
  const message = f.nodes.get("messages").children[0]?.textContent as string;
  const id = message.match(/Cron task created: ([0-9a-f-]{36})/)?.[1];
  assert.ok(id, message);
  f.nodes.get("prompt").value = "/cron list";
  await f.run("$('composer').onsubmit({preventDefault(){}})");
  assert.match(f.nodes.get("messages").children[1]?.textContent, new RegExp(id));
  f.nodes.get("prompt").value = `/cron remove ${id}`;
  await f.run("$('composer').onsubmit({preventDefault(){}})");
  assert.match(f.nodes.get("messages").children[2]?.textContent, /Cron task removed/);
  assert.equal(f.nodes.get("error").textContent, "");
});

test("late slash admission cannot overwrite a subsequent composer run", async () => {
  const f = await renderer();
  f.run("globalThis.admissions=[];window.dragons.request=r=>r.type==='slash'?new Promise(resolve=>admissions.push(resolve)):Promise.resolve({ok:true,value:r.type==='status'?{}:[]})");
  f.nodes.get("prompt").value = "/checkpoint";
  const first = f.run("$('composer').onsubmit({preventDefault(){}})");
  f.run("receive({type:'run_started',sessionId:'session',runId:'first'});receive({type:'run_completed',sessionId:'session',runId:'first',result:{finalText:'first done'}})");
  await new Promise((resolve) => setImmediate(resolve));
  f.nodes.get("prompt").value = "/rollback fixture";
  const second = f.run("$('composer').onsubmit({preventDefault(){}})");
  assert.equal(f.run("admissions.length"), 2);
  f.run("admissions[0]({ok:true,value:{runId:'first',sessionId:'session'}})"); await first;
  assert.equal(f.nodes.get("send").disabled, true, "old finally must not clear pending submission");
  assert.equal(f.run("runId"), undefined, "old admission must not attach to the new submission");
  f.run("admissions[1]({ok:true,value:{runId:'second',sessionId:'session'}})"); await second;
  assert.equal(f.run("runId"), "second");
  assert.equal(f.nodes.get("cancel").disabled, false);
});

for (const content of ["/checkpoint", "/rollback fixture"]) {
  for (const delayReply of [false, true]) {
    test(`composer -> real bridge -> events and cancel: ${content}, delayed admission=${delayReply}`, async (t) => {
      const { DesktopBridge } = await import("../../dist/desktop/bridge.js");
      const f = await renderer();
      const sessionId = "12345678-1234-1234-1234-123456789012";
      const runId = "checkpoint-run";
      const current = { id: sessionId, provider: "local", model: "fixture" };
      let finish!: () => void;
      const done = new Promise<void>((resolve) => { finish = resolve; });
      let releaseReply!: () => void;
      const replyGate = new Promise<void>((resolve) => { releaseReply = resolve; });
      const inputs: unknown[] = [];
      const cancellations: string[] = [];
      const events: string[] = [];
      const runtime = {
        providers: () => [], createSession: async () => current,
        status: async () => ({ session: current }), listBackgroundTasks: async () => [],
        dispose: async () => { finish(); },
        cancelRun: (id: string) => { cancellations.push(id); finish(); return true; },
        sendUserInput: async (input: unknown) => {
          inputs.push(input);
          return { id: runId, sessionId, result: done, cancel: finish,
            events: (async function* () {
              yield { type: "run_started", runId, sessionId };
              yield { type: "assistant_delta", runId, sessionId, text: "checkpoint output" };
              await done;
              yield { type: "run_cancelled", runId, sessionId };
            })() };
        },
      };
      const bridge = new DesktopBridge(runtime as unknown as import("../../dist/runtime.js").DragonsRuntime, (event) => {
        events.push(event.type); f.context.hostEvent = event; f.run("receive(hostEvent)");
      });
      t.after(() => bridge.close());
      assert.equal((await bridge.request({ type: "create" })).ok, true);
      f.context.hostRequest = async (input: any) => {
        // Electron structured clone crosses the VM's object-prototype boundary.
        const reply = await bridge.request(structuredClone(input));
        if (input.type === "slash" && delayReply) await replyGate;
        return reply;
      };
      f.context.hostSession = current;
      f.run("session=hostSession;assistant=message('assistant','previous answer');window.dragons.request=hostRequest");
      f.nodes.get("prompt").value = content;
      const submitted = f.run("$('composer').onsubmit({preventDefault(){}})");
      await new Promise((resolve) => setImmediate(resolve));
      if (!delayReply) await submitted;
      assert.deepEqual(inputs, [{ sessionId, content }]);
      assert.deepEqual(events, ["run_started", "assistant_delta"]);
      assert.equal(f.nodes.get("send").disabled, true);
      assert.equal(f.nodes.get("cancel").disabled, false);
      assert.equal(f.nodes.get("messages").children[0].textContent, "previous answer");
      assert.equal(f.nodes.get("messages").children[1].textContent, "checkpoint output");
      assert.equal(f.nodes.get("error").textContent, "");
      await f.run("$('cancel').onclick()");
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(cancellations, [runId]);
      assert.equal(events.at(-1), "run_cancelled");
      releaseReply(); await submitted;
      assert.equal(f.run("runId"), undefined);
      assert.equal(f.nodes.get("cancel").disabled, true);
      assert.equal(f.nodes.get("send").disabled, false);
    });
  }
}

for (const content of ["hello", "/checkpoint", "/rollback fixture"]) {
  for (const timing of ["admission-first", "events-first", "terminal-first", "disconnect-first", "rejected"]) {
    test(`composer run lifecycle: ${content} / ${timing}`, async () => {
      const f = await renderer();
      f.run("assistant=message('assistant','previous answer');globalThis.requests=[];globalThis.admit=undefined;window.dragons.request=r=>{requests.push(r);return ['send','slash'].includes(r.type)?new Promise(resolve=>{admit=resolve}):Promise.resolve({ok:true,value:r.type==='status'?{}:[]})}");
      f.nodes.get("prompt").value = content;
      const submitted = f.run("$('composer').onsubmit({preventDefault(){}})");
      assert.equal(f.nodes.get("send").disabled, true);
      assert.equal(f.nodes.get("cancel").disabled, true);
      assert.equal(f.run("requests[0].type"), content.startsWith("/") ? "slash" : "send");
      assert.equal(f.run("requests[0].content"), content);
      if (timing !== "admission-first" && timing !== "rejected") {
        f.run("receive({type:'run_started',sessionId:'session',runId:'run'});receive({type:'assistant_delta',sessionId:'session',runId:'run',text:'new output'})");
        assert.equal(f.nodes.get("cancel").disabled, false);
      }
      if (timing === "terminal-first") f.run("receive({type:'run_completed',sessionId:'session',runId:'run',result:{finalText:'done'}})");
      if (timing === "disconnect-first") f.run("receive({type:'client_disconnected',message:'Closed'})");
      f.run(timing === "rejected" ? "admit({ok:false,error:{message:'Rejected'}})" : "admit({ok:true,value:{runId:'run',sessionId:'session'}})");
      await submitted;
      await new Promise((resolve) => setImmediate(resolve));
      if (["terminal-first", "disconnect-first", "rejected"].includes(timing)) {
        assert.equal(f.run("runId"), undefined);
        assert.equal(f.nodes.get("cancel").disabled, true);
        assert.equal(f.nodes.get("send").disabled, timing === "disconnect-first");
      } else {
        assert.equal(f.run("runId"), "run");
        assert.equal(f.nodes.get("send").disabled, true);
        assert.equal(f.nodes.get("cancel").disabled, false);
        await f.run("$('cancel').onclick()");
        assert.equal(f.run("JSON.stringify(requests.at(-1))"), '{"type":"cancel","runId":"run"}');
        if (timing === "admission-first") f.run("receive({type:'run_started',sessionId:'session',runId:'run'});receive({type:'assistant_delta',sessionId:'session',runId:'run',text:'new output'})");
        f.run("receive({type:'run_cancelled',sessionId:'session',runId:'run'})");
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(f.nodes.get("send").disabled, false);
      }
      assert.equal(f.nodes.get("messages").children[0].textContent, "previous answer", "new runs must not reuse the previous assistant node");
      assert.doesNotMatch(f.nodes.get("error").textContent, /slice|undefined/);
    });
  }
}
