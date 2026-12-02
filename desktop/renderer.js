/* Untrusted content is rendered as text only. No HTML/markdown execution. */
const $ = (id) => document.getElementById(id);
const display = window.dragonsWorkspace;
let session;
let sessionSummary = '';
let runId;
let approval;
let approvalHistory;
let previousApprovalPoint;
let busy = false;
let stopped = false;
let assistant;
let providers = [];
let connectedProviderIds = new Set();
let selectionEdited = false;
let defaultsVersion = 0;
let mayControl = true;
let refreshing = false;
let sessionLoads = 0;
let eventVersion = 0;
let submissionVersion = 0;
let submittedUser;
let liveRun;
let queuedReconciliation;
let sourceEpoch = 0;
let prefixPending = false;
let prefixView = 0;
const savedRows = [];
const modelDrafts = new Map();
let reasoningOptions = [];
let reasoningVersion = 0;
let reasoningLoading = false;
let modelsVersion = 0;
let modelsLoading = false;
let discoveredModels;
let modelsUnavailable = false;
const validModelId = (id) => typeof id === 'string' && /^[\x21-\x7e]{1,256}$/.test(id) && !['__proto__', 'prototype', 'constructor'].includes(id);
function validateModelSnapshot(result, provider) {
  return !!result && result.provider === provider && ['live', 'cache', 'stale', 'catalogue'].includes(result.source)
    && Array.isArray(result.models) && result.models.length <= 512
    && new Set(result.models.map((model) => model?.id)).size === result.models.length
    && result.models.every((model) => model && validModelId(model.id) && typeof model.label === 'string' && /^[\x20-\x7e]{1,256}$/.test(model.label)
      && Array.isArray(model.reasoningLevels) && model.reasoningLevels.length <= 7
      && model.reasoningLevels.every((level) => ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(level)));
}
function modelOptions() {
  const provider = providers.find((p) => p.id === $('provider').value);
  const snapshot = discoveredModels?.provider === provider?.id ? discoveredModels : undefined;
  const models = snapshot?.models ?? [...new Set([provider?.defaultModel, ...(Array.isArray(provider?.modelCatalogue) ? provider.modelCatalogue.slice(0, 128) : [])])].filter(validModelId).map((id) => ({ id, label: id }));
  display.options('model');
  if (!connectedProviderIds.has($('provider').value)) {
    display.notice('model-status', 'warning', 'Provider not connected. Connect it in Settings > Providers. Your current model and draft are kept.');
    return;
  }
  display.options('model', models.map(model => ({ value: model.id, label: model.label })));
  const source = { live: 'Live account list', cache: 'Cached account list', stale: 'Stale account list — refresh to retry', catalogue: 'Catalogue only — account availability unverified' }[snapshot?.source ?? 'catalogue'];
  const selected = $('model').value;
  display.notice('model-status', modelsLoading ? 'loading' : modelsUnavailable || snapshot?.source === 'stale' ? 'warning' : 'default', `${modelsLoading ? 'Loading models… ' : modelsUnavailable ? 'Model discovery unavailable. ' : ''}${source} · ${models.length} models. Access and quota are not guaranteed.${selected && !models.some((model) => model.id === selected) ? ' Current model kept; not in this list.' : ''}`);
}
function invalidateModels(keepSnapshot = false) {
  modelsVersion++; modelsLoading = false;
  if (!keepSnapshot) discoveredModels = undefined;
  modelsUnavailable = false; modelOptions();
}
async function refreshModels(force = false) {
  if (busy || refreshing || stopped || modelsLoading) return;
  // Settings owns its own account catalogue while visible; avoid competing for
  // the host's single bounded discovery request from a hidden model picker.
  if (window.location?.hash === '#/preferences') return;
  const provider = $('provider').value;
  if (!connectedProviderIds.has(provider) || !providers.some((item) => item.id === provider)) { modelOptions(); return; }
  const version = ++modelsVersion;
  const current = session;
  // Never retain a previous account's list after a failed auth-scoped refresh.
  discoveredModels = undefined; modelsUnavailable = false; modelsLoading = true;
  modelOptions(); controls();
  const valid = () => version === modelsVersion && provider === $('provider').value && current === session && !busy && !stopped;
  try {
    const result = await request({ type: 'settings_models', provider, ...(force ? { refresh: 'true' } : {}) });
    if (!valid()) return;
    if (!validateModelSnapshot(result, provider)) throw new Error('Invalid model metadata.');
    discoveredModels = result;
  } catch {
    if (valid()) modelsUnavailable = true;
  } finally {
    if (version === modelsVersion) { modelsLoading = false; modelOptions(); controls(); }
  }
}
async function refreshReasoning() {
  const version = ++reasoningVersion;
  const current = session;
  reasoningOptions = []; display.options('reasoning'); $('reasoning').value = '';
  if (!current || busy || stopped) { reasoningLoading = false; controls(); return; }
  reasoningLoading = true; controls();
  const valid = () => version === reasoningVersion && session === current && !busy && !stopped;
  try {
    const metadata = await request({ type: 'settings_models', provider: current.provider });
    if (!valid()) return;
    if (!validateModelSnapshot(metadata, current.provider)) throw new Error('Invalid model metadata.');
    const model = metadata.models.find((item) => item.id === current.model);
    const levels = metadata.source === 'stale' ? [] : model?.reasoningLevels ?? [];
    // Publish choices and status together, only after both reads still belong to this session.
    const result = await request({ type: 'slash', content: '/reasoning' });
    if (!valid()) return;
    reasoningOptions = [...new Set(['default', ...levels])].map((level) => ({ value: `/reasoning ${level}`, description: level === 'default' ? 'Provider default' : 'Supported by the attached model' }));
    display.options('reasoning', [
      { value: '', label: 'Choose effort…' },
      ...reasoningOptions.map(choice => ({ value: choice.value.slice(11), label: `${choice.value.slice(11)} — ${choice.description}` })),
    ]);
    display.notice('reasoning-status', metadata.source === 'stale' ? 'warning' : 'default', `${metadata.source === 'stale' ? 'Stale model metadata; only default is available. ' : ''}${result.text || 'Select an effort and apply explicitly.'}`);
  } catch {
    // Metadata failures must not replace the last run/approval error in the composer.
    if (valid()) { reasoningOptions = []; display.notice('reasoning-status', 'warning', 'Reasoning metadata unavailable. Refresh status to retry.'); }
  } finally { if (version === reasoningVersion) { reasoningLoading = false; controls(); } }
}
$('reasoning').onchange = controls;
$('apply-reasoning').onclick = async () => {
  const content = `/reasoning ${$('reasoning').value}`;
  if (busy || refreshing || stopped || reasoningLoading || !session || !reasoningOptions.some((c) => c.value === content)) return;
  const version = reasoningVersion;
  const current = session;
  busy = true; controls();
  try {
    const result = await request({ type: 'slash', content });
    if (stopped || version !== reasoningVersion || current !== session) return;
    display.notice('reasoning-status', 'default', result.text);
    message('assistant', result.text);
    // A text reply may describe a rejected save; always read authoritative host state.
    busy = !!runId;
    await refreshReasoning();
  } catch (error) { fail(error); }
  finally { busy = !!runId; controls(); }
};
let updateStatus;
let updateRequest = false;
let updateCancelRequest = false;
let updateRevision = 0;
let updatePoll = 0;
function updateControls() {
  const labels = { disabled: 'Updates disabled: no production trust root or source configured.', idle: 'Update check ready.', checking: 'Checking signed update metadata…', available: 'Verified update metadata available. Installation unavailable.', unavailable: 'Update check unavailable or rejected. No update installed.', preparing: 'Preparing verified update candidate… No update installed.', prepared: 'Update candidate prepared. Installation unavailable. No update installed.', cancelled: updateStatus?.canCheck === true ? 'Update operation cancelled.' : 'Update operation cancelled; cleanup pending…', closed: 'Update checks closed.' };
  display.notice('update-status', stopped || updateStatus?.state === 'unavailable' ? 'warning' : ['checking', 'preparing'].includes(updateStatus?.state) ? 'loading' : 'default', stopped ? 'Update status unavailable: disconnected.' : (labels[updateStatus?.state] || 'Update status unavailable.'));
  $('update-check').disabled = stopped || updateRequest || updateStatus?.canCheck !== true;
  $('update-prepare').disabled = stopped || updateRequest || updateStatus?.canPrepare !== true;
  $('update-cancel').disabled = stopped || updateCancelRequest || updateStatus?.canCancel !== true;
}
async function updateAction(type) {
  if (stopped || (type === 'update_check' && (updateRequest || updateStatus?.canCheck !== true)) || (type === 'update_prepare' && (updateRequest || updateStatus?.canPrepare !== true)) || (type === 'update_cancel' && (updateCancelRequest || updateStatus?.canCancel !== true))) return;
  if (type === 'update_cancel') updateCancelRequest = true;
  const revision = ++updateRevision;
  updateRequest = true; updateControls();
  try {
    const value = await request({ type });
    if (!stopped && revision === updateRevision) updateStatus = value;
  } catch { if (!stopped && revision === updateRevision) updateStatus = undefined; }
  finally {
    if (type === 'update_cancel') updateCancelRequest = false;
    if (revision === updateRevision) { updateRequest = false; updateControls(); }
  }
}
async function pollUpdate() {
  if (!stopped && !updateRequest && (['checking', 'preparing'].includes(updateStatus?.state) || updateStatus?.state === 'cancelled' && updateStatus?.canCheck !== true) && ++updatePoll % 20 === 0) await updateAction('update_status');
}
$('update-check').onclick = () => updateAction('update_check');
$('update-prepare').onclick = () => updateAction('update_prepare');
$('update-cancel').onclick = () => updateAction('update_cancel');
function controls() {
  if (prefixPending) busy = true;
  if (busy || stopped || refreshing || sessionLoads > 0) hideChoices();
  if ((busy || stopped) && modelsLoading) invalidateModels();
  if ((busy || stopped) && reasoningLoading) {
    reasoningVersion++; reasoningLoading = false; reasoningOptions = [];
    display.options('reasoning');
    display.notice('reasoning-status', 'warning', 'Reasoning refresh interrupted. Refresh status to retry.');
  }
  $('model-refresh').disabled = busy || refreshing || stopped || modelsLoading || !connectedProviderIds.has($('provider').value) || !providers.some((provider) => provider.id === $('provider').value);
  // React's idle subscribers perform host reads (notably ComposerContext's
  // transcript). Publish idle only after the controller's entire read sequence,
  // including attachment and reasoning, has released host admission.
  window.dragonsPresentation?.status({ busy: busy || refreshing || reasoningLoading || sessionLoads > 0, stopped });
  updateControls();
  $('reasoning').disabled = busy || refreshing || stopped || reasoningLoading || !session || !reasoningOptions.length;
  $('apply-reasoning').disabled = $('reasoning').disabled || !reasoningOptions.some((c) => c.value === `/reasoning ${$('reasoning').value}`);
  $('send').disabled = busy || refreshing || reasoningLoading || sessionLoads > 0 || stopped;
  $('cancel').disabled = !runId || !mayControl || stopped;
  $('refresh').disabled = !session || stopped;
  $('sessions-refresh').disabled = stopped;
  $('profiles-refresh').disabled = stopped || busy || refreshing;
  $('tasks-refresh').disabled = stopped || !session;
  $('mcp-refresh').disabled = stopped;
  $('skills-refresh').disabled = stopped;
  $('automation-refresh').disabled = stopped;
  $('memory-refresh').disabled = stopped;
  $('context-file').disabled = stopped || busy || refreshing || !session || !contextPath;
  $('files-pick').disabled = stopped || busy || refreshing || !session;
  for (const id of ['create', 'resume', 'provider', 'model']) $(id).disabled = busy || refreshing || sessionLoads > 0 || stopped;
  display.disableProviders(busy || refreshing || stopped);
  $('status').textContent = stopped ? 'Disconnected' : busy ? 'Running' : session ? 'Ready' : 'No session';
  $('approval').hidden = !approval || stopped;
}
async function request(message) {
  const reply = await window.dragons.request(message);
  if (!reply.ok) throw new Error(reply.error?.message || 'Request rejected.');
  return reply.value;
}
function fail(error) { display.notice('error', 'destructive', error instanceof Error ? error.message.slice(0, 500) : 'Client request failed.'); }
function message(role, text, presentation, preview) {
  return window.dragonsPresentation.message(role, text, presentation, preview);
}
// Retain only the bounded correlation needed to update already-displayed rows.
// A legacy locator is tied to its original revision; it cannot be matched across writes.
const savedId = id => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) && id.length === 36;
function rememberRow(role, id, sink, time) {
  const row = { role, id, sink, metadata: { time: time ?? null, branch: { state: 'unavailable', reason: 'unpersisted' } } };
  if (savedRows.length >= 80) savedRows.shift();
  savedRows.push(row); return row;
}
function invalidateSavedBindings() {
  for (const row of savedRows) {
    row.metadata = { time: row.metadata.time, branch: { state: 'unavailable', reason: 'unavailable' } }; row.preview = undefined;
    row.sink?.present(row.metadata);
  }
  publishedBoundaries.clear();
}
function matchSubmittedUser(ticket) {
  const completion = ticket?.completion;
  if (!completion || completion.runId !== ticket.runId || ticket !== submittedUser || stopped || completion.version !== eventVersion) return;
  const row = completion.row;
  row.sink = ticket.sink; row.sink.present(row.metadata, row.preview);
  submittedUser = undefined;
}
function committedRows(event) {
  const pair = event.committedMessages;
  if (!liveRun || liveRun.id !== event.runId || liveRun.owner !== session || liveRun.epoch !== sourceEpoch
    || !pair || !savedId(pair.user?.id) || !savedId(pair.assistant?.id) || pair.user.id === pair.assistant.id) return;
  if (assistant?.present) {
    const row = rememberRow('assistant', pair.assistant.id, assistant, { at: pair.assistant.at, provenance: 'host_completion' });
    row.sink.present(row.metadata);
  }
  // The completion event and the send admission reply may arrive in either order.
  // A local draft is not this run's saved user message until BOTH run IDs agree.
  if (submittedUser?.sink?.present && (!submittedUser.runId || submittedUser.runId === event.runId)) {
    const row = rememberRow('user', pair.user.id, undefined, { at: pair.user.at, provenance: 'host_submission' });
    submittedUser.completion = { runId: event.runId, version: eventVersion, row };
    matchSubmittedUser(submittedUser);
  }
}
async function refreshSavedRows(owner, version) {
  if (!savedRows.some(row => savedId(row.id))) return;
  const epoch = sourceEpoch;
  try {
    const view = await request({ type: 'session_transcript', sessionId: owner.id });
    if (stopped || runId || session !== owner || eventVersion !== version || sourceEpoch !== epoch || !Array.isArray(view?.messages) || view.messages.length > 80) return;
    const byId = new Map();
    for (const item of view.messages) if (savedId(item?.id)) byId.set(item.id, byId.has(item.id) ? null : item);
    for (const row of savedRows) {
      const item = byId.get(row.id);
      if (!item?.presentation || row.role !== item.role) continue;
      const branch = item.presentation.branch;
      if (branch?.state === 'available' && (branch.binding?.sessionId !== owner.id || branch.binding?.boundary?.kind !== 'message' || branch.binding.boundary.messageId !== row.id)) continue;
      row.metadata = item.presentation; row.preview = item.prefixPreview;
      row.sink?.present(row.metadata, row.preview);
    }
  } catch { /* The committed clock remains honest even when no fresh branch binding is available. */ }
}
async function useSession(value, keepDraft = false) {
  sessionLoads++; controls();
  try { await attachSession(value, keepDraft); }
  finally { sessionLoads--; controls(); }
}
async function attachSession(value, keepDraft) {
  const attachedVersion = ++eventVersion, epoch = ++sourceEpoch;
  savedRows.length = 0; submittedUser = undefined;
  publishedBoundaries.clear();
  if (!keepDraft) display.notice('prefix-notice', 'default', '');
  tasksVersion++;
  filesVersion++;
  display.notice('error', 'destructive', '');
  session = value; runId = undefined; approval = undefined; assistant = undefined;
  selectionEdited = false; defaultsVersion++;
  window.dragonsPresentation?.attachSession?.(value.id);
  window.dragonsPresentation?.model?.(value.model);
  display.rows('tasks-list'); display.notice('tasks-status', 'default', 'Select Tasks to see this session’s background tasks.');
  window.dragonsPresentation.reset();
  attachedFiles.clear();
  clearContextSelection();
  display.rows('files-list');
  display.notice('files-status', 'default', 'Select Files to browse this local workspace.');
  if (!keepDraft) $('prompt').value = '';
  sessionSummary = `${value.id} · ${value.provider} / ${value.model}`;
  display.notice('session', 'default', sessionSummary);
  $('resume-id').value = value.id;
  renderProviderChoices(value.provider); $('model').value = value.model;
  modelDrafts.set(value.provider, value.model); invalidateModels(discoveredModels?.provider === value.provider);
  await refresh(); controls();
  if (window.dragonsPresentation && !stopped && session === value && eventVersion === attachedVersion && sourceEpoch === epoch && !runId) {
    try {
      const view = await request({ type: 'session_transcript', sessionId: value.id });
      if (stopped || session !== value || eventVersion !== attachedVersion || sourceEpoch !== epoch || runId) return;
      if (Array.isArray(view.messages) && view.messages.length <= 80) {
        for (const item of view.messages) if (['user', 'assistant'].includes(item?.role) && typeof item.content === 'string' && item.content.length <= 16000) {
          const sink = message(item.role, item.content, item.presentation, item.prefixPreview);
          if (sink?.present) rememberRow(item.role, item.id, sink, item.presentation?.time);
        }
        const transcriptStatus = view.truncated ? 'bounded transcript (earlier content omitted)' : 'saved conversation restored';
        display.notice('session', view.truncated ? 'warning' : 'success', `${sessionSummary} · ${transcriptStatus}`);
      }
    } catch { /* Older hosts can restore context without a transcript view. */ }
  }
  if (window.dragonsPresentation?.sessionList) void refreshSessions();
}
async function refresh(reconcile = false) {
  if (!session || stopped || prefixPending) return;
  if (refreshing) {
    if (reconcile && !runId) queuedReconciliation = { owner: session, version: eventVersion, epoch: sourceEpoch };
    return;
  }
  const version = eventVersion;
  const sessionId = session.id;
  refreshing = true; controls();
  try {
  const status = await request({ type: 'status' });
  if (stopped || session?.id !== sessionId || (version !== eventVersion && status.activeRunId !== runId)) return;
  mayControl = !status.shared?.ownerClientId || status.shared.ownerClientId === status.shared.clientId;
  runId = status.activeRunId; busy = !!runId;
  if (!runId) approval = undefined;
  if (status.shared) {
    sessionSummary = `${session.id} · ${session.provider} / ${session.model} · revision ${status.shared.revision} · ${mayControl ? 'owner / ready' : 'observing'} · plan tasks ${status.session?.planTaskCount || 0}`;
    display.notice('session', 'default', sessionSummary);
  }
  await refreshTasks();
  if (stopped || session?.id !== sessionId || version !== eventVersion) return;
  if (!runId) await refreshReasoning();
  if (reconcile && !runId && !stopped && version === eventVersion && session?.id === sessionId) await refreshSavedRows(session, version);
  } finally {
    refreshing = false;
    const queued = queuedReconciliation; queuedReconciliation = undefined;
    if (queued && queued.owner === session && queued.version === eventVersion && queued.epoch === sourceEpoch && !stopped && !runId) await refresh(true);
    controls();
  }
}
$('refresh').onclick = () => refresh(true).catch(fail);
let kanbanVersion = 0;
const kanbanStages = [['todo', 'To do'], ['doing', 'Doing'], ['blocked', 'Blocked'], ['done', 'Done']];
function renderKanban(tasks) {
  display.board(kanbanStages.map(([status, label]) => ({
    id: status, label,
    cards: tasks.filter(task => task.status === status).map(task => ({
      id: task.id, title: task.title,
      description: `${task.assignee} · ${task.progress}% · rev ${task.revision}${task.handoffTo ? ` · offered to ${task.handoffTo}` : ''}\n${task.id}${task.dependsOn.length ? ` · depends on ${task.dependsOn.join(', ')}` : ''}`,
    })),
  })));
}
async function refreshKanban() {
  if (stopped) return;
  const version = ++kanbanVersion;
  $('kanban-refresh').disabled = true;
  display.notice('kanban-status', 'loading', 'Loading board…');
  try {
    const tasks = await request({ type: 'kanban_board' });
    if (stopped || version !== kanbanVersion) return;
    if (!Array.isArray(tasks)) throw new Error('Invalid Kanban board response.');
    renderKanban(tasks);
    display.notice('kanban-status', tasks.length ? 'default' : 'empty', `${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'} · refreshed`);
  } catch (error) {
    if (stopped || version !== kanbanVersion) return;
    display.board();
    display.notice('kanban-status', 'destructive', `Board unavailable: ${error.message || 'Unable to load'}`);
  } finally { if (version === kanbanVersion) $('kanban-refresh').disabled = stopped; }
}
$('kanban-refresh').onclick = () => refreshKanban();
let filesPath = '';
let filesVersion = 0;
let contextPath;
let contextKind;
let draggedFile;
function clearContextSelection() {
  contextPath = undefined; contextKind = undefined; draggedFile = undefined;
  display.preview();
  display.notice('preview-status', 'default', 'Select a file. Bounded text, PDF text and image preview; no automatic opener or upload.');
  $('context-file').disabled = true;
  $('context-file').textContent = 'Use as context';
}
const controllerPanes = new Set(['board', 'tools', 'files', 'git', 'branch', 'sessions', 'profiles', 'tasks', 'mcp', 'providers', 'skills', 'automation', 'memory']);
window.addEventListener('dragons:navigate-pane', (event) => {
  if (!controllerPanes.has(event.detail)) return;
  event.preventDefault();
  selectPane(event.detail);
});
function selectPane(name, load = true) {
  if (!controllerPanes.has(name)) return;
  if (name === 'tools') {
    window.dragonsPresentation?.showPane?.(null);
    document.querySelector?.('.conversation-tool:last-of-type')?.scrollIntoView?.({ block: 'nearest' });
    return;
  }
  window.dragonsPresentation?.showPane?.(name);
  if (name === 'files' && load && !stopped) void browseFiles(filesPath);
  if (name === 'git' && !stopped) void refreshGit();
  if (name === 'branch' && !stopped) { void refreshGitBranches(); void refreshGitWorktrees(); }
  if (name === 'sessions' && !stopped) void refreshSessions();
  if (name === 'profiles' && !stopped) void refreshProfiles();
  if (name === 'tasks' && !stopped) void refreshTasks();
  if (name === 'mcp' && !stopped) void refreshMcp();
  if (name === 'providers' && !stopped) renderProviders();
  if (name === 'skills' && !stopped) void refreshSkills();
  if (name === 'automation' && !stopped) void refreshAutomation();
  if (name === 'memory' && !stopped) void refreshMemory();
}
window.addEventListener('dragons:review-folder', (event) => {
  const path = event.detail?.path;
  if (stopped || typeof path !== 'string' || path.length > 512) return;
  selectPane('files', false);
  void browseFiles(path); // The host rechecks workspace containment on every read.
});
async function browseFiles(path) {
  if (stopped) return;
  const version = ++filesVersion;
  clearContextSelection();
  display.notice('files-status', 'loading', 'Loading files…');
  display.rows('files-list');

  display.notice('preview-status', 'default', 'Select a file. Bounded text, PDF text and image preview; no automatic opener or upload.');
  try {
    const listing = await request({ type: 'workspace_list', path });
    if (stopped || version !== filesVersion) return;
    if (!listing || !Array.isArray(listing.entries) || listing.entries.length > 100 || listing.path !== path) throw new Error();
    filesPath = path;
    $('files-path').textContent = '/' + path;
    $('files-up').disabled = !path;
    display.rows('files-list', listing.entries.map(entry => {
      if (!entry || typeof entry.name !== 'string' || typeof entry.path !== 'string'
        || !['file', 'directory'].includes(entry.kind)) throw new Error();
      return {
        key: entry.path, text: entry.name, title: entry.path, fileKind: entry.kind,
        activate: () => entry.kind === 'directory' ? browseFiles(entry.path) : previewFile(entry.path),
        ...(entry.kind === 'file' ? {
          dragStart(event) {
            if (!event.dataTransfer || !session || stopped || busy || refreshing) { event.preventDefault(); return; }
            draggedFile = { path: entry.path, session, version: filesVersion };
            event.dataTransfer.effectAllowed = 'copy';
            event.dataTransfer.setData('application/x-dragons-workspace', '1');
          },
          dragEnd() { draggedFile = undefined; },
        } : {}),
      };
    }));
    display.notice('files-status', listing.entries.length ? 'default' : 'empty', `${listing.entries.length} entries${listing.truncated ? ' · limited to 100' : ''}`);
    return true;
  } catch {
    if (stopped || version !== filesVersion) return;
    display.rows('files-list');
    display.notice('files-status', 'warning', 'Workspace files unavailable in this connection.');
  }
}
async function previewFile(path) {
  if (stopped) return;
  const version = ++filesVersion;
  clearContextSelection();
  display.notice('preview-status', 'loading', 'Loading preview…');

  try {
    const file = await request({ type: 'workspace_preview', path });
    if (stopped || version !== filesVersion) return;
    if (!file || file.path !== path || typeof file.mimeType !== 'string' || !Number.isSafeInteger(file.bytes)
      || file.bytes < 0 || (file.preview !== undefined && (typeof file.preview !== 'string' || file.preview.length > 2048))) throw new Error();
    const image = file.mimeType === 'image/png' || file.mimeType === 'image/jpeg';
    if (image && (file.preview !== undefined || file.bytes < 4 || file.bytes > 256 * 1024
      || typeof file.imageBase64 !== 'string' || file.imageBase64.length !== Math.ceil(file.bytes / 3) * 4
      || !/^[A-Za-z0-9+/]+={0,2}$/.test(file.imageBase64))) throw new Error();
    if (!image && file.imageBase64 !== undefined) throw new Error();
    display.notice('preview-status', 'default', `${file.path} · ${file.mimeType} · ${file.bytes} bytes${file.preview === undefined && !image ? ' · inline preview unavailable' : ''}`);
    display.preview(image ? { path, image: `data:${file.mimeType};base64,${file.imageBase64}` } : { path, text: file.preview });
    if (session && typeof path === 'string' && path.length > 0 && path.length <= 512 && !path.includes('\\') && !path.includes(':')
      && !path.includes('[REDACTED]') && !/[\p{C}()]/u.test(path)
      && path.split('/').every(part => part && !part.startsWith('.'))) {
      if (!image && file.bytes <= 16_384 && file.preview !== undefined
        && ['text/plain', 'text/markdown', 'text/csv', 'application/json'].includes(file.mimeType)) contextKind = 'file';
      else if (image && ((file.mimeType === 'image/png' && /\.png$/i.test(path))
        || (file.mimeType === 'image/jpeg' && /\.jpe?g$/i.test(path)))) contextKind = 'image';
      if (contextKind) {
        contextPath = path;
        $('context-file').textContent = contextKind === 'image' ? 'Use image as context' : 'Use text as context';
        controls();
      }
    }
    return file; // Validated bounded projection; attachment UI must not issue its own reads.
  } catch {
    if (stopped || version !== filesVersion) return;
    display.notice('preview-status', 'warning', 'Preview unavailable.');
  }
}
$('files-refresh').onclick = () => { void browseFiles(filesPath); };
$('files-up').onclick = () => { if (filesPath) void browseFiles(filesPath.split('/').slice(0, -1).join('/')); };
$('files-pick').onclick = async () => {
  if (stopped || busy || refreshing || !session || $('files-pick').disabled) return;
  const version = ++filesVersion;
  const owner = session;
  clearContextSelection();

  display.notice('preview-status', 'default', 'Choose a workspace file…');
  try {
    const selected = await request({ type: 'workspace_pick' });
    if (stopped || owner !== session || version !== filesVersion) return;
    if (!selected) { display.notice('preview-status', 'default', 'File selection cancelled.'); return; }
    if (typeof selected.path !== 'string' || selected.path.length > 512 || !selected.path
      || selected.path.includes('\\') || selected.path.includes(':') || /[\p{C}()]/u.test(selected.path)
      || selected.path.split('/').some(part => !part || part.startsWith('.'))) throw new Error();
    // Re-preview through the bounded host READ path; never trust picker response data or send automatically.
    await previewFile(selected.path);
  } catch {
    if (stopped || owner !== session || version !== filesVersion) return;
    display.notice('preview-status', 'warning', 'Workspace file selection unavailable.');
  }
};
function insertContextReference() {
  if (!contextPath || !contextKind || !session || stopped || busy || refreshing || $('context-file').disabled
    || $('prompt').value.trimStart().startsWith('/')) return;
  const draft = `@${contextKind}(${contextPath}) ${$('prompt').value}`;
  if (new TextEncoder().encode(draft).length > 65_536) return;
  $('prompt').value = draft; $('prompt').focus();
}
$('context-file').onclick = insertContextReference;
$('composer').ondragover = (event) => {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = draggedFile && !stopped ? 'copy' : 'none';
};
$('composer').ondrop = async (event) => {
  event.preventDefault();
  const source = draggedFile;
  draggedFile = undefined;
  if (!source || !session || session !== source.session || filesVersion !== source.version || stopped || busy || refreshing
    || !Array.from(event.dataTransfer?.types ?? []).includes('application/x-dragons-workspace')
    || event.dataTransfer.getData('application/x-dragons-workspace') !== '1') return;
  const version = filesVersion + 1;
  await previewFile(source.path);
  if (session === source.session && version === filesVersion && contextPath === source.path) insertContextReference();
};
let gitVersion = 0;
let gitDiffVersion = 0;
async function reviewGitDiff(path) {
  if (stopped) return;
  const version = ++gitDiffVersion;
  display.diff();
  display.notice('git-diff-status', 'loading', 'Loading diff…');
  try {
    const result = await request({ type: 'git_diff', path });
    if (stopped || version !== gitDiffVersion) return;
    if (!result || result.path !== path || typeof result.diff !== 'string' || result.diff.length > 24_000) throw new Error();
    display.diff(result.diff);
    display.notice('git-diff-status', 'default', `Diff for ${path} (read-only)`);
  } catch {
    if (stopped || version !== gitDiffVersion) return;
    display.diff();
    display.notice('git-diff-status', 'warning', 'Diff unavailable or excluded.');
  }
}
async function refreshGit() {
  if (stopped) return;
  const version = ++gitVersion;
  display.notice('git-status', 'loading', 'Loading changes…');
  display.rows('git-list');
  gitDiffVersion++; display.diff(); display.notice('git-diff-status', 'default', 'Select a tracked change to review its diff.');
  $('git-refresh').disabled = true;
  try {
    const result = await request({ type: 'git_status' });
    if (stopped || version !== gitVersion) return;
    if (!result || !Array.isArray(result.entries) || result.entries.length > 100 || typeof result.truncated !== 'boolean') throw new Error();
    display.rows('git-list', result.entries.map(entry => {
      if (!entry || typeof entry.path !== 'string' || entry.path.length > 512 || typeof entry.status !== 'string'
        || !/^[ MADRCUT?!]{2}$/.test(entry.status)) throw new Error();
      return { key: entry.path, text: `${entry.status} ${entry.path}`, title: entry.path,
        gitStatus: entry.status.trim(), disabled: /[?RCU]/.test(entry.status),
        activate: /[?RCU]/.test(entry.status) ? undefined : () => reviewGitDiff(entry.path),
      };
    }));
    display.notice('git-status', result.entries.length ? 'default' : 'empty', `${result.entries.length} changed paths${result.truncated ? ' · limited to 100' : ''}`);
  } catch {
    if (stopped || version !== gitVersion) return;
    display.rows('git-list'); display.notice('git-status', 'warning', 'Git changes unavailable in this connection or workspace.');
  } finally { if (version === gitVersion) $('git-refresh').disabled = stopped; }
}
$('git-refresh').onclick = () => { void refreshGit(); };
let gitWorktreesVersion = 0;
async function refreshGitWorktrees() {
  if (stopped) return;
  const version = ++gitWorktreesVersion;
  display.rows('git-worktrees-list');
  display.notice('git-worktrees-status', 'loading', 'Loading worktrees…');
  $('git-worktrees-refresh').disabled = true;
  try {
    const result = await request({ type: 'git_worktrees' });
    if (stopped || version !== gitWorktreesVersion) return;
    if (!result || !Array.isArray(result.names) || result.names.length > 100 || typeof result.truncated !== 'boolean'
      || result.names.some((name) => typeof name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(name))) throw new Error();
    display.rows('git-worktrees-list', result.names.map(name => ({ key: name, text: name })));
    display.notice('git-worktrees-status', result.names.length ? 'default' : 'empty', `${result.names.length} isolated worktrees${result.truncated ? ' · limited to 100' : ''}`);
  } catch {
    if (stopped || version !== gitWorktreesVersion) return;
    display.rows('git-worktrees-list'); display.notice('git-worktrees-status', 'warning', 'Worktrees unavailable in this connection or workspace.');
  } finally { if (version === gitWorktreesVersion) $('git-worktrees-refresh').disabled = stopped; }
}
$('git-worktrees-refresh').onclick = () => { void refreshGitWorktrees(); };
let gitBranchesVersion = 0;
async function refreshGitBranches() {
  if (stopped) return;
  const version = ++gitBranchesVersion;
  display.rows('git-branches-list');
  display.notice('git-branches-status', 'loading', 'Loading branches…');
  $('git-branches-refresh').disabled = true;
  try {
    const result = await request({ type: 'git_branches' });
    if (stopped || version !== gitBranchesVersion) return;
    if (!result || !Array.isArray(result.entries) || result.entries.length > 100 || typeof result.detached !== 'boolean'
      || typeof result.truncated !== 'boolean' || result.entries.some((entry) => !entry || typeof entry.name !== 'string'
        || !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,511}$/.test(entry.name) || typeof entry.current !== 'boolean')) throw new Error();
    display.rows('git-branches-list', result.entries.map(entry => ({
      key: entry.name, text: entry.name, ...(entry.current ? { badge: 'current' } : {}),
    })));
    display.notice('git-branches-status', result.entries.length ? 'default' : 'empty', `${result.detached ? 'Detached HEAD · ' : ''}${result.entries.length} local branches${result.truncated ? ' · limited to 100' : ''}`);
  } catch {
    if (!stopped && version === gitBranchesVersion) display.notice('git-branches-status', 'warning', 'Branches unavailable in this connection or workspace.');
  } finally { if (version === gitBranchesVersion) $('git-branches-refresh').disabled = stopped; }
}
$('git-branches-refresh').onclick = () => { void refreshGitBranches(); };

