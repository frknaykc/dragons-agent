// Test-only, no-inference preflight. Never return credentials, URLs, errors or payloads.
// Install all conditions before resuming packaged startup; no model task is submitted.
export function packagedChatGPTDiagnostics({ authSource, storeSource, discoverySource }) {
  const locate = (source, text, after = '') => {
    if (typeof source !== 'string') throw new Error('Packaged diagnostic seam unavailable.');
    const lines = source.split('\n');
    const start = after ? lines.findIndex(line => line.includes(after)) : 0;
    if (start < 0) throw new Error('Packaged diagnostic seam unavailable.');
    const matches = lines.flatMap((line, index) => index >= start && line.includes(text) ? [index] : []);
    if (matches.length !== 1) throw new Error('Packaged diagnostic seam unavailable.');
    return matches[0];
  };
  const state = 'globalThis.__dragonsChatGPTDiagnostic';
  const initialize = `${state} ??= (() => {
    const s = { nativeStarted: 0, nativeCompleted: 0, nativeRejected: 0,
      nativeObserversInstalled: 0, nativeErrorsObserved: 0, nativeConstructorRejected: 0, nativeMutationBlocked: 0,
      nativeErrorGenericFailure: false, nativeErrorInvalidArg: false, nativeErrorModuleMissing: false,
      nativeErrorDlopenFailed: false, nativeErrorDefaultKeychainMissing: false, nativeErrorOther: false, nativeErrorOSStatus: 0,
      credentialsStarted: 0, credentialsCompleted: 0, credentialsRejected: 0,
      statusStarted: 0, statusCompleted: 0, statusRejected: 0,
      authenticated: false, native: false, fallback: false,
      authBlocked: 0, modelsBlocked: 0, generationBlocked: 0, otherBlocked: 0,
      managerGuarded: 0, servicesObserved: 0, discoveryStarted: 0, discoveryCompleted: 0, probeStarted: false, probeSettled: false, probeSucceeded: false };
    s.recordNativeFailure = (error) => {
      s.nativeErrorsObserved++;
      const property = (key) => { try { return error?.[key]; } catch { return undefined; } };
      const code = property('code');
      const message = property('message');
      const text = typeof message === 'string' ? message.slice(0, 4096) : '';
      const classes = { GenericFailure: 'nativeErrorGenericFailure', InvalidArg: 'nativeErrorInvalidArg',
        MODULE_NOT_FOUND: 'nativeErrorModuleMissing', ERR_DLOPEN_FAILED: 'nativeErrorDlopenFailed' };
      const field = typeof code === 'string' && Object.hasOwn(classes, code) ? classes[code] : undefined;
      if (field) s[field] = true;
      const statuses = [-128, -25308, -25293, -25291, -25300, -34018];
      const explicitStatus = property('osStatus');
      const match = text.match(/(?:OSStatus|status|code)[:= ]+(-[0-9]+)(?![0-9])/i);
      const status = statuses.find(value => value === code || value === explicitStatus || value === Number(match?.[1]));
      if (status !== undefined) s.nativeErrorOSStatus = status;
      const missing = text.includes('A default keychain could not be found');
      if (missing) s.nativeErrorDefaultKeychainMissing = true;
      if (!field && status === undefined && !missing) s.nativeErrorOther = true;
    };
    s.block = async (input) => {
      let category = 'otherBlocked';
      try {
        const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
        if (url.hostname === 'auth.openai.com') category = 'authBlocked';
        else if (url.pathname.endsWith('/models')) category = 'modelsBlocked';
        else if (url.pathname.endsWith('/responses')) category = 'generationBlocked';
      } catch {}
      s[category]++;
      throw new Error('DIAGNOSTIC_NETWORK_BLOCKED');
    };
    return s;
  })(); globalThis.fetch = ${state}.block;`;
  const condition = (body) => `(() => { ${initialize} const s = ${state}; ${body} return false; })()`;
  const credentialLine = locate(authSource, 'const credentials = createCodexCredentialManager(');
  if (authSource.split('\n')[credentialLine + 1]?.trim() !== 'return {') throw new Error('Packaged diagnostic seam unavailable.');
  const nativeReadLine = locate(storeSource, 'const payload = await native().getPassword();');
  if (storeSource.split('\n')[nativeReadLine + 1]?.trim() !== 'usable = true;') throw new Error('Packaged diagnostic seam unavailable.');
  const breakpoints = [
    { urlRegex: 'dist/provider/credential-store[.]js$', lineNumber: locate(storeSource, 'let entry = options.entry;'), condition: condition(`
      let observedEntry = options.entry;
      const account = options.account;
      options.entry = {
        async getPassword(...args) {
          let constructed = observedEntry !== undefined;
          try {
            observedEntry ??= new AsyncEntry(DRAGONS_CREDENTIAL_SERVICE, account ?? DRAGONS_CHATGPT_CREDENTIAL_ACCOUNT);
            constructed = true;
            return await observedEntry.getPassword(...args);
          } catch (error) {
            if (!constructed) s.nativeConstructorRejected++;
            s.recordNativeFailure(error);
            throw error;
          }
        },
        async setPassword() { s.nativeMutationBlocked++; throw new Error('DIAGNOSTIC_MUTATION_BLOCKED'); },
        async deletePassword() { s.nativeMutationBlocked++; throw new Error('DIAGNOSTIC_MUTATION_BLOCKED'); },
      };
      s.nativeObserversInstalled++;
    `) },
    { urlRegex: 'dist/provider/credential-store[.]js$', lineNumber: nativeReadLine, condition: condition('s.nativeStarted++;') },
    { urlRegex: 'dist/provider/credential-store[.]js$', lineNumber: nativeReadLine + 1, condition: condition('s.nativeCompleted++;') },
    { urlRegex: 'dist/provider/credential-store[.]js$', lineNumber: locate(storeSource, 'if (!usable)'), condition: condition('s.nativeRejected++;') },
    { urlRegex: 'dist/provider/codex-auth[.]js$', lineNumber: locate(authSource, 'const fetchImpl = options.fetchImpl ?? fetch;', 'export function createCodexCredentialManager('), condition: condition('options.fetchImpl = s.block; s.managerGuarded++;') },
    { urlRegex: 'dist/provider/codex-auth[.]js$', lineNumber: credentialLine + 1, condition: condition(`
      s.servicesObserved++;
      const get = credentials.getValidCredentials.bind(credentials);
      credentials.getValidCredentials = async () => {
        s.credentialsStarted++;
        try { const result = await get(); s.credentialsCompleted++; return result; }
        catch (error) { s.credentialsRejected++; throw error; }
      };
      const status = credentials.status.bind(credentials);
      credentials.status = async () => {
        s.statusStarted++;
        try {
          const result = await status(); s.statusCompleted++;
          s.authenticated = result.authenticated === true;
          s.native = result.storage === 'macOS Keychain';
          s.fallback = typeof result.storage === 'string' && result.storage.includes('fallback');
          return result;
        } catch (error) { s.statusRejected++; throw error; }
      };
      s.probe = () => {
        if (s.probeStarted) return false;
        s.probeStarted = true;
        credentials.getValidCredentials().then(
          () => { s.probeSucceeded = true; s.probeSettled = true; },
          () => { s.probeSettled = true; }
        );
        return true;
      };
    `) },
    { urlRegex: 'dist/provider/codex-models[.]js$', lineNumber: locate(discoverySource, 'const generationAtStart = ++generation;'), condition: condition('s.discoveryStarted++;') },
    { urlRegex: 'dist/provider/codex-models[.]js$', lineNumber: locate(discoverySource, 'clearTimeout(timer);'), condition: condition('s.discoveryCompleted++;') },
  ];

  const fields = ['nativeStarted', 'nativeCompleted', 'nativeRejected', 'nativeObserversInstalled', 'nativeErrorsObserved',
    'nativeConstructorRejected', 'nativeMutationBlocked', 'nativeErrorGenericFailure', 'nativeErrorInvalidArg',
    'nativeErrorModuleMissing', 'nativeErrorDlopenFailed', 'nativeErrorDefaultKeychainMissing', 'nativeErrorOther', 'nativeErrorOSStatus',
    'credentialsStarted', 'credentialsCompleted', 'credentialsRejected',
    'statusStarted', 'statusCompleted', 'statusRejected', 'authenticated', 'native', 'fallback', 'authBlocked', 'modelsBlocked',
    'generationBlocked', 'otherBlocked', 'managerGuarded', 'servicesObserved', 'discoveryStarted', 'discoveryCompleted', 'probeStarted', 'probeSettled', 'probeSucceeded'];
  return {
    breakpoints,
    start: `(() => { const s = ${state}; return !!s && s.managerGuarded === 1 && s.servicesObserved === 1 && s.probe(); })()`,
    snapshot: `(() => { const s = ${state}; if (!s) return { observed: false }; return { observed: true, guardInstalled: globalThis.fetch === s.block, ${fields.map(field => `${field}: s.${field}`).join(', ')} }; })()`,
  };
}

