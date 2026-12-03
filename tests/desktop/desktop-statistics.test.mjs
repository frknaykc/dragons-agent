import assert from "node:assert/strict";
import test from "node:test";
import fs, { mkdtemp, mkdir, rm, writeFile, readFile, symlink, realpath, link } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { activateSkill, activateProjectSkill } from "../../dist/skills.js";
import { createSkillLearningService } from "../../dist/skill-learning.js";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { createDesktopRuntime, desktopLocalControls } from "../../dist/desktop/host.js";
import { DesktopBridge } from "../../dist/desktop/bridge.js";
import { createProfileUsage, collectResponseUsage } from "../../dist/profile-usage.js";
import { createSessionStore } from "../../dist/session-store.js";
import { createDragonsProfileStore } from "../../dist/profiles.js";

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-statistics-")));
  const owned = [];
  t.after(async () => { try { await Promise.all(owned.map(b => b.close())); } finally { await rm(root, { recursive: true, force: true }); } });
  const configPath = join(root, "config.json");
  const profileName = "stats-fixture";
  const paths = createDragonsProfileStore({ configPath }).paths(profileName);
  async function host(workspace, name = profileName) {
    await mkdir(workspace, { recursive: true });
    const runtime = await createDesktopRuntime(workspace, { configPath, profileName: name });
    const controls = desktopLocalControls(runtime);
    const bridge = new DesktopBridge(runtime, () => {}, controls); owned.push(bridge);
    return { runtime, bridge, controls };
  }
  return { root, paths, host, ...await host(join(root, "first-workspace")) };
}

test("new profile has no invented history; host accepts only exact read commands", async t => {
  const { bridge } = await fixture(t);
  const result = await bridge.request({ type: "statistics_read" });
  assert.equal(result.ok, true);
  assert.equal(result.value.scope, "active_profile");
  for (const key of ["models", "bots", "skills", "projectTokens", "totalTokens", "activity"]) {
    assert.equal(result.value[key].coverage, "unavailable"); assert.equal(result.value[key].value, null);
  }
  assert.equal((await bridge.request({ type: "statistics_read", profile: "other" })).error.code, "INVALID_MESSAGE");
  assert.equal((await bridge.request({ type: "statistics_contexts", cursor: "../sessions" })).error.code, "INVALID_MESSAGE");
});

