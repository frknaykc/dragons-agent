// Test-only native fixture: the packaged app owns creation, reads and deletion.
// A Node-created Keychain item can require cross-application authorization.
// This does not establish access to existing user credentials or their ACLs.
export function packagedApiKeyFixture({ source, profile, fixtureKey }) {
  if (!/^fixture-[a-f0-9]{24}$/.test(profile) || !/^[a-f0-9]{48}$/.test(fixtureKey)) {
    throw new Error('Invalid synthetic credential fixture.');
  }
  const matches = source.split('\n').flatMap((line, index) =>
    line.includes('const account = apiKeyAccount(profile, provider, slot)') ? [index] : []);
  if (matches.length !== 1) throw new Error('Packaged API-key fixture seam unavailable.');
  // Only the random, explicitly selected synthetic profile is eligible. Real
  // providers, other profiles and named slots retain their original store.
  const condition = `(() => {
    if (profile !== ${JSON.stringify(profile)} || provider !== 'openai-api' || slot !== undefined) return false;
    if (globalThis.__dragonsSyntheticApiKey) {
      globalThis.__dragonsSyntheticApiKey.duplicate=true;
      injected=globalThis.__dragonsSyntheticApiKey.entry;
      return false;
    }
    const state = globalThis.__dragonsSyntheticApiKey = {created:false,duplicate:false,started:0,completed:0,rejected:0};
    const target = new AsyncEntry(DRAGONS_CREDENTIAL_SERVICE, apiKeyAccount(profile, provider, slot));
    state.target = target;
    const seeded = state.seeded = target.getPassword().then(value => {
      if (value != null) throw new Error('Synthetic account already exists');
      return target.setPassword(${JSON.stringify(fixtureKey)}).then(() => {state.created=true;});
    });
    seeded.catch(() => {}); // Cleanup or a later read observes the original rejection.
    injected = state.entry = {
      getPassword: (...args) => {
        state.started++;
        return seeded.then(() => target.getPassword(...args)).then(value => {
          state.completed++; return value;
        }, error => {state.rejected++; throw error;});
      },
      setPassword: (...args) => target.setPassword(...args),
      deletePassword: (...args) => target.deletePassword(...args),
    };
    return false;
  })()`;
  return {
    lineNumber: matches[0], condition,
    status: `(() => {
      const state = globalThis.__dragonsSyntheticApiKey;
      return state ? {created:state.created,duplicate:state.duplicate,started:state.started,completed:state.completed,rejected:state.rejected} : null;
    })()`,
    cleanup: `(async () => {
      const state = globalThis.__dragonsSyntheticApiKey;
      if (state) await state.seeded.catch(() => {});
      if (!state?.created) return false;
      await state.target.deletePassword();
      const removed = (await state.target.getPassword()) == null;
      if (removed) { state.created=false; delete globalThis.__dragonsSyntheticApiKey; }
      return removed;
    })()`,
  };
}
