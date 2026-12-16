/**
 * MCP Server for vro-dev-and-test.
 * Exposes local vRO/ABX/Event Broker/Blueprint/Package testing & validation tools
 * plus proxied external MCP bridge calls and a lightweight MCP App resource.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { z } = require('zod');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');

const { runScriptCode, runScriptFile, runAction } = require('../runtime/runner');
const { createMockRestHost } = require('../mocks/mock-rest-host');
const { validateVroScript } = require('../validator/es5-validator');
const { createApiReference } = require('../validator/modernvroapi-client');
const { runAbxCode, runAbxFile } = require('../vcfa/abx-runner');
const { EVENT_TOPIC_PRESETS, simulateEvent } = require('../vcfa/event-broker');
const { validateBlueprintYaml, resolveBlueprint } = require('../vcfa/blueprint-validator');
const { inspectPackage, unpackPackage, packPackage } = require('../package/vro-package');
const { createMcpBridge } = require('./bridge');

const APP_URI = 'ui://vro-workbench/app.html';

const WORKBENCH_APP_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>vRO & VCFA Workbench</title>
<style>
  body { margin: 0; padding: 16px; font-family: var(--font-sans, system-ui, sans-serif); background: var(--color-background-primary, #0f172a); color: var(--color-text-primary, #e2e8f0); }
  .card { background: var(--color-background-secondary, #1e293b); border: 1px solid var(--color-border-primary, #334155); border-radius: 10px; padding: 14px; margin-bottom: 12px; }
  h2 { margin: 0 0 8px; font-size: 16px; }
  code, pre { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; }
  pre { background: rgba(0,0,0,0.25); padding: 10px; border-radius: 6px; overflow: auto; max-height: 360px; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; background: #1d4ed8; color: #fff; margin-right: 6px; }
</style>
</head>
<body>
  <div class="card">
    <h2>vRO & VCF Automation Workbench</h2>
    <div><span class="badge">ES5.1 / Rhino</span><span class="badge">ABX</span><span class="badge">Event Broker</span><span class="badge">MCP Bridge</span></div>
    <p style="font-size:13px;opacity:.85;">Run local tools or launch <code>npm run ui</code> for the full interactive code editor, SDK explorer, and package studio.</p>
  </div>
  <div class="card">
    <h2>Last Result</h2>
    <pre id="out">Waiting for tool result...</pre>
  </div>
<script>
  window.addEventListener('message', function (ev) {
    if (ev.data && ev.data.method === 'ui/notifications/tool-result') {
      var res = ev.data.params || {};
      document.getElementById('out').textContent = JSON.stringify(res.structuredContent || res, null, 2);
    }
  });
</script>
</body>
</html>`;

function toToolResponse(payload) {
    return {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload
    };
}

/**
 * Builds and configures an `McpServer` instance for vro-dev-and-test.
 */
