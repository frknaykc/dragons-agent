// Deliberately no nativeMessaging permission, discovery, global test hook or host listener.
// A future authenticated host/approval integration is a separate security decision.
import { installReadReview } from "./review-entry.mjs";
import { allowedOrigins } from "./package-policy.mjs";
installReadReview({ browser: globalThis.browser ?? globalThis.chrome, allowedOrigins });
