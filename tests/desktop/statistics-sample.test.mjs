import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createProfileUsage } from '../../dist/profile-usage.js';
import { createStatisticsReader } from '../../dist/desktop/statistics-service.js';
import { installedStatisticsSample } from '../../dist/desktop/statistics-sample.js';

test('only an explicitly seeded demo profile exposes the 90-day sample through the ordinary reader', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dragons-sample-')));
  try {
    const read = async name => createStatisticsReader(root, join(root, 'sessions'), createProfileUsage(root), new Set(['local']), await installedStatisticsSample(name, root));
    assert.equal((await (await read('demo')).summary()).totalTokens.value, null);
    await mkdir(join(root, '.statistics-sample-v1'));
    const demo = await read('demo'); const summary = await demo.summary();
    assert.equal(summary.totalTokens.value, 395617);
    assert.equal(summary.activity.value.days.reduce((n,d) => n + d.count, 0), 973);
    assert.equal(summary.demo.sessions, 297); assert.equal(summary.demo.successfulRuns, 949); assert.equal(summary.demo.averageContext, 7324);
    assert.equal(summary.demo.daily.length, 90); assert.equal(summary.demo.windows[2].tokens, 395617);
    for (const day of summary.demo.daily) assert.equal(day.input + day.output + day.cached, day.projects.reduce((a,b) => a+b,0));
    const projects = await demo.projects(); assert.equal(projects.projects.value.length, 5);
    let page = await demo.contexts(); const sessions = [...page.sessions.value];
    while (page.nextCursor) { const cursor = page.nextCursor; page = await demo.contexts(cursor); sessions.push(...page.sessions.value); }
    assert.equal(new Set(sessions.map(row => row.label)).size, 297);
    const live = await read('default'); assert.equal((await live.summary()).demo, undefined); assert.equal((await live.contexts()).sessions.value, null);
    await rm(join(root, '.statistics-sample-v1'), {recursive:true});
    assert.equal((await (await read('demo')).summary()).demo, undefined);
  } finally { await rm(root, {recursive:true,force:true}); }
});