async function read(bridge, type, cursor) {
  const reply = await bridge.request({ type, ...(cursor === undefined ? {} : { cursor }) });
  assert.equal(reply.ok, true, JSON.stringify(reply)); return reply.value;
}
function stream(id, total, tool = false) {
  const chunk = { id, choices: [{ index: 0, delta: tool ? { tool_calls: [{ index: 0, id: "call-fixture", type: "function", function: { name: "list_files", arguments: "{}" } }] } : { content: "private-result" }, finish_reason: tool ? "tool_calls" : "stop" }], ...(total === null ? {} : { usage: { total_tokens: total } }) };
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
}
test("actual multi-turn profile consumption survives restart, separate workspaces and later moves", async t => {
  const f = await fixture(t); const second = await f.host(join(f.root,"private-second"));
  const other = await f.host(join(f.root,"private-third"), "stats-other");
  const store = createSessionStore(f.paths.sessionDirectory);
  const totals = [7, 5, null, 0, 3]; let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { const n = calls++; assert.ok(n < totals.length); return stream(`response-${n}`,totals[n],n === 0); });
  async function consume(host, project) {
    const session = await host.runtime.createSession({ provider: "local", model: "sample-model" });
    if (project) await store.mutate(session.id, s => ({ ...s, desktop: { title: "", tags: [], organization: { project: { name: "Shared", folder: "private-folder" } } } }));
    const handle = await host.runtime.sendUserInput({ sessionId: session.id, content: "private-task" });
    await handle.result; return session.id;
  }
  const first = await consume(f,true); await consume(f,false); const foreignWorkspace = await consume(second,true); await consume(other,false);
  await store.mutate(first,s => ({ ...s, desktop: { title: "", tags: [], organization: { project: { name: "Later", folder: "new" } } } }));
  const fresh = await f.host(join(f.root,"restart")); const result = await read(fresh.bridge,"statistics_read");
  assert.deepEqual(result.models.value, [{ label: "local · sample-model", count: 3 }]);
  assert.equal(result.totalTokens.coverage,"partial"); assert.equal(result.totalTokens.value,12);
  assert.deepEqual(result.projectTokens.value.map(r => r.count),[12,0]); assert.equal(new Set(result.projectTokens.value.map(r => r.label)).size,2);
  assert.equal(result.activity.value.days.reduce((sum, d) => sum + (d.count ?? 0),0),3);
  assert.equal(result.skills.coverage,"unavailable"); assert.equal((await read(other.bridge,"statistics_read")).totalTokens.value,3);
  const contexts = await read(fresh.bridge,"statistics_contexts"); assert.equal(contexts.sessions.value.length,3);
  assert.ok(contexts.sessions.value.every(r => r.context.unit === "characters" && r.context.used > 0 && r.context.maximum > 0));
  const visible = JSON.stringify([result,contexts]); for (const banned of [first,foreignWorkspace,f.root,"private-task","private-result","private-folder","private-second","response-","Later"]) assert.ok(!visible.includes(banned),banned);
  assert.equal((await f.bridge.request({ type: "resume", sessionId: contexts.sessions.value[0].label })).error.code,"INVALID_MESSAGE");
  assert.equal((await f.bridge.request({ type: "resume", sessionId: foreignWorkspace })).ok,false);
});
test("paged projects and >100 session aliases: old/copied contents add no usage; cursors are single-use and attachment scoped", async t => {
  const f = await fixture(t); const dir = dirname(f.paths.configPath); await mkdir(f.paths.sessionDirectory,{recursive:true});
  const usage = createProfileUsage(dir); const at = new Date().toISOString(); const ids = Array.from({length:112},() => randomUUID());
  // Filenames are discoverable; bodies deliberately cannot supply usage, context or titles.
  await Promise.all(ids.map((id,i) => writeFile(join(f.paths.sessionDirectory,`${id}.json`), JSON.stringify({ messages:[{ content:"never read" }], imported:i%2===0 }))));
  for (let i=0;i<31;i++) {
    const run = { key:`immutable-${i}`, at, sessionId:ids[i], provider:"local",model:"m",workspace:f.root,project:{ name:`P${i}`,folder:`p${i}` },tokens:i,used:0,maximum:20 };
    await usage.recordRun(run); await createProfileUsage(dir).recordRun(run);
  }
  const top = await read(f.bridge,"statistics_read"); assert.equal(top.models.value[0].count,31); assert.equal(top.projectTokens.value.length,5); assert.equal(top.totalTokens.value,465);
  const p = await read(f.bridge,"statistics_projects"); assert.equal(p.projects.value.length,25); assert.match(p.nextCursor,/^[0-9a-f]{32}$/);
  assert.equal((await f.bridge.request({type:"statistics_contexts", cursor:p.nextCursor})).error.code,"STALE_SESSION");
  const q = await read(f.bridge,"statistics_projects",p.nextCursor); assert.equal(q.projects.value.length,6); assert.equal(q.nextCursor,null);
  assert.equal((await f.bridge.request({type:"statistics_projects", cursor:p.nextCursor})).error.code,"STALE_SESSION");
  assert.deepEqual([...p.projects.value,...q.projects.value].map(r=>r.count), Array.from({length:31},(_,i)=>30-i));
  const rows=[]; let cursor; do { const page=await read(f.bridge,"statistics_contexts",cursor); rows.push(...page.sessions.value); cursor=page.nextCursor; } while(cursor);
  assert.equal(rows.length,112); assert.equal(new Set(rows.map(r=>r.label)).size,112); assert.equal(rows.filter(r=>r.context.unit==="unavailable").length,81);
  const page=await read(f.bridge,"statistics_contexts"); f.bridge.invalidateSnapshotConsent();
  assert.equal((await f.bridge.request({type:"statistics_contexts",cursor:page.nextCursor})).error.code,"STALE_SESSION");
});
test("known memberships survive host restart, paged independently of usage; no invented evidence dates", async t => {
  const f = await fixture(t); const workspace = join(f.root, "first-workspace");
  const elsewhere = await f.host(join(f.root, "different-workspace"));
  const store = createSessionStore(f.paths.sessionDirectory);
  async function assign(host, workspace, name) {
    await mkdir(join(workspace, name)); const s = await host.runtime.createSession({provider:"local"});
    const result = await host.bridge.request({type:"session_organize", sessionId:s.id, content:JSON.stringify({project:{folder:name,name}})});
    assert.ok(result.ok, JSON.stringify(result)); return s.id;
  }
  const id = await assign(f, workspace, "Never run");
  const old = await store.load(id);
  // Existing schema, predates any statistics writer. Only the profile's persisted assignment exists.
  for (let i = 0; i < 25; i++) {
    const sid = randomUUID(); const project = {name:`Legacy ${i}`,folder:`old-${i}`};
    await writeFile(join(f.paths.sessionDirectory, `${sid}.json`), JSON.stringify({...old,id:sid,desktop:{...old.desktop,organization:{project}}}));
  }
  const foreignWorkspace = join(f.root, "outside"); const foreign = await f.host(foreignWorkspace,"stats-other");
  await assign(foreign, foreignWorkspace, "Foreign membership");
  for (let i = 0; i < 2; i++) {
    const p = await read(elsewhere.bridge,"statistics_projects"); assert.equal(p.projects.since,null); assert.equal(p.projects.value.length,25);
    assert.ok(p.projects.value.every(r => r.count === null));
    const c = await read(elsewhere.bridge,"statistics_contexts"); assert.equal(c.sessions.since,null); assert.ok(c.sessions.value.every(r => r.context.unit === "unavailable"));
    const summary = await read(elsewhere.bridge,"statistics_read"); assert.equal(summary.totalTokens.value,null); assert.equal(summary.projectTokens.value,null);
  }
  const usage = createProfileUsage(dirname(f.paths.configPath)); const at = new Date().toISOString();
  for (const [name,tokens] of [["No report",null],["True zero",0],["Positive",12]]) await usage.recordRun({key:name,sessionId:randomUUID(),at,workspace,provider:"local",model:"test",project:{name,folder:name},tokens,used:1,maximum:10});
  const fresh = await f.host(join(f.root,"reopened")); const rows = []; let cursor;
  do { const page = await read(fresh.bridge,"statistics_projects",cursor); rows.push(...page.projects.value); assert.equal(page.projects.since,at); cursor = page.nextCursor; } while(cursor);
  assert.equal(rows.length,29); assert.deepEqual(rows.slice(0,2).map(r=>r.count),[12,0]);
  for (const name of ["Never run", "No report", "Legacy 24"]) assert.equal(rows.find(r=>r.label.startsWith(`${name} ·`)).count,null);
  const summary = await read(fresh.bridge,"statistics_read"); assert.deepEqual(summary.projectTokens.value.map(r=>r.count),[12,0]); assert.equal(summary.totalTokens.value,12);
  for (const privateText of [id, f.root, "Foreign membership", "old-24"]) assert.ok(!JSON.stringify(rows).includes(privateText));
  // A fresh first page must reflect a change to the same session, not a stale membership cache.
  const change = await f.bridge.request({type:"session_organize",sessionId:id,content:JSON.stringify({project:null})}); assert.ok(change.ok);
  const after = []; cursor = undefined;
  do { const page = await read(fresh.bridge,"statistics_projects",cursor); after.push(...page.projects.value); cursor = page.nextCursor; } while(cursor);
  assert.equal(after.length,28); assert.ok(!after.some(r => r.label.startsWith("Never run ·")));
});

