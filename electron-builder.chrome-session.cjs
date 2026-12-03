// Separate local macOS acceptance build. The default distribution has no session transport.
const base = require('./electron-builder.json');
module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, dragonsChromeSession: true },
  files: [...base.files, 'desktop/chrome-session-menu.mjs', 'desktop/chrome-session-link.mjs', 'desktop/chrome-session-extension/link.mjs'],
};
