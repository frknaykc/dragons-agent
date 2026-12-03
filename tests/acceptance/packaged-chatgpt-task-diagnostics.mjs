// Passive, test-only task tracing. Unlike the credential preflight, this never
// replaces fetch, credentials or tools and never initiates a request. Installing
// it does NOT authorize a live task. Conditions must be installed before startup.
export function packagedChatGPTTaskDiagnostics(sources) {
  const state = 'globalThis.__dragonsChatGPTTaskDiagnostic';
  const fields = ['hostSend', 'runtimeAdmission', 'runStarted', 'runtimePreparing', 'runtimeContextReady',
    'agentEntered', 'agentTurns', 'toolStarted', 'toolCompleted', 'runCompleted', 'runFailed', 'runCancelled',
    'providerCreated', 'providerStarted', 'credentialsStarted', 'credentialsReady', 'reasoningStarted', 'reasoningReady',
    'httpStarted', 'httpHeaders', 'lastHttpStatus', 'errorBodyStarted', 'streamStarted', 'streamReads', 'streamReadCompleted',
    'sseEvents', 'sseCompleted', 'sseTools', 'providerResponseReady', 'providerRejected', 'providerAborted',
    'nativeStarted', 'nativeCompleted', 'nativeRejected', 'observationErrors'];
  const initialize = `${state} ??= { ${fields.map(field => `${field}: 0`).join(', ')} };`;
  const condition = body => `(() => { ${initialize} const s = ${state};
    const inc = key => { s[key] = Math.min(1000000000, s[key] + 1); };
    try { ${body} } catch { inc('observationErrors'); } return false; })()`;
  const locate = (name, text, within) => {
    const source = sources?.[name];
    if (typeof source !== 'string') throw new Error('Packaged task diagnostic seam unavailable.');
    const lines = source.split('\n');
    const boundary = text => {
      const found = lines.flatMap((line, index) => line.includes(text) ? [index] : []);
      if (found.length !== 1) throw new Error('Packaged task diagnostic seam unavailable.');
      return found[0];
    };
    const start = within ? boundary(within[0]) : 0;
    const end = within ? boundary(within[1]) : lines.length;
    const matches = lines.flatMap((line, index) => index >= start && index < end && line.includes(text) ? [index] : []);
    if (matches.length !== 1) throw new Error('Packaged task diagnostic seam unavailable.');
    return matches[0];
  };
  const point = (name, text, body, within) => ({ urlRegex: `dist/${name.replaceAll('.', '[.]')}[.]js$`,
    lineNumber: locate(name, text, within), condition: condition(body) });
  const counter = (name, text, field, within) => point(name, text, `inc('${field}');`, within);
  const executing = ['async executeRun(', 'async presentMemorySuggestion('];
  // Observe the transport callback, not the surrounding skill-context preparation.
  const fetchCall = 'fetchImpl(`${baseUrl}/responses`';
  const httpStarted = counter('provider/codex', fetchCall, 'httpStarted');
  httpStarted.columnNumber = sources['provider/codex'].split('\n')[httpStarted.lineNumber].indexOf(fetchCall);
  const breakpoints = [
    counter('desktop/bridge', 'const handle = await this.#runtime.sendUserInput(', 'hostSend'),
    counter('runtime', 'const content = checkedInput(input);', 'runtimeAdmission'),
    counter('runtime', 'this.enqueueRuntimeEvent(active, { type: "run_started",', 'runStarted'),
    counter('runtime', 'const planStore = createSessionPlanStore(this.sessionStore, session.id);', 'runtimePreparing', executing),
    counter('runtime', 'const memory = createMemoryContext(retrieveRelevantMemories(', 'runtimeContextReady', executing),
    counter('runtime', 'this.enqueueRuntimeEvent(active, { type: "run_completed",', 'runCompleted'),
    counter('runtime', 'this.enqueueRuntimeEvent(active, { type: "run_failed",', 'runFailed'),
    counter('runtime', 'this.enqueueRuntimeEvent(active, { type: "run_cancelled",', 'runCancelled'),
    counter('agent', 'const maxTurns = options.maxTurns ?? DEFAULT_MAX_TURNS;', 'agentEntered'),
    counter('agent', 'response = await options.model.respond(', 'agentTurns'),
    point('agent', 'options.onEvent?.(event);', `
      if (event.type === 'tool_started') inc('toolStarted');
      if (event.type === 'tool_completed') inc('toolCompleted');`, ['function emit(options, event)', 'function throwIfCancelled(options)']),
    counter('provider/codex', 'const fetchImpl = options.fetchImpl ?? fetch;', 'providerCreated'),
    counter('provider/codex', 'const failure = new ProviderRequestFailureBoundary();', 'providerStarted'),
    counter('provider/codex', 'const credentials = await options.credentials.getValidCredentials();', 'credentialsStarted'),
    counter('provider/codex', 'let reasoning = staticReasoning;', 'credentialsReady'),
    counter('provider/codex', 'const snapshot = await options.discoverModels(', 'reasoningStarted'),
    counter('provider/codex', 'if (snapshot.source === "stale"', 'reasoningReady'),
    httpStarted,
    point('provider/codex', 'if (!candidate.ok)', `inc('httpHeaders');
      s.lastHttpStatus = Number.isInteger(candidate.status) && candidate.status >= 100 && candidate.status <= 599 ? candidate.status : 0;`),
    counter('provider/codex', 'const errorBody = await response.text();', 'errorBodyStarted'),
    counter('provider/codex', 'failure.streamStarted();', 'streamStarted'),
    counter('provider/codex', 'const { done, value } = await reader.read();', 'streamReads'),
    counter('provider/codex', 'buffered += decoder.decode(value, { stream: !done });', 'streamReadCompleted'),
    counter('provider/codex', 'const index = streamEventIndex;', 'sseEvents'),
    counter('provider/codex', 'responseId = completed.id;', 'sseCompleted'),
    counter('provider/codex', 'toolCalls.push(toolCall);', 'sseTools'),
    counter('provider/codex', 'lastToolCalls = toolCalls;', 'providerResponseReady'),
    point('provider/codex', 'throw failure.finish(error, request.signal?.aborted);', `inc('providerRejected');
      if (request.signal?.aborted) inc('providerAborted');`),
    counter('provider/credential-store', 'const payload = await native().getPassword();', 'nativeStarted'),
    counter('provider/credential-store', 'if (!usable)', 'nativeRejected'),
  ];
  const nativeReadLine = locate('provider/credential-store', 'const payload = await native().getPassword();');
  if (sources['provider/credential-store'].split('\n')[nativeReadLine + 1]?.trim() !== 'usable = true;') {
    throw new Error('Packaged task diagnostic seam unavailable.');
  }
  breakpoints.push({ urlRegex: 'dist/provider/credential-store[.]js$', lineNumber: nativeReadLine + 1,
    condition: condition("inc('nativeCompleted');") });
  return {
    breakpoints,
    // An unobserved module is not a successful zero-count task. Native counters
    // are process-wide; provider credential counters belong to respond(), not
    // renderer metadata discovery. A pending stage is evidence, not its cause.
    snapshot: `(() => { const s = ${state}; if (!s) return { observed: false };
      if (![${fields.map(field => `s.${field}`).join(', ')}].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 1000000000)) return { observed: false };
      return { observed: true, ${fields.map(field => `${field}: s.${field}`).join(', ')} }; })()`,
  };
}