test("successful organization of a valid oversized session persists membership through update, unassign, restart and delete", async t => {
  const f = await fixture(t); const workspace = join(f.root, "first-workspace"); const store = createSessionStore(f.paths.sessionDirectory);
  const {id} = await f.runtime.createSession({provider:"local"});
  await store.mutate(id, s => ({...s,messages:[{role:"user",content:"a".repeat(2*1024*1024+1024),createdAt:s.createdAt}]}));
  for (const name of ["Initial", "Changed"]) await mkdir(join(workspace,name));
  const arrange = async name => assert.ok((await f.bridge.request({type:"session_organize",sessionId:id,content:JSON.stringify({project:name ? {name,folder:name} : null})})).ok);
  await arrange("Initial"); const second = await f.host(join(f.root,"elsewhere"));
  async function check(host, name) {
    const p = await read(host.bridge,"statistics_projects"); assert.equal(p.projects.since,null);
    const labels = (p.projects.value ?? []).map(row => { assert.equal(row.count,null); return row.label.split(" · ")[0]; });
    assert.deepEqual(labels, name ? [name] : []);
    const summary = await read(host.bridge,"statistics_read"); assert.equal(summary.totalTokens.value,null); assert.equal(summary.projectTokens.value,null);
  }
  await check(second,"Initial");
  const catalog = join(f.paths.sessionDirectory,".project-memberships-v1");
  const local = await store.load(id); assert.ok(!Object.hasOwn(local,"projectMembership"));
  const { commitProjectAssignment, sessionProjectLabel } = await import("../../dist/session-project-memberships.js");
  const label = sessionProjectLabel(f.paths.sessionDirectory,{...local,desktop:{...local.desktop,organization:{project:{name:"Changed",folder:"Changed"}}}});
  await assert.rejects(commitProjectAssignment(f.paths.sessionDirectory,id,label,async () => {throw new Error("rename failed");}),/rename failed/);
  await check(second,"Initial"); // Prepared metadata alone is not a commit.
  assert.ok(!(await readFile(catalog,"utf8")).includes(workspace));
  await writeFile(catalog+".lock","occupied");
  try { const denied = await f.bridge.request({type:"session_organize",sessionId:id,content:JSON.stringify({project:{name:"Changed",folder:"Changed"}})}); assert.equal(denied.ok,false); }
  finally { await rm(catalog+".lock"); }
  assert.equal((await store.load(id)).desktop.organization.project.name,"Initial"); await check(second,"Initial");
  await store.mutate(id,s=>({...s,messages:[...s.messages,{role:"assistant",content:"separate writer",createdAt:s.updatedAt}]})); await check(second,"Initial");
  await arrange("Changed"); await check(second,"Changed");
  await arrange(null); await check(second,null); await arrange("Initial"); await check(await f.host(join(f.root,"reopened")),"Initial");
  assert.equal(await store.removeOwned(id,workspace),true); await check(second,null);
  assert.deepEqual(JSON.parse(await readFile(catalog,"utf8")),[]);
});

