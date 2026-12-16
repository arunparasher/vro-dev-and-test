/**
 * Generates macOS `vRO Workbench.app` launcher bundles in `~/Applications`
 * and `scripts/vRO Workbench.app`. Double-clicking launches the browser UI with
 * `--auto-stop` so the server exits automatically after the browser tab closes.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');

function writeMacAppBundle(appPath) {
    const contentsDir = path.join(appPath, 'Contents');
    const macOsDir = path.join(contentsDir, 'MacOS');
    const execPath = path.join(macOsDir, 'vro-workbench-launcher');
    const plistPath = path.join(contentsDir, 'Info.plist');

    fs.mkdirSync(macOsDir, { recursive: true });

    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>vRO Workbench</string>
  <key>CFBundleDisplayName</key>
  <string>vRO Workbench</string>
  <key>CFBundleIdentifier</key>
  <string>com.arunparasher.vro-workbench</string>
  <key>CFBundleVersion</key>
  <string>0.2.0</string>
  <key>CFBundleShortVersionString</key>
  <string>0.2.0</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleExecutable</key>
  <string>vro-workbench-launcher</string>
  <key>LSUIElement</key>
  <true/>
</dict>
</plist>
`;

    const launcherScript = `#!/bin/zsh
LOG_DIR="$HOME/Library/Logs"
mkdir -p "$LOG_DIR"
NODE_BIN="${process.execPath}"
if [ ! -x "$NODE_BIN" ]; then
  NODE_BIN="$(command -v node)"
fi
exec "$NODE_BIN" "${path.join(REPO_ROOT, 'scripts', 'open-ui.js')}" >> "$LOG_DIR/vro-workbench.log" 2>&1
`;

    fs.writeFileSync(plistPath, plist, 'utf8');
    fs.writeFileSync(execPath, launcherScript, { encoding: 'utf8', mode: 0o755 });
    fs.chmodSync(execPath, 0o755);
    console.log('Created macOS app launcher at ' + appPath);
}

function main() {
    const targets = [
        path.join(os.homedir(), 'Applications', 'vRO Workbench.app'),
        path.join(REPO_ROOT, 'scripts', 'vRO Workbench.app')
    ];
    for (let i = 0; i < targets.length; i++) {
        writeMacAppBundle(targets[i]);
    }
}

main();
