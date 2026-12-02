import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDesktopLocalControls } from "../../dist/desktop/local-controls.js";
import { createChatGPTAuthService, CODEX_DEVICE_AUTH_URL, type ChatGPTAuthServiceOptions } from "../../dist/provider/codex-auth.js";
import { createDragonsProfileStore } from "../../dist/profiles.js";
import { createSessionStore } from "../../dist/session-store.js";

for (const fails of [false, true]) test(`desktop opens only its fixed verification page during login; launcher failure=${fails}`, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "desktop-auth-browser-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let binding!: ChatGPTAuthServiceOptions;
  const opened: string[] = [];
  const { controls } = createDesktopLocalControls({
    profiles: createDragonsProfileStore({ configPath: join(directory, "config.json") }),
    profileName: "browser-fixture", sessions: createSessionStore(join(directory, "sessions")), workingDirectory: directory,
    authOptions: {
      openBrowser: (url) => { opened.push(url); if (fails) throw new Error("launcher unavailable"); return true; },
      credentialStore: { load: async () => undefined, save: async () => assert.fail("no credential save"), remove: async () => {}, storageDescription: async () => "fixture" },
      fetchImpl: async (url) => {
        if (String(url).endsWith("/usercode")) return Response.json({ user_code: "TEST-ONLY", device_auth_id: "fixture" });
        return new Response(null, { status: 403 });
      },
    },
    createAuth: (options) => { binding = options; return createChatGPTAuthService(options); },
  });
  t.after(() => controls.close());
  assert.equal(binding.openBrowser?.(CODEX_DEVICE_AUTH_URL), false, "no launch before an explicit login");
  assert.match(await controls.login(), /enter code TEST-ONLY/);
  assert.deepEqual(opened, [CODEX_DEVICE_AUTH_URL]);
  for (const url of ["https://example.com/", `${CODEX_DEVICE_AUTH_URL}?code=private`, "file:///tmp/no", "javascript:alert(1)"]) {
    assert.equal(binding.openBrowser?.(url), false);
  }
  assert.deepEqual(opened, [CODEX_DEVICE_AUTH_URL]);
  await controls.close();
  assert.equal(binding.openBrowser?.(CODEX_DEVICE_AUTH_URL), false);
  assert.deepEqual(opened, [CODEX_DEVICE_AUTH_URL]);
});
