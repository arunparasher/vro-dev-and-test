/**
 * Installs or updates the `vro-workbench` Antigravity plugin in
 * `~/.gemini/config/plugins/vro-workbench/` pointing to this repository.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');
const PLUGIN_DIR = process.env.ANTIGRAVITY_PLUGIN_DIR
    ? path.resolve(process.env.ANTIGRAVITY_PLUGIN_DIR)
    : path.join(os.homedir(), '.gemini', 'config', 'plugins', 'vro-workbench');

const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect x="12" y="12" width="104" height="104" rx="22" fill="#0f172a" stroke="#3b82f6" stroke-width="6"/>
  <path d="M38 46 L58 64 L38 82" fill="none" stroke="#38bdf8" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
  <line x1="64" y1="82" x2="90" y2="82" stroke="#22c55e" stroke-width="8" stroke-linecap="round"/>
  <circle cx="88" cy="44" r="7" fill="#3b82f6"/>
</svg>
`;

const PLUGIN_JSON = {
    name: 'vro-workbench',
    displayName: 'vRO & VCF Automation Workbench',
    version: '0.2.0',
    description: 'Write, validate (ES5.1 + modernvroapi.in), simulate, and test VCF Automation (ABX, Event Broker, Cloud Templates) and vRO workflows directly inside Antigravity.',
    logo: 'assets/logo.svg',
    suggestedPrompts: [
        'Open the vRO Workbench panel and validate sample-rest-workflow.js',
        'Simulate a compute.provision.pre Event Broker run locally',
        'Check Cloud Template YAML and test an ABX action'
    ]
};

const MCP_CONFIG = {
    mcpServers: {
        vro_workbench: {
            command: process.execPath,
            args: [path.join(REPO_ROOT, 'src', 'mcp', 'server.js')]
        }
    }
};

const PLUGIN_README = `# vRO & VCF Automation Workbench Plugin

Provides the \`open_workbench\` MCP App UI (\`aux_pane\` and \`global\` sidebar entrypoints) plus local validation, execution, Event Broker simulation, Blueprint YAML verification, \`.package\` pack/unpack, and external VCFA/vRO MCP bridging.
`;

function main() {
    fs.mkdirSync(path.join(PLUGIN_DIR, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(PLUGIN_DIR, 'plugin.json'), JSON.stringify(PLUGIN_JSON, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(PLUGIN_DIR, 'mcp_config.json'), JSON.stringify(MCP_CONFIG, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(PLUGIN_DIR, 'assets', 'logo.svg'), LOGO_SVG, 'utf8');
    fs.writeFileSync(path.join(PLUGIN_DIR, 'README.md'), PLUGIN_README, 'utf8');
    console.log('Installed Antigravity plugin at ' + PLUGIN_DIR);
}

main();
