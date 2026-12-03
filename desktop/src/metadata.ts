export type ProviderMetadata = { id: string; label: string };

/** Read-only metadata cache. It never infers access, stores secrets or owns a session. */
export async function readProviderMetadata(): Promise<ProviderMetadata[]> {
  if (!window.dragons) throw new Error("Open Dragons Desktop to connect to the local runtime.");
  const reply = await window.dragons.request({ type: "providers" });
  if (!reply.ok) throw new Error("Provider metadata is unavailable. Retry on the trusted host.");
  if (!Array.isArray(reply.value)) throw new Error("Invalid provider metadata.");
  return reply.value.slice(0, 128).flatMap((provider: unknown) => {
    if (!provider || typeof provider !== "object" || !("id" in provider) || !("label" in provider)
      || typeof provider.id !== "string" || typeof provider.label !== "string") return [];
    return [{ id: provider.id.slice(0, 256), label: provider.label.slice(0, 256) }];
  });
}