function createVroDevMcpServer(options) {
    const opts = options || {};
    const projectRoot = opts.projectRoot || path.resolve(__dirname, '../..');
    const apiRef = opts.apiRef || createApiReference({ offline: Boolean(opts.offline) });
    const bridge = opts.bridge || createMcpBridge({ projectRoot: projectRoot });

    const server = new McpServer({
        name: 'vro-dev-and-test',
        version: '0.2.0'
    });

    server.registerResource(
        'vro-workbench-app',
        APP_URI,
        {
            title: 'vRO & VCFA Workbench',
            description: 'Interactive overview frame for vro-dev-and-test results',
            mimeType: 'text/html;profile=mcp-app'
        },
        async function () {
            return {
                contents: [{ uri: APP_URI, mimeType: 'text/html;profile=mcp-app', text: WORKBENCH_APP_HTML }]
            };
        }
    );

    server.registerTool(
        'vro_local_validate',
        {
            title: 'Validate vRO ES5.1 Script',
            description: 'Validates vRO JavaScript code or a file for ES5.1/Rhino compliance and modernvroapi.in SDK method usage.',
            inputSchema: {
                code: z.string().optional().describe('Inline JavaScript source to validate'),
                filePath: z.string().optional().describe('Path to .js file relative to projectRoot or absolute'),
                allowTopLevelReturn: z.boolean().optional().describe('Set true for vRO Action script bodies'),
                offline: z.boolean().optional().describe('Skip remote modernvroapi.in fetches and use local cache/core seed')
            }
        },
        async function (args) {
            const source = args.code !== undefined
                ? args.code
                : fs.readFileSync(path.resolve(projectRoot, args.filePath), 'utf8');
            const result = await validateVroScript(source, {
                allowTopLevelReturn: Boolean(args.allowTopLevelReturn),
                apiRef: args.offline ? createApiReference({ offline: true }) : apiRef,
                offline: Boolean(args.offline)
            });
            return toToolResponse(result);
        }
    );

    server.registerTool(
        'vro_local_run_workflow',
        {
            title: 'Run Local vRO Scriptable Task',
            description: 'Executes a vRO Scriptable Task inside the local Rhino sandbox with simulated inputs, outputs, and mock REST routes.',
            inputSchema: {
                code: z.string().optional().describe('Inline Scriptable Task source'),
                filePath: z.string().optional().describe('Path to workflow .js file'),
                inputs: z.record(z.string(), z.any()).optional().describe('Input bindings'),
                outputs: z.record(z.string(), z.any()).optional().describe('Initial output bindings'),
                restRoutes: z.record(z.string(), z.any()).optional().describe('Mock RESTHost route map keyed by "METHOD /path"'),
                fixtures: z.record(z.string(), z.any()).optional().describe('Simulated Server fixtures')
            },
            _meta: {
                ui: { resourceUri: APP_URI },
                'com.google.antigravity/ui': { entrypoints: [{ type: 'aux_pane', title: 'vRO Workbench' }] }
            }
        },
        async function (args) {
            const restHost = args.restRoutes ? createMockRestHost({ routes: args.restRoutes }) : null;
            const runOpts = {
                inputs: args.inputs || {},
                outputs: args.outputs || { isSuccess: false, errorMsg: '' },
                restHost: restHost,
                fixtures: args.fixtures || {},
                actionsRoot: path.join(projectRoot, 'src/actions')
            };
            const res = args.code !== undefined
                ? runScriptCode(args.code, runOpts)
                : runScriptFile(path.resolve(projectRoot, args.filePath), runOpts);
            return toToolResponse({
                outputs: res.outputs,
                logs: res.logs,
                restCalls: res.restCalls,
                sleeps: res.sleeps,
                attributes: res.attributes
            });
        }
    );

    server.registerTool(
        'vro_local_run_action',
        {
            title: 'Run Local vRO Action',
            description: 'Invokes a vRO Action from src/actions/<moduleName>/<action>.js locally.',
            inputSchema: {
                moduleName: z.string().describe('Action module name, e.g. com.example.common'),
                actionName: z.string().describe('Action function or filename'),
                args: z.array(z.any()).optional().describe('Positional arguments passed to the action')
            }
        },
        async function (args) {
            const res = runAction(args.moduleName, args.actionName, args.args || [], {
                actionsRoot: path.join(projectRoot, 'src/actions')
            });
            return toToolResponse(res);
        }
    );

    server.registerTool(
        'vro_sdk_lookup',
        {
            title: 'Lookup vRO SDK Class or Method',
            description: 'Searches modernvroapi.in (with disk cache & core offline fallback) for vRO plugin classes and method signatures.',
            inputSchema: {
                className: z.string().optional().describe('Exact class name, e.g. RESTHost, System, VcVirtualMachine'),
                methodName: z.string().optional().describe('Optional method name to filter signatures'),
                query: z.string().optional().describe('Keyword search across class names'),
                pluginId: z.string().optional().describe('Optional plugin ID, e.g. o11n-core')
            }
        },
        async function (args) {
            if (args.className && args.methodName) {
                return toToolResponse(await apiRef.getMethodSignature(args.className, args.methodName, args.pluginId));
            }
            if (args.className) {
                const cls = await apiRef.getClass(args.className, args.pluginId);
                return toToolResponse({ found: Boolean(cls), classDefinition: cls });
            }
            return toToolResponse({
                classes: await apiRef.searchClasses(args.query || '', 25)
            });
        }
    );

    server.registerTool(
        'abx_local_run',
        {
            title: 'Run Local ABX Action',
            description: 'Executes a Node.js or Python VCFA ABX action locally with mocked context, secrets, and HTTP routes.',
            inputSchema: {
                code: z.string().optional(),
                filePath: z.string().optional(),
                runtime: z.enum(['nodejs', 'python']).optional(),
                inputs: z.record(z.string(), z.any()).optional(),
                secrets: z.record(z.string(), z.string()).optional(),
                routes: z.record(z.string(), z.any()).optional()
            }
        },
        async function (args) {
            const runOpts = {
                runtime: args.runtime,
                inputs: args.inputs || {},
                secrets: args.secrets || {},
                routes: args.routes || {}
            };
            const res = args.code !== undefined
                ? await runAbxCode(args.code, runOpts)
                : await runAbxFile(path.resolve(projectRoot, args.filePath), runOpts);
            return toToolResponse(res);
        }
    );

    server.registerTool(
        'event_broker_simulate',
        {
            title: 'Simulate VCFA Event Broker Topic',
            description: 'Fires a simulated VCFA Event Broker topic against local subscriptions (ABX or vRO), or lists available topic presets.',
            inputSchema: {
                topicId: z.string().optional().describe('Event topic ID, e.g. compute.provision.pre'),
                data: z.record(z.string(), z.any()).optional().describe('Overrides merged into event.data'),
                subscriptions: z.array(z.record(z.string(), z.any())).optional().describe('Optional inline subscriptions array'),
                secrets: z.record(z.string(), z.string()).optional(),
                listTopics: z.boolean().optional()
            }
        },
        async function (args) {
            if (args.listTopics || !args.topicId) {
                return toToolResponse({ topics: EVENT_TOPIC_PRESETS });
            }
            const res = await simulateEvent({
                topicId: args.topicId,
                data: args.data,
                subscriptions: args.subscriptions,
                secrets: args.secrets,
                projectRoot: projectRoot
            });
            return toToolResponse(res);
        }
    );

    server.registerTool(
        'blueprint_validate',
        {
            title: 'Validate VCFA Cloud Template YAML',
            description: 'Validates Cloud Template (Blueprint) YAML structure, expression bindings, and optional input resolution.',
            inputSchema: {
                yaml: z.string().optional(),
                filePath: z.string().optional(),
                inputs: z.record(z.string(), z.any()).optional().describe('Optional input values to dry-run resolve')
            }
        },
        async function (args) {
            const yamlText = args.yaml !== undefined
                ? args.yaml
                : fs.readFileSync(path.resolve(projectRoot, args.filePath), 'utf8');
            const result = args.inputs !== undefined
                ? resolveBlueprint(yamlText, args.inputs)
                : validateBlueprintYaml(yamlText);
            return toToolResponse(result);
        }
    );

    server.registerTool(
        'package_inspect',
        {
            title: 'Inspect vRO .package Archive',
            description: 'Parses a local vRO .package archive and returns workflows, actions, configs, and cross-references.',
            inputSchema: {
                filePath: z.string().describe('Path to .package file')
            }
        },
        async function (args) {
            return toToolResponse(await inspectPackage(path.resolve(projectRoot, args.filePath)));
        }
    );

    server.registerTool(
        'package_pack',
        {
            title: 'Build vRO .package Archive',
            description: 'Packs local workflows and actions from src/ into a vRO .package zip file.',
            inputSchema: {
                name: z.string().optional(),
                version: z.string().optional(),
                description: z.string().optional(),
                srcDir: z.string().optional().describe('Directory containing workflows/ and actions/ (defaults to src)'),
                outputPath: z.string().describe('Destination .package file path')
            }
        },
        async function (args) {
            const res = await packPackage({
                name: args.name,
                version: args.version,
                description: args.description,
                srcDir: path.resolve(projectRoot, args.srcDir || 'src'),
                outputPath: path.resolve(projectRoot, args.outputPath)
            });
            return toToolResponse({ outputPath: res.outputPath, counts: res.counts });
        }
    );

    server.registerTool(
        'package_unpack',
        {
            title: 'Unpack vRO .package Archive',
            description: 'Extracts workflows, actions, and config elements from a .package file into local workspace directories.',
            inputSchema: {
                filePath: z.string(),
                targetDir: z.string()
            }
        },
        async function (args) {
            return toToolResponse(await unpackPackage(
                path.resolve(projectRoot, args.filePath),
                path.resolve(projectRoot, args.targetDir)
            ));
        }
    );

    server.registerTool(
        'mcp_bridge_list',
        {
            title: 'List Connected External MCP Servers',
            description: 'Lists external MCP servers configured in mcp-servers.json (e.g., vcf-orchestrator-mcp, vcf-automation-mcp, modernvroapi).',
            inputSchema: {
                connectName: z.string().optional().describe('Optional server name to connect and list its remote tools')
            }
        },
        async function (args) {
            if (args.connectName) {
                await bridge.connect(args.connectName);
            }
            return toToolResponse({ servers: bridge.listServers() });
        }
    );

    server.registerTool(
        'mcp_bridge_call',
        {
            title: 'Invoke Tool on Bridged External MCP Server',
            description: 'Forwards a tool call to an external MCP server such as vcf-orchestrator-mcp, vcf-automation-mcp, or modernvroapi.',
            inputSchema: {
                serverName: z.string(),
                toolName: z.string(),
                arguments: z.record(z.string(), z.any()).optional()
            }
        },
        async function (args) {
            const result = await bridge.callTool(args.serverName, args.toolName, args.arguments || {});
            return toToolResponse(result);
        }
    );

    return {
        server: server,
        bridge: bridge,
        apiRef: apiRef
    };
}

async function startStdioServer() {
    const instance = createVroDevMcpServer();
    const transport = new StdioServerTransport();
    await instance.server.connect(transport);
}

if (require.main === module) {
    startStdioServer().catch(function (err) {
        console.error(err);
        process.exit(1);
    });
}

module.exports = {
    createVroDevMcpServer: createVroDevMcpServer
};