// A successful explicit probe does not settle concurrent renderer metadata work.
export function packagedCredentialPreflightSettled(state) {
  return state.probeSettled === true
    && state.credentialsStarted === state.credentialsCompleted + state.credentialsRejected
    && state.nativeStarted === state.nativeCompleted + state.nativeRejected
    && state.discoveryStarted === state.discoveryCompleted;
}

// These labels describe harness failures, never a provider or OS root cause.
export function packagedDiagnosticFailureClass(error) {
  try {
    if (error?.code === 'ERR_ASSERTION') return 'assertion';
    switch (error?.message) {
      case 'Inspector evaluation timed out':
      case 'Diagnostic inspector timed out.': return 'inspector-timeout';
      case 'Inspector evaluation failed':
      case 'Diagnostic evaluation failed.': return 'inspector-evaluation';
      case 'Packaged renderer condition unmet': return 'renderer-deadline';
      default: return 'unclassified';
    }
  } catch { return 'unclassified'; }
}

export function packagedChatGPTRendererSnapshot(sentinel) {
  if (typeof sentinel !== 'string' || !sentinel || sentinel.length > 128) throw new Error('Invalid diagnostic sentinel.');
  return `(() => {
    const error = document.getElementById('error')?.textContent || '';
    const messages = document.getElementById('messages');
    const text = messages?.lastElementChild?.textContent || '';
    const tools = [...document.querySelectorAll('.conversation-tool')];
    return { hasError: !!error, answerMatches: text.includes(${JSON.stringify(sentinel)}),
      readCompleted: tools.some(tool => tool.dataset.state === 'completed' && tool.textContent.includes('read_file')),
      approvalHidden: document.getElementById('approval')?.hidden === true,
      idle: document.getElementById('send')?.disabled === false,
      messageCount: messages?.childElementCount ?? 0, toolCount: tools.length };
  })()`;
}
