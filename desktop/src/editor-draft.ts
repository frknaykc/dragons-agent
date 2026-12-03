// UI-only veto: a dirty editor blocks navigation or profile replacement.
// Checking a profile switch never dispatches a browser lifecycle event.
export function guardEditorDraft(dirty: boolean): () => void {
  if (!dirty) return () => {};
  const keepDraft = (event: Event) => event.preventDefault();
  const keepWindow = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
  window.addEventListener("dragons:check-profile-draft", keepDraft);
  window.addEventListener("beforeunload", keepWindow);
  return () => {
    window.removeEventListener("dragons:check-profile-draft", keepDraft);
    window.removeEventListener("beforeunload", keepWindow);
  };
}