for (const initial of ["Assigned", null]) {
  test(`a two-host catalog read overlapping ${initial ? "a move" : "first publication"} never silently loses the assignment`, async t => {
    const f = await fixture(t);
    const reader = await f.host(join(f.root, "elsewhere"));
    const directory = f.paths.sessionDirectory;
    const { id } = await f.runtime.createSession({ provider: "local" });
    await createSessionStore(directory).mutate(id, s => ({ ...s, messages: [
      { role: "user", content: "a".repeat(2 * 1024 * 1024), createdAt: s.createdAt },
    ] }));
    const arrange = name => f.bridge.request({ type: "session_organize", sessionId: id,
      content: JSON.stringify({ project: { name, folder: name } }) });
    const next = "Moved";
    for (const name of [initial, next].filter(Boolean)) await mkdir(join(f.root, "first-workspace", name));
    if (initial) assert.ok((await arrange(initial)).ok);
    function project(page) {
      assert.equal(page.projects.coverage, "partial");
      assert.equal(page.projects.since, null);
      assert.equal(page.nextCursor, null);
      assert.equal(page.projects.value.length, 1);
      const [row] = page.projects.value;
      assert.equal(row.count, null);
      return row.label.split(" · ")[0];
    }
    if (initial) assert.equal(project(await read(reader.bridge, "statistics_projects")), initial);
    // In the move case the reader has loaded the old catalog; do the real write before its header stat.
    // For first publication, hold the real ENOENT from the initial catalog lookup until the write commits.
    const target = join(directory, initial ? `${id}.json` : ".project-memberships-v1");
    const lstat = fs.lstat;
    let armed = true, writeReply;
    const hook = t.mock.method(fs, "lstat", async (...args) => {
      if (!armed || args[0] !== target) return lstat(...args);
      armed = false;
      if (!initial) {
        try { return await lstat(...args); } catch (error) {
          if (error.code === "ENOENT") writeReply = await arrange(next);
          throw error;
        }
      }
      writeReply = await arrange(next);
      return lstat(...args);
    });
    syncBuiltinESMExports();
    let result;
    try { result = await reader.bridge.request({ type: "statistics_projects" }); }
    finally { hook.mock.restore(); syncBuiltinESMExports(); }
    assert.equal(writeReply?.ok, true, "the assignment committed inside the reader's filesystem lookup");
    if (result.ok) assert.ok([initial, next].includes(project(result.value)));
    else assert.ok(["STALE_SESSION", "RUNTIME_ERROR"].includes(result.error.code), JSON.stringify(result.error));
    assert.equal(project(await read(reader.bridge, "statistics_projects")), next);
  });
}

