// Separate macOS arm64 local build; shared Electron identities have no automation entitlement.
const base = require('./electron-builder.json');
module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, dragonsNativeTabs: true },
  files: [...base.files, 'desktop/mac-tab-control.mjs'],
  afterSign: './scripts/native-tab-libraries.mjs',
  mac: { ...base.mac, minimumSystemVersion: '14.0', entitlements: 'desktop/native-tabs/gui.plist' },
};
