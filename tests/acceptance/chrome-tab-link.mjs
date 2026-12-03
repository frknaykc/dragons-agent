// Run with a cached Chrome for Testing executable, never a personal profile or live site.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from '@playwright/test';
import { createChromeSessionLink } from '../../desktop/chrome-session-link.mjs';
import { sessionExtensionId } from '../../desktop/chrome-session-menu.mjs';

const executablePath = process.env.DRAGONS_TEST_CHROME;
assert.equal(basename(executablePath ?? ''), 'Google Chrome for Testing');
const profile = await mkdtemp(join(tmpdir(), 'dragons-chrome-tab-'));
const extension = resolve(process.argv[2] ?? 'desktop/chrome-session-extension');
const link = createChromeSessionLink({ extensionId: sessionExtensionId });
let context;
try {
  context = await chromium.launchPersistentContext(profile, { executablePath, headless: true,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 12000 });
  const origin = `chrome-extension://${sessionExtensionId}`;
  assert.equal(worker.url(), `${origin}/worker.mjs`);
  const page = await context.newPage();
  await page.goto(`${origin}/popup.html`);
  // Real Chrome sets Origin, enforces CSP, and performs the loopback CORS preflight.
  // The peer is a synthetic selection handler, not a grant to inspect a user's tabs.
  await page.evaluate(async ticket => {
    const { connectChromeSession } = await import('./link.mjs');
    globalThis.fixturePeer = await connectChromeSession(ticket, cmd => cmd.type === 'select'
      ? { origin: 'https://fixture.example', selectionId: 'fixture-document' } : cmd.type === 'read' ? 'fixture-text' : null);
  }, await link.start());
  const signal = AbortSignal.timeout(10000);
  assert.deepEqual(await link.select(signal), { origin: 'https://fixture.example', selectionId: 'fixture-document' });
  assert.equal(await link.read('fixture-document', signal), 'fixture-text');
  console.log('PASS: isolated Chrome for Testing loaded the extension and exchanged a synthetic read over the real link.');
} finally { link.close(); try { await context?.close(); } finally { await rm(profile, { recursive: true, force: true }); } }