test("a forged or linked membership catalog does not attest an oversized project", async t => {
  const f = await fixture(t); const {id} = await f.runtime.createSession({provider:"local"});
  const store = createSessionStore(f.paths.sessionDirectory); await store.mutate(id,s=>({...s,messages:[{role:"user",content:"a".repeat(2*1024*1024),createdAt:s.createdAt}]}));
  assert.ok((await f.bridge.request({type:"session_organize",sessionId:id,content:JSON.stringify({project:{name:"Trusted",folder:""}})})).ok);
  const catalog = join(f.paths.sessionDirectory,".project-memberships-v1"), other = join(f.root,"private.json");
  const original = await readFile(catalog,"utf8"); await writeFile(catalog,original.replace("Trusted ·", "Forged ·"));
  assert.equal((await read(f.bridge,"statistics_projects")).projects.value,null);
  await rm(catalog); await writeFile(other, original); await symlink(other,catalog);
  const linked = await f.bridge.request({type:"statistics_projects"}); assert.equal(linked.ok,false); assert.equal(linked.error.code,"RUNTIME_ERROR");
  assert.equal(await readFile(other,"utf8"),original);
});

test("membership inventory skips unsafe, oversized, replaced or non-regular records", async t => {
  const f = await fixture(t); const directory = f.paths.sessionDirectory;
  const store = createSessionStore(directory);
  const saved = await store.create({provider:"local",model:"fixture",workingDirectory:f.root});
  const member = (id, name, folder = "valid") => ({...saved,id,desktop:{title:"Private title",tags:[],organization:{project:{name,folder}}}});
  const json = (record) => JSON.stringify(record);
  async function put(record, filename = record.id) { await writeFile(join(directory,`${filename}.json`), json(record)); }
  await put(member(saved.id,"Visible"));
  await put(member(randomUUID(),"Wrong binding"),randomUUID());
  await put(member(randomUUID(),"Escaping folder","../private"));
  await put({...member(randomUUID(),"Invalid workspace"),workingDirectory:"../private"});
  await put({...member(randomUUID(),"Invalid envelope"),messages:[{content:"bad role"}]});
  await put({...member(randomUUID(),"Oversized"),messages:[{role:"user",createdAt:saved.createdAt,content:"a".repeat(2*1024*1024)}]});
  for (const [name, make] of [["Linked",symlink],["Hardlinked",link]]) {
    const id = randomUUID(); const target = join(f.root,`${id}.json`);
    await writeFile(target,json(member(id,name))); await make(target,join(directory,`${id}.json`));
  }
  if (process.platform !== "win32") await promisify(execFile)("mkfifo",[join(directory,`${randomUUID()}.json`)]);
  const p = await read(f.bridge,"statistics_projects"); assert.equal(p.projects.value.length,1); assert.match(p.projects.value[0].label,/^Visible · /);
  assert.equal(p.projects.since,null); assert.ok(!JSON.stringify(p).includes("Private title"));
});

test("interactive CLI durable turns reach only the selected profile's desktop reader", async t => {
  const f = await fixture(t);
  const { main } = await import("../../dist/cli.js");
  const { Readable } = await import("node:stream");
  const configPath = join(f.root, "config.json");
  const profiles = createDragonsProfileStore({ configPath });
  await profiles.select("stats-fixture");
  const workspace = join(f.root, "cli-workspace"); await mkdir(workspace);
  await main([], { configPath, workingDirectory: workspace, config: { provider: "local" }, tools: [],
    model: { respond: async () => ({ responseId: "fixture-cli-turn", text: "done", toolCalls: [], usage: { totalTokens: 17 } }) },
    terminal: { inputIsTTY: true, outputIsTTY: true, color: false, columns: 80 },
    input: Readable.from(["fixture turn\n/exit\n"]), write() {},
  });
  const measured = await read(f.bridge, "statistics_read");
  assert.equal(measured.models.value[0].count, 1); assert.equal(measured.totalTokens.value, 17);
  const other = await f.host(workspace, "stats-other");
  assert.equal((await read(other.bridge, "statistics_read")).models.coverage, "unavailable");
});

