import type { RuntimeEvent } from "../runtime.js";

// Local presentation events are not part of the remote SSE protocol.
const remoteEventTypes = new Set<string>([
  "run_started", "assistant_delta", "tool_activity", "approval_requested", "memory_suggestion",
  "event_stream_truncated", "run_completed", "run_failed", "run_cancelled",
] satisfies RuntimeEvent["type"][]);

export function isRemoteEventType(type: string): boolean {
  return remoteEventTypes.has(type);
}
