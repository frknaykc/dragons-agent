import assert from "node:assert/strict";
import type { AgentEvent } from "../../dist/agent.js";

/** Check correlation before comparing a single tool call's events to deterministic expectations. */
export function singleToolEvents(events: AgentEvent[]) {
  const requested = events.find(event => event.type === "authorization_requested");
  const id = requested?.operationId;
  assert.ok(id);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  return events.map(event => {
    switch (event.type) {
      case "authorization_requested": case "authorization_completed": case "tool_started": case "tool_completed": {
        const { operationId, ...payload } = event;
        assert.equal(operationId, id);
        return payload;
      }
      default: return event;
    }
  });
}
