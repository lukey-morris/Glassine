// electron-builder afterPack hook. Ad-hoc sign the macOS app so Apple silicon
// accepts it even when there's no Developer ID certificate (without any
// signature macOS reports a downloaded app as "damaged"). When a Developer ID
// is available (CSC_LINK in the release workflow), electron-builder re-signs
// the app with it and notarizes it after this hook. See docs/mac-signing.md.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  console.log(`  • ad-hoc signing  ${app}`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app], { stdio: 'inherit' });
};
