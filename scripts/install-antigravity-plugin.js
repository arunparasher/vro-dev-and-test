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

Provides the \`open_workbench\` MCP App UI (\`aux_pane\` and \`global\` sidebar entrypoints), an interactive **vro-code-tutor** learning skill, plus local validation, execution, Event Broker simulation, Blueprint YAML verification, \`.package\` pack/unpack, and external VCFA/vRO MCP bridging.
`;

const TUTOR_SKILL = `---
name: vro-code-tutor
description: Interactive coach for learning vRO ES5.1 (Rhino), RESTHost, Actions, ABX, Event Broker subscriptions, and Cloud Template YAML using hands-on local lessons and AST code explanations.
---

# vRO & VCF Automation Code Learning Helper

When the user wants to learn vRO or VCF Automation scripting, or asks you to explain or quiz them on a script:

1. **Explain Code First**: Call \`learn_explain_code\` on any snippet or file to identify parameters, vRO SDK calls (\`modernvroapi.in\`), control-flow safety (\`try/finally\`), and ES5.1 pitfalls.
2. **Walk Through Interactive Lessons**: Call \`learn_list_lessons\` and \`learn_get_lesson\` to guide the user through hands-on exercises (\`vro-es5-rhino-basics\`, \`vro-properties-and-locking\`, \`vro-rest-session-cleanup\`, \`vro-action-module\`, \`vcfa-abx-node-tagger\`, \`vcfa-event-broker-guard\`, \`vcfa-blueprint-yaml\`).
3. **Verify Solutions Live**: Use \`learn_check_lesson\` (or \`vro_local_validate\` + \`vro_local_run_workflow\`) to run their attempt locally and give concise, encouraging hints rather than immediately dumping the answer unless asked.
4. **Show Visually**: Call \`open_workbench\` when helpful so the user can edit and run code side-by-side in the vRO Workbench pane.
`;

function main() {
    fs.mkdirSync(path.join(PLUGIN_DIR, 'assets'), { recursive: true });
    fs.mkdirSync(path.join(PLUGIN_DIR, 'skills', 'vro-code-tutor'), { recursive: true });
    fs.writeFileSync(path.join(PLUGIN_DIR, 'plugin.json'), JSON.stringify(PLUGIN_JSON, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(PLUGIN_DIR, 'mcp_config.json'), JSON.stringify(MCP_CONFIG, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(PLUGIN_DIR, 'assets', 'logo.svg'), LOGO_SVG, 'utf8');
    fs.writeFileSync(path.join(PLUGIN_DIR, 'README.md'), PLUGIN_README, 'utf8');
    fs.writeFileSync(path.join(PLUGIN_DIR, 'skills', 'vro-code-tutor', 'SKILL.md'), TUTOR_SKILL, 'utf8');
    console.log('Installed Antigravity plugin at ' + PLUGIN_DIR);
}

main();