test("successful bot starts only; malformed and linked ledger fail closed; failed recording does not block a run", async t => {
  const f=await fixture(t); const service=f.controls.bots;
  const spec={ name:"Observer",description:"",category:"Custom",provider:"local",model:"sample",instructions:"",skills:[] };
  const bot=await service.save(spec); await service.start(bot.id);
  await assert.rejects(service.start(randomUUID()));
  const broken=await service.save({...spec,name:"Broken",skills:[{id:"missing",scope:"USER"}]}); await assert.rejects(service.start(broken.id));
  assert.deepEqual((await read(f.bridge,"statistics_read")).bots.value.map(r=>r.count),[1]);
  const file=join(dirname(f.paths.configPath),"usage-statistics-v1.json"); await writeFile(file,"{}");
  assert.equal((await f.bridge.request({type:"statistics_read"})).error.code,"RUNTIME_ERROR");
  await rm(file); const target=join(f.root,"private-file"); await writeFile(target,"private text"); await symlink(target,file);
  assert.equal((await f.bridge.request({type:"statistics_read"})).error.code,"RUNTIME_ERROR");
  t.mock.method(globalThis,"fetch",async()=>stream("reported",15)); const s=await f.runtime.createSession({provider:"local"});
  await (await f.runtime.sendUserInput({sessionId:s.id,content:"private"})).result;
  assert.equal(await readFile(target,"utf8"),"private text");
});
test("snapshot, prefix and full-history branches do not count copied work; a new turn does", async t => {
  const f = await fixture(t);
  let sends = 0;
  t.mock.method(globalThis, "fetch", async () => stream(`copy-test-${++sends}`, 9));
  const source = await f.runtime.createSession({ provider: "local" });
  const run = async id => (await f.runtime.sendUserInput({ sessionId: id, content: "fixture turn" })).result;
  const request = async command => {
    const reply = await f.bridge.request(command);
    assert.ok(reply.ok, JSON.stringify(reply)); return reply.value;
  };
  await run(source.id);
  await request({ type: "resume", sessionId: source.id });
  const attached = { sessionId: source.id };
  const snapshot = async body => request({ type: "session_snapshot", ...attached, content: JSON.stringify(body) });
  const preview = await snapshot({ action: "preview", sourceId: source.id, selection: null });
  assert.ok(preview.ok, JSON.stringify(preview));
  const fork = await snapshot({ action: "fork", sourceId: source.id, selection: preview.preview.selection, expected: preview.preview.pin, confirmed: true });
  assert.ok(fork.ok, JSON.stringify(fork));
  const transcript = await request({ type: "session_transcript", ...attached });
  const boundary = transcript.messages[0].presentation.branch;
  assert.equal(boundary.state, "available");
  const prefix = await request({ type: "session_branch_prefix", ...attached, content: JSON.stringify({ version: 1, requestId: randomUUID(), expected: boundary.binding, confirmed: true }) });
  assert.ok(prefix.ok, JSON.stringify(prefix));
  await request({ type: "session_branch", ...attached });
  const before = await read(f.bridge, "statistics_read");
  assert.equal(before.totalTokens.value, 9); assert.equal(before.models.value[0].count, 1); assert.equal(sends, 1);
  await run(prefix.targetId);
  const after = await read(f.bridge, "statistics_read");
  assert.equal(after.totalTokens.value, 18); assert.equal(after.models.value[0].count, 2); assert.equal(sends, 2);
});

test("learning counts committed USER inclusion once per run and keeps same-named project skills distinct", async t => {
  const f = await fixture(t);
  const first = join(f.root, "first-workspace"); const second = join(f.root,"second");
  const host2 = await f.host(second); const store = createSessionStore(f.paths.sessionDirectory);
  const learning = createSkillLearningService({ profileDirectory: dirname(f.paths.configPath), workspaceDirectory: first, inventory: async () => [] });
  t.after(() => learning.close());
  t.mock.method(globalThis,"fetch",async()=>stream(randomUUID(), 1));
  for (const path of [join(f.paths.skillsDirectory,"shared"), ...[first,second].map(w => join(w,".dragons","skills","scoped"))]) {
    await mkdir(path, { recursive: true }); await writeFile(join(path,"SKILL.md"),"---\nname: Fixture\ndescription: Fixture.\n---\nUse the fixture.\n");
  }
  async function run(host, workspace) {
    const refs = await activateProjectSkill(workspace, await activateSkill(f.paths.skillsDirectory, [], "shared"), "scoped");
    const s = await host.runtime.createSession({ provider: "local" }); await store.mutate(s.id, x => ({...x, skills:refs}));
    await (await host.runtime.sendUserInput({sessionId:s.id, content:"fixture", skillLearning:true})).result;
  }
  await run(f,first); assert.equal((await read(f.bridge,"statistics_read")).skills.coverage,"unavailable");
  const status = await learning.request({ action:"status" }); assert.ok(status.ok);
  assert.ok((await learning.request({action:"enable",expected:status.status.pin,confirmed:true})).ok);
  await run(f,first); await run(host2,second);
  const rows = (await read(f.bridge,"statistics_read")).skills.value;
  assert.deepEqual(rows.map(r=>r.count),[2,1,1]); assert.equal(rows[0].label,"User · shared"); assert.equal(new Set(rows.map(r=>r.label)).size,3);
});

