'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const { z } = require('zod');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');

const { createMcpBridge } = require('../src/mcp/bridge');
const { createVroDevMcpServer } = require('../src/mcp/server');
const { createWorkbenchServer } = require('../src/ui/server');

const ROOT = path.resolve(__dirname, '..');

test('MCP server exposes tools/resources and bridges calls to external MCP servers', async function () {
    // External mock MCP server simulating vcf-orchestrator-mcp
    const remoteServer = new McpServer({ name: 'mock-vcf-orchestrator', version: '1.0.0' });
    remoteServer.registerTool(
        'vro_server_info',
        { description: 'Returns mock vRO info', inputSchema: { verbose: z.boolean().optional() } },
        async function () {
            return { content: [{ type: 'text', text: '{"version":"9.1.1-mock"}' }] };
        }
    );

    const [bridgeClientTx, bridgeRemoteTx] = InMemoryTransport.createLinkedPair();
    await remoteServer.connect(bridgeRemoteTx);

    const bridge = createMcpBridge({
        projectRoot: ROOT,
        servers: {
            'mock-orchestrator': { command: 'in-memory', description: 'In-memory mock orchestrator' }
        },
        transportFactory: function (name) {
            if (name === 'mock-orchestrator') return bridgeClientTx;
            throw new Error('Unexpected transport request: ' + name);
        }
    });

    const localMcp = createVroDevMcpServer({ projectRoot: ROOT, offline: true, bridge: bridge });
    const [clientTx, serverTx] = InMemoryTransport.createLinkedPair();
    const mcpClient = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} });

    await Promise.all([
        localMcp.server.connect(serverTx),
        mcpClient.connect(clientTx)
    ]);

    try {
        const listed = await mcpClient.listTools();
        const names = listed.tools.map(function (t) { return t.name; });
        assert.ok(names.indexOf('open_workbench') !== -1);
        assert.ok(names.indexOf('wb_list_files') !== -1);
        assert.ok(names.indexOf('vro_local_validate') !== -1);
        assert.ok(names.indexOf('abx_local_run') !== -1);
        assert.ok(names.indexOf('event_broker_simulate') !== -1);
        assert.ok(names.indexOf('mcp_bridge_call') !== -1);

        const appRes = await mcpClient.readResource({ uri: 'ui://vro-workbench/app.html' });
        assert.equal(appRes.contents[0].mimeType, 'text/html;profile=mcp-app');
        assert.ok(appRes.contents[0].text.indexOf('vRO &amp; VCF Automation Workbench') !== -1);

        const openRes = await mcpClient.callTool({ name: 'open_workbench', arguments: {} });
        assert.ok(Array.isArray(openRes.structuredContent.groups));
        assert.equal(openRes.structuredContent.activeFile.path, 'src/workflows/sample-rest-workflow.js');

        const wbFiles = await mcpClient.callTool({ name: 'wb_list_files', arguments: {} });
        assert.ok(wbFiles.structuredContent.groups.length >= 5);

        const valRes = await mcpClient.callTool({
            name: 'vro_local_validate',
            arguments: { filePath: 'src/workflows/sample-rest-workflow.js', offline: true }
        });
        assert.equal(valRes.structuredContent.valid, true);

        const simRes = await mcpClient.callTool({
            name: 'event_broker_simulate',
            arguments: {
                topicId: 'compute.provision.pre',
                data: { resourceNames: ['dev-01'], customProperties: { environment: 'dev' } }
            }
        });
        assert.equal(simRes.structuredContent.blocked, false);

        const bridged = await mcpClient.callTool({
            name: 'mcp_bridge_call',
            arguments: { serverName: 'mock-orchestrator', toolName: 'vro_server_info', arguments: {} }
        });
        assert.match(bridged.structuredContent.content[0].text, /9\.1\.1-mock/);
    } finally {
        await mcpClient.close();
        await bridge.disconnectAll();
        await remoteServer.close();
    }
});

test('Web Workbench HTTP server serves UI and API endpoints cleanly', async function () {
    const workbench = createWorkbenchServer({ projectRoot: ROOT, port: 0, offline: true });
    const info = await workbench.start();

    try {
        const htmlRes = await fetch(info.url + '/');
        assert.equal(htmlRes.status, 200);
        assert.match(await htmlRes.text(), /VCFA &amp; vRO Workbench/);

        const wsRes = await fetch(info.url + '/api/workspace');
        const wsJson = await wsRes.json();
        assert.ok(wsJson.groups.some(function (g) { return g.key === 'blueprints' && g.files.length >= 1; }));

        const valRes = await fetch(info.url + '/api/validate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind: 'vro-workflow', content: 'System.log("ok");' })
        });
        assert.equal((await valRes.json()).valid, true);

        const packRes = await fetch(info.url + '/api/package/pack', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'ui-test-pkg' })
        });
        const packJson = await packRes.json();
        assert.ok(packJson.base64.length > 50);

        const inspectRes = await fetch(info.url + '/api/package/inspect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ base64: packJson.base64 })
        });
        assert.equal((await inspectRes.json()).metadata.name, 'ui-test-pkg');
    } finally {
        await workbench.stop();
    }
});

test('Web Workbench server auto-stops after last SSE client disconnects', async function () {
    let autoStopped = false;
    const workbench = createWorkbenchServer({
        projectRoot: ROOT,
        port: 0,
        offline: true,
        autoStop: true,
        idleGraceMs: 100,
        startupTimeoutMs: 5000,
        onAutoStop: function () { autoStopped = true; }
    });
    const info = await workbench.start();

    try {
        await new Promise(function (resolve, reject) {
            let intentionallyClosed = false;
            const req = http.get(info.url + '/api/events', function (res) {
                assert.equal(res.statusCode, 200);
                res.once('data', function () {
                    assert.equal(workbench.activeClientCount(), 1);
                    intentionallyClosed = true;
                    req.destroy();
                    setTimeout(function () {
                        try {
                            assert.equal(workbench.activeClientCount(), 0);
                            assert.equal(autoStopped, true);
                            resolve();
                        } catch (err) {
                            reject(err);
                        }
                    }, 220);
                });
            });
            req.on('error', function (err) {
                if (!intentionallyClosed) reject(err);
            });
        });
    } finally {
        await workbench.stop();
    }
});
