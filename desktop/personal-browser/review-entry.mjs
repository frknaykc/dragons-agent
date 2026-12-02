import { startReview } from "./review-session.mjs";

// No native host discovery, global test hook, reconnect or message-supplied capability.
export function installReadReview(options) {
  try { return startReview(options); }
  catch {
    const event = options.browser?.runtime?.onConnect;
    const disabled = (port) => port.disconnect();
    event?.addListener?.(disabled);
    return () => event?.removeListener?.(disabled);
  }
}
