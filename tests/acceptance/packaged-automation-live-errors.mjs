import assert from 'node:assert/strict';

// The caller owns a disposable home, a sandboxed package and a loopback-only proxy.
// Reject at the real provider without generating a completion or recording error bodies.
export const liveModel = 'qwen3.6-35b-a3b-mlx';
export async function checkAutomationErrors({ first, launch, setStage, probe }) {
  const statuses = [];
  const ready = '!document.querySelector("#send").disabled';
  const text = 'document.querySelector("#messages").lastElementChild?.textContent';
  async function command(view, prompt, substring) {
    await view.send(prompt);
    await view.until(`${ready} && ${text}?.includes(${JSON.stringify(substring)})`);
  }
  async function create(prompt, prefix) {
    await command(first, prompt, prefix);
    const id = await first.evaluate(`${text}?.match(/[0-9a-f-]{36}/)?.[0]`);
    assert.match(id, /^[0-9a-f-]{36}$/);
    return id;
  }
  async function fail(path, prompt) {
    probe.path = path;
    const count = probe.statuses.length;
    await first.send(prompt);
    await first.until(`${ready} && !!document.querySelector('#error').textContent`);
    assert.equal(probe.statuses.length, count + 1);
    assert.equal(probe.statuses[count], 400);
    probe.path = undefined;
  }
  await first.evaluate('document.querySelector("#create").click()');
  await first.until(`${ready} && !!document.querySelector('#resume-id').value`);
  const session = await first.evaluate('document.querySelector("#resume-id").value');
  const future = new Date(Date.now() + 3_600_000).toISOString();
  setStage('cron');
  const cron = await create(`/cron once ${future} -- Reply OK without tools`, 'Cron task created:');
  await command(first, `/cron pause ${cron}`, `${cron}: paused`);
  await fail('cron', `/cron trigger ${cron}`);
  statuses.push(['/cron list', `${cron} [paused]`]);
  setStage('goal');
  const goal = await create(`/goal add 2 ${future} -- Reply OK without tools -- User verifies`, 'Goal created:');
  await fail('goal', `/goal run ${goal}`);
  statuses.push([`/goal status ${goal}`, `${goal}: interrupted; turns: 1/2`]);
  setStage('worker');
  const worker = await create('/kanban add default -- Reply OK without tools', 'Kanban task created:');
  const revision = await first.evaluate(`Number(${text}.match(/revision (\\d+)/)[1])`);
  await fail('worker', `/kanban worker start ${worker} ${revision}`);
  statuses.push([`/kanban status ${worker}`, 'blocked 0% assignee default']);
  setStage('batch');
  const batch = await create('/batch add 1 -- Reply OK without tools', ' created (revision');
  await command(first, `/batch run ${batch} 0`, '/batch confirm RUN');
  await fail('batch', '/batch confirm RUN');
  statuses.push([`/batch status ${batch}`, ': failed']);
  for (const [cmd, expected] of statuses) await command(first, cmd, expected);
  await first.quit();
  const second = await launch();
  setStage('error-restart');
  await second.evaluate(`document.querySelector('#resume-id').value=${JSON.stringify(session)};document.querySelector('#resume').click()`);
  await second.until(`${ready} && document.querySelector('#status').textContent !== 'No session'`);
  for (const [cmd, expected] of statuses) await command(second, cmd, expected);
  await second.quit();
  assert.deepEqual(probe.statuses, [400, 400, 400, 400]);
  assert.equal(probe.requests, 4);
}

export async function rejectLiveRequest(payload, probe) {
  probe.requests++;
  assert.ok(['cron', 'goal', 'worker', 'batch'].includes(probe.path));
  assert.equal(payload.model, liveModel);
  const names = payload.tools.map((tool) => tool.function.name);
  const allowed = new Set(['list_directory', 'read_file', 'search_files', 'grep', 'project_info', 'list_symbols',
    'find_symbol', 'find_references', 'suggest_tests', 'review_changes', 'git_status', 'git_diff', 'git_log']);
  if (probe.path === 'batch') allowed.add('attach_file');
  assert.ok(names.includes('read_file') && names.every((name) => allowed.has(name)));
  assert.ok(Array.isArray(payload.messages));
  const reply = await fetch('http://127.0.0.1:1234/v1/chat/completions', { method: 'POST', redirect: 'error',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...payload, messages: 'invalid' }),
    signal: AbortSignal.timeout(10_000) });
  await reply.body?.cancel();
  probe.statuses.push(reply.status);
  assert.equal(reply.status, 400);
  return reply.status;
}