let sessionsVersion = 0;
async function refreshSessions(completedRun) {
  const attached = () => !completedRun || (completedRun.owner === session && completedRun.epoch === sourceEpoch);
  if (stopped || !attached()) return;
  const version = ++sessionsVersion;
  const current = () => !stopped && attached() && version === sessionsVersion;
  if (!completedRun) {
    display.notice('sessions-status', 'loading', 'Loading saved sessions…');
    display.rows('sessions-list');
    $('sessions-refresh').disabled = true;
  }
  try {
    const entries = await request({ type: 'session_list' });
    if (!current()) return;
    if (!Array.isArray(entries) || entries.length > 100) throw new Error();
    const rows = entries.map(entry => {
      if (!entry || typeof entry.id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(entry.id)
        || typeof entry.provider !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(entry.provider)
        || typeof entry.updatedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.updatedAt)) throw new Error();
      return { key: entry.id, text: `${entry.id} · ${entry.provider} · ${entry.updatedAt}`,
        activate() { if (busy || refreshing || stopped) return; $('resume-id').value = entry.id; void $('resume').onclick(); },
      };
    });
    display.rows('sessions-list', rows);
    display.notice('sessions-status', entries.length ? 'default' : 'empty', `${entries.length} saved sessions${entries.length === 100 ? ' · limited to 100' : ''}`);
    window.dragonsPresentation?.sessionList?.(entries);
  } catch {
    if (!current()) return;
    // An opportunistic read must not erase the last known titles on failure.
    if (completedRun) { display.notice('sessions-status', 'warning', 'Could not refresh saved sessions.'); return; }
    display.rows('sessions-list'); display.notice('sessions-status', 'warning', 'Saved sessions unavailable in this connection.');
    window.dragonsPresentation?.sessionList?.(null);
  } finally { if (version === sessionsVersion) $('sessions-refresh').disabled = stopped; }
}
$('sessions-refresh').onclick = () => { void refreshSessions(); };
let profilesVersion = 0;
function canSwitchProfile(composerCommand = false) {
  const check = new Event('dragons:check-profile-draft', { cancelable: true });
  window.dispatchEvent(check);
  if ((!composerCommand && $('prompt').value.length) || check.defaultPrevented || window.dragonsPresentation?.hasSettingsDraft?.()) {
    const text = 'Profile not switched. Save or clear your draft or unsaved settings first.';
    display.notice('profiles-status', 'warning', text);
    window.dragonsPresentation?.notify?.(text);
    return false;
  }
  return true;
}
async function refreshProfiles() {
  if (stopped || busy || refreshing) return;
  const version = ++profilesVersion;
  display.notice('profiles-status', 'loading', 'Loading profiles…');
  display.rows('profiles-list');
  $('profiles-refresh').disabled = true;
  try {
    const result = await request({ type: 'profile_list' });
    if (stopped || version !== profilesVersion) return;
    const validName = name => typeof name === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(name);
    if (!result || !validName(result.current) || !Array.isArray(result.names) || result.names.length > 100
      || !result.names.includes(result.current) || result.names.some(name => !validName(name))
      || new Set(result.names).size !== result.names.length) throw new Error();
    display.rows('profiles-list', result.names.map(name => ({
      key: name, text: name, badge: name === result.current ? 'running' : undefined,
      profileName: name, disabled: name === result.current,
      async activate() {
        if (name === result.current || busy || refreshing || stopped || !canSwitchProfile()) return;
        profilesVersion++;
        $('root').inert = true;
        busy = true; controls();
        display.notice('profiles-status', 'loading', `Selecting ${name}…`);
        try {
          const reply = await request({ type: 'slash', content: `/profile select ${name}` });
          if (reply?.kind !== 'restart') throw new Error('Profile selection unavailable.');
          stopped = true; session = undefined; runId = undefined; approval = undefined;
          display.notice('profiles-status', 'default', reply.text);
        } catch (error) {
          display.notice('profiles-status', 'warning', 'Profile selection unavailable; restart Desktop if the connection closed.');
          fail(error);
        } finally { $('root').inert = false; busy = !!runId; controls(); }
      },
    })));
    display.notice('profiles-status', 'default', `${result.names.length} profiles · running: ${result.current}`);
    window.dragonsPresentation?.profileList?.(result);
  } catch {
    if (stopped || version !== profilesVersion) return;
    display.rows('profiles-list'); display.notice('profiles-status', 'warning', 'Profiles unavailable in this connection.');
    window.dragonsPresentation?.profileList?.(null);
  } finally { if (version === profilesVersion) $('profiles-refresh').disabled = stopped || busy || refreshing; }
}
$('profiles-refresh').onclick = () => { void refreshProfiles(); };
let tasksVersion = 0;
async function refreshTasks() {
  const version = ++tasksVersion;
  const sessionId = session?.id;
  display.rows('tasks-list');
  if (!sessionId || stopped) {
    display.notice('tasks-status', stopped ? 'warning' : 'default', stopped ? 'Tasks unavailable after disconnect.' : 'Create or resume a session to see its background tasks.');
    return;
  }
  display.notice('tasks-status', 'loading', 'Loading background tasks…');
  $('tasks-refresh').disabled = true;
  try {
    const tasks = await request({ type: 'background' });
    if (stopped || session?.id !== sessionId || version !== tasksVersion) return;
    if (!Array.isArray(tasks) || tasks.length > 100 || tasks.some(task => !task || task.sessionId !== sessionId
      || typeof task.id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(task.id)
      || !['queued', 'running', 'completed', 'failed', 'cancelled'].includes(task.state)
      || typeof task.createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(task.createdAt))) throw new Error();
    display.rows('tasks-list', tasks.map(task => ({
      key: task.id, text: task.id, badge: task.state, description: task.createdAt,
    })));
    display.notice('tasks-status', tasks.length ? 'default' : 'empty', `${tasks.length} background tasks in this session`);
  } catch {
    if (stopped || session?.id !== sessionId || version !== tasksVersion) return;
    display.rows('tasks-list'); display.notice('tasks-status', 'warning', 'Background tasks unavailable in this connection.');
  } finally { if (version === tasksVersion) $('tasks-refresh').disabled = stopped || !session; }
}
$('tasks-refresh').onclick = () => { void refreshTasks(); };
let mcpVersion = 0;
async function refreshMcp() {
  if (stopped) return;
  const version = ++mcpVersion;
  display.rows('mcp-list'); display.notice('mcp-status', 'loading', 'Loading MCP servers…');
  $('mcp-refresh').disabled = true;
  try {
    const servers = await request({ type: 'mcp_status' });
    if (stopped || version !== mcpVersion) return;
    if (!Array.isArray(servers) || servers.length > 100 || servers.some(server => !server
      || typeof server.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(server.id)
      || !['connected', 'disconnected'].includes(server.state) || !['stdio', 'http'].includes(server.transport)
      || !Number.isSafeInteger(server.toolCount) || server.toolCount < 0)) throw new Error();
    display.rows('mcp-list', servers.map(server => ({
      key: server.id, text: server.id, badge: server.state, description: `${server.transport} · ${server.toolCount} tools`,
    })));
    display.notice('mcp-status', servers.length ? 'default' : 'empty', `${servers.length} configured servers${servers.length === 100 ? ' · limited to 100' : ''}`);
  } catch {
    if (stopped || version !== mcpVersion) return;
    display.rows('mcp-list'); display.notice('mcp-status', 'warning', 'MCP status unavailable in this connection.');
  } finally { if (version === mcpVersion) $('mcp-refresh').disabled = stopped; }
}
$('mcp-refresh').onclick = () => { void refreshMcp(); };
let skillsVersion = 0;
async function refreshSkills() {
  if (stopped) return;
  const version = ++skillsVersion;
  display.rows('skills-list'); display.notice('skills-status', 'loading', 'Loading skills…');
  $('skills-refresh').disabled = true;
  try {
    const skills = await request({ type: 'skill_list' });
    if (stopped || version !== skillsVersion) return;
    if (!Array.isArray(skills) || skills.length > 100 || skills.some(skill => !skill
      || typeof skill.id !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(skill.id)
      || !['USER', 'PROJECT'].includes(skill.scope))) throw new Error();
    display.rows('skills-list', skills.map(skill => ({
      key: skill.id, text: skill.id, badge: skill.scope,
    })));
    display.notice('skills-status', skills.length ? 'default' : 'empty', `${skills.length} local skills${skills.length === 100 ? ' · limited to 100' : ''}`);
  } catch {
    if (stopped || version !== skillsVersion) return;
    display.rows('skills-list'); display.notice('skills-status', 'warning', 'Skills unavailable in this connection.');
  } finally { if (version === skillsVersion) $('skills-refresh').disabled = stopped; }
}
$('skills-refresh').onclick = () => { void refreshSkills(); };
let automationVersion = 0;
async function refreshAutomation() {
  if (stopped) return;
  const version = ++automationVersion;
  display.rows('automation-list'); display.notice('automation-status', 'loading', 'Loading automation…');
  $('automation-refresh').disabled = true;
  try {
    const tasks = await request({ type: 'automation_list' });
    if (stopped || version !== automationVersion) return;
    if (!Array.isArray(tasks) || tasks.length > 100 || tasks.some(task => !task || typeof task.id !== 'string'
      || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(task.id)
      || !['active', 'paused', 'finished'].includes(task.state) || !['cron', 'once'].includes(task.kind)
      || (task.nextRunAt !== undefined && (typeof task.nextRunAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(task.nextRunAt))))) throw new Error('Invalid automation');
    display.rows('automation-list', tasks.map(task => ({
      key: task.id, text: task.id, badge: task.state, description: `${task.kind}${task.nextRunAt ? ` · ${task.nextRunAt}` : ''}`,
    })));
    display.notice('automation-status', tasks.length ? 'default' : 'empty', `${tasks.length} scheduled tasks${tasks.length === 100 ? ' · limited to 100' : ''}`);
  } catch {
    if (stopped || version !== automationVersion) return;
    display.rows('automation-list'); display.notice('automation-status', 'warning', 'Automation unavailable in this connection.');
  } finally { if (version === automationVersion) $('automation-refresh').disabled = stopped; }
}
$('automation-refresh').onclick = () => { void refreshAutomation(); };
let memoryVersion = 0;
async function refreshMemory() {
  if (stopped) return;
  const version = ++memoryVersion;
  display.rows('memory-list'); display.notice('memory-status', 'loading', 'Loading memory…');
  $('memory-refresh').disabled = true;
  try {
    const entries = await request({ type: 'memory_list' });
    if (stopped || version !== memoryVersion) return;
    if (!Array.isArray(entries) || entries.length > 100 || entries.some(entry => !entry || typeof entry.id !== 'string'
      || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(entry.id)
      || !['USER', 'PROJECT'].includes(entry.scope) || typeof entry.createdAt !== 'string'
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.createdAt))) throw new Error('Invalid memory');
    display.rows('memory-list', entries.map(entry => ({
      key: entry.id, text: entry.id, badge: entry.scope, description: entry.createdAt,
    })));
    display.notice('memory-status', entries.length ? 'default' : 'empty', `${entries.length} memory entries${entries.length === 100 ? ' · limited to 100' : ''}`);
  } catch {
    if (stopped || version !== memoryVersion) return;
    display.rows('memory-list'); display.notice('memory-status', 'warning', 'Memory unavailable in this connection.');
  } finally { if (version === memoryVersion) $('memory-refresh').disabled = stopped; }
}
$('memory-refresh').onclick = () => { void refreshMemory(); };
function renderProviders() {
  const rows = [];
  for (const provider of providers.filter((item) => connectedProviderIds.has(item.id)).slice(0, 100)) {
    if (!provider || typeof provider.id !== 'string' || typeof provider.label !== 'string'
      || typeof provider.defaultModel !== 'string' || !['api-key', 'oauth', 'none'].includes(provider.credentialRequirement)) continue;
    rows.push({
      key: provider.id, text: 'Select',
      description: `${provider.label.slice(0, 120)} · ${provider.id.slice(0, 100)} · ${provider.defaultModel.slice(0, 256)} · ${provider.credentialRequirement === 'api-key' ? 'API key' : provider.credentialRequirement === 'oauth' ? 'OAuth' : 'No credential'}`,
      activate() {
        if (busy || refreshing || stopped) return;
        $('provider').value = provider.id; $('provider').onchange();
      },
    });
  }
  display.rows('providers-list', rows);
  display.notice('providers-status', rows.length ? 'default' : 'empty', `${rows.length} connected providers${connectedProviderIds.size > 100 ? ' · limited to 100' : ''} · model access not verified · manage connections in Settings > Providers`);
}
function renderProviderChoices(selected = $('provider').value) {
  const choices = providers.filter(item => connectedProviderIds.has(item.id)).map(provider => ({ value: provider.id, label: provider.label }));
  if (!selected || !connectedProviderIds.has(selected)) choices.unshift({ value: selected || '', disabled: true,
    label: selected ? `${providers.find(item => item.id === selected)?.label || selected} (not connected)` : 'Connect a provider in Settings…',
  });
  display.options('provider', choices);
  $('provider').value = selected || '';
}
function applyConnections(value) {
  if (stopped) return;
  const entries = value?.providers;
  const valid = Array.isArray(entries) && entries.length <= 128 && entries.every((item) => item && typeof item.id === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(item.id) && typeof item.connected === 'boolean')
    && new Set(entries.map((item) => item.id)).size === entries.length;
  connectedProviderIds = new Set(valid ? entries.filter((item) => item.connected).map((item) => item.id) : []);
  renderProviderChoices(); invalidateModels(); renderProviders(); controls();
  void refreshModels();
}
async function refreshSavedDefaults() {
  const version = ++defaultsVersion;
  if (session || selectionEdited || $('prompt').value.trim() || stopped) return;
  try {
    const settings = await request({ type: 'settings_read' });
    const defaults = settings?.defaults;
    if (version !== defaultsVersion || session || selectionEdited || $('prompt').value.trim() || stopped) return;
    if (defaults && providers.some((provider) => provider.id === defaults.provider) && validModelId(defaults.model)) {
      renderProviderChoices(defaults.provider); $('model').value = defaults.model;
      modelDrafts.set(defaults.provider, defaults.model); invalidateModels(); void refreshModels();
    }
  } catch { /* New-session admission still reads authoritative host defaults. */ }
}
$('provider').onchange = () => {
  if (busy || refreshing || stopped) return;
  selectionEdited = true; defaultsVersion++;
  $('model').value = modelDrafts.get($('provider').value) ?? providers.find((p) => p.id === $('provider').value)?.defaultModel ?? '';
  invalidateModels(); controls(); void refreshModels();
};
$('model').oninput = () => { selectionEdited = true; defaultsVersion++; modelDrafts.set($('provider').value, $('model').value); modelOptions(); };
$('model-refresh').onclick = () => refreshModels(true);
window.addEventListener('dragons:account-changed', () => {
  connectedProviderIds = new Set(); renderProviderChoices();
  invalidateModels();
  reasoningVersion++; reasoningLoading = false; reasoningOptions = [];
  display.options('reasoning');
  display.notice('reasoning-status', 'default', 'Account changed. Refresh status to reload attached-model reasoning.');
  display.notice('model-status', 'default', 'Account changed. Refresh models to reload account choices. Current model kept; access and quota are not guaranteed.');
  controls();
});
window.addEventListener('dragons:connections-updated', (event) => applyConnections(event.detail));
window.addEventListener('dragons:defaults-saved', () => { void refreshSavedDefaults(); });
window.addEventListener('hashchange', () => { if (window.location?.hash !== '#/preferences') void refreshModels(); });
$('create').onclick = async () => {
  if (busy || refreshing || sessionLoads > 0 || stopped) return;
  if ($('prompt').value.trim()) { fail(new Error('Send or clear your draft before changing sessions.')); return; }
  busy = true; controls();
  try { await useSession(await request({ type: 'create', ...(selectionEdited && $('provider').value ? { provider: $('provider').value } : {}), ...(selectionEdited && $('model').value ? { model: $('model').value } : {}) })); }
  catch (error) { fail(error); } finally { busy = !!runId; controls(); }
};
async function resumeSession(id, openPrefix) {
  if (busy || refreshing || sessionLoads > 0 || stopped) return false;
  if (openPrefix && !openPrefix()) return false;
  if (openPrefix ? $('prompt').value : $('prompt').value.trim()) { fail(new Error('Send or clear your draft before changing sessions.')); return false; }
  busy = true; controls();
  try {
    const value = await request({ type: 'resume', sessionId: id });
    if (stopped || openPrefix && (!openPrefix() || value?.id !== id)) return false;
    await useSession(value, !!openPrefix);
    return !stopped && session?.id === id;
  } catch (error) { if (!openPrefix || openPrefix()) fail(error); return false; } finally { busy = !!runId; controls(); }
}
$('resume').onclick = () => resumeSession($('resume-id').value.trim());
// Same-document presentation delegate only; the existing host resume validates
// the target. It neither creates a session nor starts a run.
window.addEventListener('dragons:snapshot-open', (event) => {
  if (typeof event.detail?.sessionId !== 'string' || typeof event.detail?.complete !== 'function') return;
  void resumeSession(event.detail.sessionId).then(event.detail.complete);
});
async function managedSession(command) {
  if (busy || refreshing || sessionLoads > 0 || stopped) return;
  if ($('prompt').value.trim()) { fail(new Error('Send or clear your draft before changing sessions.')); return; }
  busy = true; controls();
  let resumedSource;
  try {
    // Keep host attachment authoritative: branching another listed session first
    // resumes it through the existing guarded controller, under the same busy lock.
    if (command.type === 'session_branch' && session?.id !== command.sessionId) {
      resumedSource = await request({ type: 'resume', sessionId: command.sessionId });
      if (stopped) return;
    }
    const result = await request(command);
    if (stopped) return;
    await useSession(result.session);
    if (result.bot?.instructions && session?.id === result.session.id) {
      $('prompt').value = result.bot.instructions.slice(0, 8000);
      $('prompt').dispatchEvent(new Event('input', { bubbles: true }));
      $('prompt').focus();
    }
  } catch (error) {
    // Refresh only after branching: refresh releases busy. On failure, display
    // the source session to keep the UI aligned with the host's attachment.
    if (resumedSource && !stopped) {
      try { await useSession(resumedSource); } catch { /* Report the original failure. */ }
    }
    fail(error);
  } finally { busy = !!runId; controls(); }
}
window.addEventListener('dragons:bot-start', (event) => {
  if (typeof event.detail?.id === 'string') void managedSession({ type: 'bot_start', id: event.detail.id });
});
window.addEventListener('dragons:session-branch', (event) => {
  if (typeof event.detail?.sessionId === 'string') void managedSession({ type: 'session_branch', sessionId: event.detail.sessionId });
});
// The event conveys the confirmed display selection, never an IPC binding or target.
const workspaceRoute = () => ['', '#', '#/'].includes(window.location?.hash ?? '');
const publishedBoundaries = new Set();
function invalidatePrefixView() { prefixView++; display.notice('prefix-notice', 'default', ''); }
function invalidatePrefixSource() {
  invalidatePrefixView(); sourceEpoch++; invalidateSavedBindings();
  savedRows.length = 0; submittedUser = undefined;
}
window.addEventListener('hashchange', invalidatePrefixView);
window.addEventListener('dragons:account-changed', invalidatePrefixSource);
const offPrefixPane = window.dragonsPresentation?.pane?.listen(invalidatePrefixView);
const offPrefixProfile = window.dragonsPresentation?.profiles?.listen((next, previous) => {
  if (next?.current !== previous?.current) invalidatePrefixSource();
});
window.addEventListener('pagehide', () => { offPrefixPane?.(); offPrefixProfile?.(); });
async function branchMessage(detail) {
  const ui = window.dragonsPresentation;
  if (!session || !workspaceRoute() || stopped || busy || runId || approval || !mayControl || prefixPending || refreshing || reasoningLoading || sessionLoads
    || !detail || typeof detail.messageId !== 'string' || !Number.isSafeInteger(detail.lifecycle)
    || !ui?.messageBinding || !ui.prefixResult || !window.crypto?.randomUUID) return;
  if ($('prompt').value) { fail(new Error('Send or clear your draft before branching.')); return; }
  const { messageId, lifecycle } = detail;
  const expected = ui.messageBinding(messageId, lifecycle);
  const owner = session;
  if (!expected || expected.sessionId !== owner.id || expected.sourceId !== owner.id) return;
  const pin = JSON.stringify(expected);
  if (publishedBoundaries.has(pin)) return;
  const version = eventVersion, view = prefixView;
  const current = () => !stopped && mayControl && !runId && session === owner && version === eventVersion && prefixView === view && workspaceRoute()
    && JSON.stringify(ui.messageBinding(messageId, lifecycle)) === pin;
  const body = { version: 1, requestId: window.crypto.randomUUID(), expected, confirmed: true };
  prefixPending = busy = true; controls();
  display.notice('prefix-notice', 'loading', 'Creating new chat…');
  // A lost/malformed reply is not safe to republish. Bound recovery state to this attachment.
  publishedBoundaries.add(pin);
  try {
    const reply = await window.dragons.request({ type: 'session_branch_prefix', sessionId: owner.id, content: JSON.stringify(body) });
    if (!current()) return;
    if (reply?.ok === false && ['BUSY', 'STALE_SESSION', 'INVALID_MESSAGE', 'NO_SESSION'].includes(reply.error?.code)) {
      publishedBoundaries.delete(pin); display.notice('prefix-notice', 'destructive', `Host rejected creation (${reply.error.code}).`); return;
    }
    if (reply?.ok !== true) throw new Error();
    const result = ui.prefixResult(reply.value, body);
    if (!result.ok && result.code !== 'COMMIT_UNKNOWN') {
      publishedBoundaries.delete(pin); display.notice('prefix-notice', 'destructive', `New chat not created (${result.code}).`); return;
    }
    const targetId = result.targetId;
    const outcome = result.ok
      ? `New chat created: ${targetId}.${result.durability === 'unconfirmed' ? ' Durability unconfirmed.' : ''} No run started. `
      : `Publication unknown. Target ${targetId} may exist. Check saved sessions; do not repeat creation. `;
    display.notice('prefix-notice', result.ok ? 'success' : 'warning', outcome, {
      label: result.ok ? 'Open new chat' : 'Check saved sessions', async activate() {
      if (!current() || runId || busy || refreshing || sessionLoads || reasoningLoading) return;
      if (!result.ok) { selectPane('sessions'); return; }
      const opened = await resumeSession(targetId, current);
      if (opened && !stopped && session?.id === targetId && view === prefixView) {
        display.notice('prefix-notice', 'success', `Opened new chat ${targetId}.${result.durability === 'unconfirmed' ? ' Durability unconfirmed.' : ''} No run started.`);
      }
      },
    });
  } catch {
    if (current()) display.notice('prefix-notice', 'warning', 'Publication unknown. Check saved sessions before taking further action; do not repeat creation.');
  } finally {
    prefixPending = false;
    busy = !!runId; controls();
    if (!current()) display.notice('prefix-notice', 'default', '');
  }
}
window.addEventListener('dragons:branch-message', event => { void branchMessage(event.detail); });
// Host-generated command metadata only; completion never calls send or executes a command.
let choiceVersion = 0;
function hideChoices() { choiceVersion++; display.suggestions(null); }
async function updateChoices() {
  const content = $('prompt').value; const version = ++choiceVersion;
  if (!content.startsWith('/') || busy || refreshing || stopped) { hideChoices(); return; }
  try {
    const reply = await window.dragons.request({ type: 'choices', content, ...(session?.provider ? { provider: session.provider } : {}) });
    if (version !== choiceVersion || $('prompt').value !== content || busy || stopped) return;
    const choices = reply.ok && Array.isArray(reply.value) ? reply.value.slice(0, 32).filter(choice =>
      typeof choice?.value === 'string' && typeof choice.description === 'string') : [];
    if (!choices.length) { hideChoices(); return; }
    display.suggestions({ items: choices.map(choice => ({ value: choice.value, label: choice.description })), dismiss: hideChoices,
      select(value) {
        if (version !== choiceVersion || $('prompt').value !== content || busy || refreshing || stopped || !choices.some(choice => choice.value === value)) return;
        $('prompt').value = value + ' '; hideChoices(); $('prompt').focus(); void updateChoices();
      },
    });
  } catch { if (version === choiceVersion) hideChoices(); }
}
$('prompt').oninput = () => { void updateChoices(); };
$('composer').onsubmit = async (event) => {
  hideChoices();
  event.preventDefault(); if (busy || refreshing || reasoningLoading || sessionLoads > 0 || stopped || !$('prompt').value.trim()) return;
  display.notice('error', 'destructive', '');
  const slash = $('prompt').value.trimStart().startsWith('/');
  const selectsProfile = /^\s*\/profile\s+select(?:\s|$)/.test($('prompt').value);
  if (selectsProfile && !canSwitchProfile(true)) return;
  if (!slash && !session) { fail(new Error('Create a session first, or run /help.')); return; }
  if (selectsProfile) $('root').inert = true;
  const version = ++submissionVersion;
  const currentSession = session;
  eventVersion++;
  busy = true; mayControl = true; assistant = undefined; controls();
  const content = $('prompt').value; $('prompt').value = '';
  const changesAccount = slash && ['/login', '/logout', '/auth'].includes(content.trim().split(/\s+/)[0]);
  if (changesAccount) window.dispatchEvent(new Event('dragons:account-changed'));
  if (!slash) invalidateSavedBindings();
  const ticket = slash ? undefined : { sink: message('user', content), epoch: sourceEpoch };
  submittedUser = ticket;
  let admitted = false;
  try {
    const result = await request(slash ? { type: 'slash', content } : { type: 'send', sessionId: session.id, content,
      ...($('run-mode') ? { mode: $('run-mode').value } : {}), ...($('run-tools') ? { tools: $('run-tools').value } : {}) });
    admitted = true;
    if (stopped || version !== submissionVersion || session !== currentSession) return;
    // Checkpoint/rollback slash replies are run admission, not assistant text.
    // Events may start or finish the run before IPC returns; never resurrect it.
    if (typeof result.runId === 'string' && result.sessionId === session?.id) {
      if (ticket && ticket === submittedUser) { ticket.runId = result.runId; matchSubmittedUser(ticket); }
      if (busy && ticket?.finishedRun !== result.runId && (!runId || runId === result.runId)) {
        runId = result.runId;
        if (ticket?.epoch === sourceEpoch) liveRun = { id: runId, owner: session, epoch: sourceEpoch };
      }
    } else if (result.kind === 'session') await useSession(result.session);
    else {
      message('assistant', result.text);
      if (content.trimStart().startsWith('/kanban ')) void refreshKanban();
      if (content.trim().split(/\s+/)[0] === '/reasoning') { busy = !!runId; await refreshReasoning(); }
      if (result.kind === 'restart') { stopped = true; session = undefined; runId = undefined; approval = undefined; }
    }
  } catch (error) {
    // Restore only this rejected submission, never a newer draft or another session.
    if (ticket === submittedUser) submittedUser = undefined;
    if (!admitted && version === submissionVersion && session === currentSession && !$('prompt').value) $('prompt').value = content;
    if (!stopped && version === submissionVersion && session === currentSession) fail(error);
  }
  finally {
    if (selectsProfile) $('root').inert = false;
    if (changesAccount) window.dispatchEvent(new Event('dragons:account-changed'));
    if (version === submissionVersion) { busy = !!runId; controls(); }
    if (changesAccount && !stopped) window.dispatchEvent(new Event('dragons:connections-changed'));
  }
};
$('cancel').onclick = async () => { try { await request({ type: 'cancel', runId }); } catch (error) { fail(error); } };
function showApproval({ sessionId, runId: requestedRun, approvalId }, label, rememberSite = false) {
  if (requestedRun !== runId || !requestedRun || !approvalId) return;
  const epoch = sourceEpoch;
  if (approvalHistory?.epoch !== epoch || approvalHistory.run !== requestedRun) {
    approvalHistory = { epoch, run: requestedRun, seen: new Set() };
  }
  // Re-delivery must neither re-arm a spent request nor displace a newer request.
  if (approvalHistory.seen.has(approvalId)) return;
  const oldDeny = $('deny'), oldAllow = $('allow');
  approval = undefined;
  $('approval-label').textContent = label; display.notice('approval-notice', 'default', '');
  $('approval').dispatchEvent(new Event('dragons:renew-approval-controls'));
  const deny = $('deny'), allow = $('allow');
  if (oldDeny === deny || oldAllow === allow || !deny || !allow || approvalHistory.seen.size >= 4096) {
    display.notice('error', 'destructive', 'Fresh approval controls unavailable. Cancel this run.');
    controls(); return;
  }
  approvalHistory.seen.add(approvalId);
  const pending = approval = { sessionId, runId: requestedRun, approvalId };
  function bind(button, decision) {
    let pointerStarted = false, spaceStarted = false;
    button.onpointerdown = e => { pointerStarted = e.button === 0; };
    button.onpointercancel = () => { pointerStarted = false; };
    button.onkeydown = e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.repeat) e.preventDefault();
      else if (e.key === ' ') spaceStarted = true;
    };
    button.onblur = () => { spaceStarted = false; };
    button.onkeyup = e => {
      if (e.key !== ' ') return;
      if (!spaceStarted) e.preventDefault();
      spaceStarted = false;
    };
    button.onclick = async e => {
      if (approval !== pending || epoch !== sourceEpoch || stopped || !mayControl || runId !== requestedRun || session?.id !== sessionId || !button.isConnected) return;
      if (e.detail > 0) {
        const started = pointerStarted; pointerStarted = false;
        const samePoint = previousApprovalPoint && Math.abs(previousApprovalPoint.x - e.screenX) <= 4 && Math.abs(previousApprovalPoint.y - e.screenY) <= 4;
        // Chromium may restart the click count when a new target occupies the old
        // button's position. Consume that ambiguous click, not the new request.
        if (!started || e.detail > 1 || samePoint) {
          previousApprovalPoint = undefined;
          display.notice('approval-notice', 'warning', 'New request. Review its scope, then choose Deny or Allow once.');
          return;
        }
      }
      previousApprovalPoint = e.detail > 0 ? { x: e.screenX, y: e.screenY } : undefined;
      approval = undefined; controls(); // consume before IPC, including synchronous re-entry
      try { await request({ type: 'approve', ...pending, decision }); }
      catch (error) { fail(error); }
    };
  }
  bind(deny, 'deny'); bind(allow, 'allow_once');
  const site = $('allow-site');
  if (site) { site.hidden = !rememberSite; if (rememberSite) bind(site, 'allow_site'); }
}
// Host validates/redaction-checks this allowlisted DTO; never render raw tool arguments.
function lspApprovalText(scope) {
  if (!scope || typeof scope !== 'object' || Array.isArray(scope)
    || Object.keys(scope).sort().join(',') !== 'args,command,document'
    || typeof scope.command !== 'string' || !scope.command
    || typeof scope.document !== 'string' || !scope.document || scope.document.length > 512
    || !Array.isArray(scope.args) || scope.args.length > 16) return undefined;
  const fields = [scope.command, ...scope.args, scope.document];
  if (fields.some(s => typeof s !== 'string' || s.length > 2048 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(s) || s.includes('[REDACTED]'))
    || new TextEncoder().encode(JSON.stringify(scope)).length > 4096) return undefined;
  return `Command: ${JSON.stringify(scope.command)}\nArgs: ${JSON.stringify(scope.args)}\nDocument: ${JSON.stringify(scope.document)}`;
}
// Best-effort display only: tool output is not an authority. workspace_preview revalidates every file on the host.
let attachmentSequence = 0;
let attachmentPreviewSequence = 0;
const attachedFiles = new Map();
function renderAttachment(event) {
  if (event.toolName !== 'attach_file' || event.operation !== 'READ' || event.phase !== 'completed'
    || event.ok !== true || !runId || event.runId !== runId || typeof event.output !== 'string' || event.output.length > 1024) return;
  const match = /^Local attachment: (.{1,512}) \((\d{1,8}) bytes, ([a-z]+\/[a-z0-9.+-]+)\)\.$/.exec(event.output);
  if (!match) return;
  const [, path, bytes, mime] = match;
  if (Number(bytes) > 16 * 1024 * 1024 || path.includes('\\') || path.includes(':') || path.includes('[REDACTED]')
    || /[\p{C}]/u.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) return;
  const attachmentId = `attachment-${++attachmentSequence}`;
  attachedFiles.set(attachmentId, { path, owner: session });
  if (attachedFiles.size > 20) attachedFiles.delete(attachedFiles.keys().next().value);
  window.dragonsPresentation?.attachment?.({ id: attachmentId, path, bytes: Number(bytes), mime });
}
async function attachmentAction(attachmentId, action) {
  const attachment = attachedFiles.get(attachmentId);
  if (!attachment || stopped || session !== attachment.owner) return;
  const { path, owner } = attachment;
  const current = () => !stopped && session === owner && attachedFiles.get(attachmentId) === attachment;
  if (action === 'open') {
    const directory = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    selectPane('files', false);
    const version = filesVersion + 1;
    const listed = await browseFiles(directory);
    if (!listed || !current() || filesVersion !== version || filesPath !== directory || window.dragonsPresentation.pane.get() !== 'files') return;
    await previewFile(path); return;
  }
  if (!['preview', 'context'].includes(action) || (action === 'context' && (busy || refreshing))) return;
  const previewSequence = ++attachmentPreviewSequence;
  window.dragonsPresentation?.attachmentPreview?.(attachmentId, { status: 'loading' });
  const version = filesVersion + 1;
  const file = await previewFile(path);
  if (!current() || previewSequence !== attachmentPreviewSequence) return;
  if (filesVersion !== version || !file) { window.dragonsPresentation?.attachmentPreview?.(attachmentId, { status: 'unavailable' }); return; }
  const canContext = contextPath === path && !!contextKind;
  let contextAdded = false;
  if (action === 'context' && canContext) {
    const draft = $('prompt').value;
    insertContextReference(); // Preserves draft/slash/busy/size guards; never submits.
    contextAdded = draft !== $('prompt').value;
  }
  window.dragonsPresentation?.attachmentPreview?.(attachmentId, {
    status: 'ready', ...(file.preview !== undefined ? { text: file.preview } : {}),
    ...(file.imageBase64 !== undefined ? { image: `data:${file.mimeType};base64,${file.imageBase64}` } : {}), canContext, contextAdded,
  });
}
window.addEventListener('dragons:attachment-action', event => {
  if (event.detail) void attachmentAction(event.detail.id, event.detail.action);
});
function receive(event) {
  if (event.type === 'client_disconnected') {
    gitBranchesVersion++; display.rows('git-branches-list');
    display.notice('git-branches-status', 'warning', 'Branches unavailable in this connection.');
    $('git-branches-refresh').disabled = true;
  }
  if (event.type === 'client_disconnected') { eventVersion++; filesVersion++; gitWorktreesVersion++; stopped = true; busy = false; runId = undefined; approval = undefined; clearContextSelection(); attachedFiles.clear();  skillsVersion++; automationVersion++; memoryVersion++; display.rows('memory-list'); display.notice('memory-status', 'warning', 'Memory unavailable in this connection.'); display.rows('automation-list'); display.notice('automation-status', 'warning', 'Automation unavailable in this connection.'); display.rows('skills-list'); display.notice('skills-status', 'warning', 'Skills unavailable in this connection.'); $('git-refresh').disabled = true; $('git-worktrees-refresh').disabled = true; display.rows('git-worktrees-list'); display.notice('git-worktrees-status', 'warning', 'Worktrees unavailable in this connection.'); display.rows('providers-list'); display.notice('providers-status', 'warning', 'Providers unavailable in this connection.'); fail(new Error(event.message)); controls(); return; }
  if (stopped || !session || event.sessionId !== session.id) return;
  if (event.type === 'run_started') {
    eventVersion++; runId = event.runId; liveRun = { id: runId, owner: session, epoch: sourceEpoch };
    assistant = undefined; busy = true; invalidateSavedBindings();
  }
  if (runId && event.runId && event.runId !== runId) return;
  window.dragonsPresentation?.event?.(event);
  if (event.type === 'assistant_delta') {
    assistant ??= message('assistant', ''); assistant.textContent = (assistant.textContent + event.text).slice(-32000);
  }
  if (event.type === 'tool_activity') {
    // A later assistant delta is a new timeline segment, not text before this tool.
    assistant = undefined;
    renderAttachment(event);
  }
  if (event.type === 'approval_requested') {
    if (event.toolName === 'personal_browser_read') {
      const origin = event.browserOrigin, recipient = event.browserRecipient;
      if (event.operation !== 'EXECUTE' || typeof origin !== 'string' || origin.length > 261 || !/^https:\/\/[a-z0-9.-]+$/.test(origin)
          || typeof recipient?.provider !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(recipient.provider)
          || typeof recipient.model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,255}$/.test(recipient.model)) {
        approval = undefined;
        display.notice('error', 'destructive', 'Browser disclosure scope unavailable; request denied.');
        void request({ type: 'approve', sessionId: event.sessionId, runId: event.runId, approvalId: event.approvalId, decision: 'deny' }).catch(fail);
      } else {
        showApproval(event, `Share text from the selected Chrome tab at ${origin} with ${recipient.provider} (model: ${recipient.model})?` +
          (event.rememberBrowserSite === true ? ` Remember site allows this model to read this site in this profile and workspace. Revoke: /browser revoke ${origin}` : ''), event.rememberBrowserSite === true);
      }
      controls(); return;
    }
    const scope = event.toolName === 'lsp_diagnostics_start' ? lspApprovalText(event.lspApproval) : undefined;
    if (event.toolName === 'inline_context_url') {
      const url = event.contextUrl;
      if (event.operation !== 'EXECUTE' || typeof url !== 'string' || url.length > 2048 || !/^https:\/\//.test(url) || /[\s\p{C}]/u.test(url)) {
        approval = undefined;
        $('approval-label').textContent = '';
        display.notice('error', 'destructive', 'URL approval scope unavailable; request denied.');
        void request({ type: 'approve', sessionId: event.sessionId, runId: event.runId, approvalId: event.approvalId, decision: 'deny' }).catch(fail);
      } else {
        showApproval(event, `EXECUTE: HTTPS GET ${url}\nOne request, no redirects; no future network permission.`);
      }
      controls(); return;
    }
    if (event.toolName === 'lsp_diagnostics_start' && (event.operation !== 'EXECUTE' || !scope)) {
      approval = undefined;
      $('approval-label').textContent = '';
      display.notice('error', 'destructive', 'LSP approval scope unavailable; request denied.');
      void request({ type: 'approve', sessionId: event.sessionId, runId: event.runId, approvalId: event.approvalId, decision: 'deny' }).catch(fail);
    } else {
      showApproval(event, `${event.operation}: ${event.toolName}${scope ? `\n${scope}\nOne document, one process; no future startup permission.` : ''}`);
    }
  }
  if (event.type === 'event_stream_truncated') display.notice('error', 'destructive', 'Earlier stream output was truncated.');
  if (event.type === 'run_completed') {
    assistant ??= message('assistant', ''); assistant.textContent = event.result.finalText.slice(-32000);
  }
  if (['run_completed', 'run_failed', 'run_cancelled'].includes(event.type)) {
    eventVersion++;
    if (submittedUser && runId === event.runId) submittedUser.finishedRun = runId;
    if (event.type === 'run_completed') {
      committedRows(event);
      // Only the host list knows which title was actually saved (including a manual rename).
      if (liveRun && liveRun.id === event.runId && window.dragonsPresentation?.sessionList) void refreshSessions(liveRun);
    }
    assistant = undefined; liveRun = undefined;
    const owned = mayControl;
    busy = false; runId = undefined; approval = undefined;
    if (event.type !== 'run_completed') display.notice('error', 'destructive', event.message || 'Run cancelled.');
    if (owned) void refresh(true).catch(fail);
  }
  controls();
}
async function start() {
  try {
    providers = await request({ type: 'providers' });
    try { applyConnections(await request({ type: 'provider_connections' })); } catch { applyConnections(null); }
    // The host remains authoritative. Standalone runtime fixtures may not expose
    // profile settings; only validated, known provider/model defaults seed the draft.
    await refreshSavedDefaults();
    controls(); void refreshModels();
    await updateAction('update_status');
    if (window.dragonsPresentation?.sessionList) void refreshSessions();
    if (window.dragonsPresentation?.profileList) void refreshProfiles();
    while (!stopped) {
      for (const event of await window.dragons.events()) receive(event);
      await pollUpdate();
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  } catch (error) { stopped = true; fail(error); controls(); }
}
window.addEventListener('pagehide', () => { stopped = true; invalidateModels(); controls(); kanbanVersion++; filesVersion++; updateRevision++; updateControls(); });
void start();
