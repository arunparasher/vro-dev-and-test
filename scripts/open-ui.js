/**
 * Detached one-click browser launcher for the vRO & VCFA Workbench UI.
 * Reuses an already-running UI server if present, or starts `src/ui/server.js --auto-stop`
 * in the background and opens the default browser cleanly.
 */

'use strict';

const { spawn } = require('child_process');
const path = require('path');

const HOST = process.env.UI_HOST || '127.0.0.1';
const PORT = Number(process.env.UI_PORT || 4173);
const URL_BASE = 'http://' + HOST + ':' + PORT;

async function isHealthy() {
    try {
        const res = await fetch(URL_BASE + '/api/workspace', { signal: AbortSignal.timeout(1000) });
        return res.ok;
    } catch (e) {
        return false;
    }
}

function openBrowser(url) {
    if (process.platform === 'darwin') {
        const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
        child.unref();
    } else if (process.platform === 'win32') {
        const child = spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' });
        child.unref();
    } else {
        const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
        child.unref();
    }
}

async function main() {
    if (await isHealthy()) {
        openBrowser(URL_BASE);
        return;
    }

    const serverScript = path.resolve(__dirname, '../src/ui/server.js');
    const child = spawn(process.execPath, [serverScript, '--auto-stop'], {
        cwd: path.resolve(__dirname, '..'),
        env: Object.assign({}, process.env, { UI_PORT: String(PORT), AUTO_STOP: '1' }),
        detached: true,
        stdio: 'ignore'
    });
    child.unref();

    for (let i = 0; i < 50; i++) {
        if (await isHealthy()) {
            openBrowser(URL_BASE);
            return;
        }
        await new Promise(function (r) { setTimeout(r, 100); });
    }

    throw new Error('Timed out waiting for Workbench UI server at ' + URL_BASE);
}

main().catch(function (err) {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
});
