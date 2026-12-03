import { app } from "electron";
import { join, resolve } from "node:path";
import { realpath } from "node:fs/promises";

// Exercise production packaged-launch composition, not a second host implementation.
// Playwright supplies an isolated HOME and replaces only the native picker result.
const root = process.env.DRAGONS_E2E_ROOT;
if (!root || !process.env.HOME || resolve(process.env.HOME) !== join(resolve(root), "home") ||
    await realpath(root) !== resolve(root)) throw new Error("Isolated home fixture required.");
app.setPath("userData", join(root, "electron"));
Object.defineProperty(app, "isPackaged", { get: () => true });
await import("../../desktop/main.mjs");