test("concurrent host processes serialize observations; replay after restart is idempotent", async t => {
  const f=await fixture(t); const dir=dirname(f.paths.configPath); const at=new Date().toISOString();
  const code=`import {createProfileUsage} from ${JSON.stringify(new URL("../../dist/profile-usage.js",import.meta.url).href)};
    const [root,id,at]=process.argv.slice(1); const usage=createProfileUsage(root);
    for (const name of [id,"shared"]) await usage.recordBot("bot","Measured",name,at);`;
  async function record(id) { await promisify(execFile)(process.execPath,["--input-type=module","-e",code,dir,id,at]); }
  await Promise.all([record("one"),record("two"),record("three")]); await record("two");
  assert.equal((await read(f.bridge,"statistics_read")).bots.value[0].count,4);
});

test("byte retention evicts the oldest record, rejects its replay, and keeps accepting recent work", async t => {
  const f = await fixture(t);
  const directory = dirname(f.paths.configPath); await mkdir(directory, { recursive: true });
  const usage = createProfileUsage(directory); const at = new Date().toISOString();
  const original = { key: "old", sessionId: randomUUID(), at, workspace: f.root, provider: "界".repeat(64), model: "界".repeat(64), project: { name: "界".repeat(64), folder: "test" }, tokens: 1, used: 1, maximum: 10 };
  await usage.recordRun(original);
  const ledger = await usage.read(); const sample = ledger.events[0];
  const rowSize = Buffer.byteLength(JSON.stringify(sample)) + 1;
  const rows = Math.floor((2 * 1024 * 1024 - Buffer.byteLength(JSON.stringify(ledger))) / rowSize);
  assert.ok(rows < 3070);
  for (let i = 0; i < rows; i++) ledger.events.push({ ...sample, id: i.toString(16).padStart(64, "0"), at: new Date(Date.parse(at) + 1).toISOString() });
  await writeFile(join(directory, "usage-statistics-v1.json"), JSON.stringify(ledger));
  await usage.recordRun({ ...original, key: "new", at: new Date(Date.parse(at) + 2).toISOString() });
  await usage.recordRun(original);
  const retained = await usage.read(); assert.ok(retained.cutoff);
  assert.ok(retained.events.every(event => event.id !== sample.id));
  assert.ok(retained.events.some(event => event.at > ledger.events.at(-1).at));
});

test("outstanding metadata reads cannot publish across attachment invalidation or close", async t => {
  const f=await fixture(t); const original=f.controls.statistics.summary.bind(f.controls.statistics);
  let release, entered;
  const gate = () => { const ready=new Promise(r=>{entered=r;}); const waiting=new Promise(r=>{release=r;});
    f.controls.statistics.summary=async()=>{const view=await original(); entered(); await waiting; return view;}; return ready; };
  let ready=gate(); let pending=f.bridge.request({type:"statistics_read"}); await ready; f.bridge.invalidateSnapshotConsent(); release();
  assert.equal((await pending).error.code,"STALE_SESSION");
  ready=gate(); pending=f.bridge.request({type:"statistics_read"}); await ready; const closed=f.bridge.close(); release();
  assert.equal((await pending).error.code,"CLOSED"); await closed;
});

test("response replay, missing components and reported zero are distinct", () => {
  const u=collectResponseUsage(); u.observe("missing"); assert.equal(u.total(),null);
  u.observe("zero",0); assert.equal(u.total(),0); u.observe("one",4); u.observe("one",4); u.observe("two",6); assert.equal(u.total(),10);
});
