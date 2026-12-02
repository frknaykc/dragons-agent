import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';

// Child commands inherit the test file's profile; only Node test workers allocate one.
if (process.env.NODE_TEST_CONTEXT && process.env.DRAGONS_TEST_HOMES) {
  const home = mkdtempSync(join(process.env.DRAGONS_TEST_HOMES, 'worker-'));
  Object.assign(process.env, {
    HOME: home, USERPROFILE: home, APPDATA: home, XDG_CONFIG_HOME: join(home, '.config'),
  });
}
