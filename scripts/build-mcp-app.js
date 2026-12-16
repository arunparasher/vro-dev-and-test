/**
 * Bundles `src/mcp/app-client.js` (+ `@modelcontextprotocol/ext-apps`) into a single
 * CSP-compliant self-contained HTML document at `src/mcp/app-bundle.html`.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

async function buildMcpAppBundle() {
    const entry = path.resolve(__dirname, '../src/mcp/app-client.js');
    const outHtml = path.resolve(__dirname, '../src/mcp/app-bundle.html');

    const result = await esbuild.build({
        entryPoints: [entry],
        bundle: true,
        minify: true,
        write: false,
        format: 'iife',
        platform: 'browser',
        target: ['es2020']
    });

    const jsBundle = result.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>vRO &amp; VCF Automation Workbench</title>
<style>
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; font-family: var(--font-sans, system-ui, -apple-system, sans-serif); background: var(--color-background-primary, #0f172a); color: var(--color-text-primary, #e2e8f0); }
  body { display: flex; flex-direction: column; padding: 10px; gap: 8px; }
  .bar { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; background: var(--color-background-secondary, #1e293b); border: 1px solid var(--color-border-primary, #334155); border-radius: 8px; padding: 8px; }
  select, input, textarea { background: var(--color-background-primary, #0b1120); color: var(--color-text-primary, #e2e8f0); border: 1px solid var(--color-border-primary, #334155); border-radius: 6px; padding: 5px 8px; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; }
  #fileSelect { flex: 1; min-width: 180px; }
  .pill { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: var(--color-background-tertiary, #1d4ed8); color: var(--color-text-primary, #fff); }
  button { background: var(--color-background-tertiary, #27344d); color: var(--color-text-primary, #e2e8f0); border: 1px solid var(--color-border-primary, #334155); border-radius: 6px; padding: 5px 10px; font-size: 12px; cursor: pointer; }
  button.primary { background: #2563eb; border-color: #2563eb; color: #fff; font-weight: 600; }
  .split { flex: 1; min-height: 0; display: grid; grid-template-columns: 1.25fr 1fr; gap: 8px; }
  .col { display: flex; flex-direction: column; gap: 6px; min-height: 0; }
  #editor { flex: 1; min-height: 220px; resize: none; line-height: 1.45; tab-size: 4; }
  .diag { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 11px; padding: 6px 8px; border-radius: 6px; border: 1px solid var(--color-border-primary, #334155); background: var(--color-background-secondary, #1e293b); }
  .diag.ok { color: #22c55e; }
  .diag.warn { color: #f59e0b; }
  .diag.err { color: #ef4444; }
  .box-label { font-size: 11px; font-weight: 600; color: var(--color-text-secondary, #94a3b8); }
  pre { margin: 0; padding: 8px; flex: 1; min-height: 120px; overflow: auto; background: var(--color-background-secondary, #1e293b); border: 1px solid var(--color-border-primary, #334155); border-radius: 6px; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 11px; white-space: pre-wrap; word-break: break-word; }
  .sdk-row { display: flex; gap: 6px; }
  #sdkQuery { flex: 1; }
  @media (max-width: 780px) { .split { grid-template-columns: 1fr; } }
</style>
</head>
<body>
  <div class="bar">
    <select id="fileSelect" aria-label="Workspace file"></select>
    <span id="kindPill" class="pill">vro-workflow</span>
    <button id="btnValidate">Validate</button>
    <button id="btnExplain">Explain</button>
    <button id="btnSave">Save</button>
    <button id="btnRun" class="primary">Run</button>
    <button id="btnTests">Run Tests</button>
    <button id="btnSendChat" hidden>Send to Chat</button>
  </div>
  <div class="bar">
    <select id="lessonSelect" aria-label="Interactive Lesson" style="flex:1;min-width:180px;"></select>
    <button id="btnLoadLesson">Load Lesson</button>
    <button id="btnCheckLesson" class="primary">Check Solution</button>
  </div>
  <div class="split">
    <div class="col">
      <textarea id="editor" spellcheck="false"></textarea>
      <div id="diag" class="diag">Ready.</div>
    </div>
    <div class="col">
      <div class="box-label">Inputs JSON</div>
      <textarea id="inputsBox" rows="4">{}</textarea>
      <div class="box-label">Mock RESTHost / HTTP Routes JSON</div>
      <textarea id="routesBox" rows="3">{}</textarea>
      <div class="box-label">Execution Output</div>
      <pre id="outputBox">Loading workbench...</pre>
      <div class="sdk-row">
        <input id="sdkQuery" type="text" placeholder="SDK lookup (e.g. RESTHost or System.log)" />
        <button id="btnSdk">Lookup</button>
      </div>
      <pre id="sdkOut" style="max-height:110px;">SDK results appear here.</pre>
    </div>
  </div>
<script>${jsBundle}</script>
</body>
</html>`;

    fs.writeFileSync(outHtml, html, 'utf8');
    console.log('Built MCP App bundle: ' + outHtml + ' (' + Buffer.byteLength(html, 'utf8') + ' bytes)');
}

buildMcpAppBundle().catch(function (err) {
    console.error(err);
    process.exit(1);
});
