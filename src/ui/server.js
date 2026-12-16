/**
 * Local Web Workbench API and static UI server (`npm run ui`).
 * Bridges browser UI actions to local vRO/ABX/EventBroker/Blueprint engines,
 * modernvroapi.in SDK cache, .package builder/inspector, and external MCP bridge.
 */

'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const { runScriptCode, runAction } = require('../runtime/runner');
const { createMockRestHost } = require('../mocks/mock-rest-host');
const { validateVroScript } = require('../validator/es5-validator');
const { createApiReference } = require('../validator/modernvroapi-client');
const { runAbxCode } = require('../vcfa/abx-runner');
const { EVENT_TOPIC_PRESETS, simulateEvent } = require('../vcfa/event-broker');
const { validateBlueprintYaml, resolveBlueprint } = require('../vcfa/blueprint-validator');
const { inspectPackage, packPackage } = require('../package/vro-package');
const { createMcpBridge } = require('../mcp/bridge');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml'
};

const WORKSPACE_GROUPS = [
    { key: 'workflows', label: 'Workflows', dir: 'src/workflows', kind: 'vro-workflow' },
    { key: 'actions', label: 'Actions', dir: 'src/actions', kind: 'vro-action' },
    { key: 'abx', label: 'ABX Actions', dir: 'src/abx', kind: 'abx' },
    { key: 'blueprints', label: 'Blueprints', dir: 'src/blueprints', kind: 'blueprint' },
    { key: 'subscriptions', label: 'Subscriptions', dir: 'src/subscriptions', kind: 'subscription' },
    { key: 'tests', label: 'Tests', dir: 'tests', kind: 'test' }
];

function sendJson(res, statusCode, payload) {
    res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
    return new Promise(function (resolve, reject) {
        const chunks = [];
        let total = 0;
        req.on('data', function (chunk) {
            total += chunk.length;
            if (total > 15 * 1024 * 1024) {
                reject(new Error('Request body exceeds 15 MB limit'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', function () {
            const raw = Buffer.concat(chunks).toString('utf8');
            if (!raw) {
                resolve({});
                return;
            }
            try {
                resolve(JSON.parse(raw));
            } catch (e) {
                reject(new Error('Invalid JSON body'));
            }
        });
        req.on('error', reject);
    });
}

function safeResolveUnder(baseDir, relPath) {
    const resolvedBase = path.resolve(baseDir);
    const resolvedTarget = path.resolve(resolvedBase, String(relPath || ''));
    if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
        throw new Error('Path traversal outside workspace root is not permitted.');
    }
    return resolvedTarget;
}

function collectFilesRecursive(dirPath, rootDir) {
    if (!fs.existsSync(dirPath)) {
        return [];
    }
    const items = [];
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const full = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
            items.push.apply(items, collectFilesRecursive(full, rootDir));
        } else if (entry.isFile()) {
            items.push({
                name: entry.name,
                path: path.relative(rootDir, full).split(path.sep).join('/')
            });
        }
    }
    return items.sort(function (a, b) { return a.path.localeCompare(b.path); });
}

function detectFileKind(relPath) {
    const normalized = String(relPath || '').replace(/\\/g, '/');
    if (normalized.startsWith('src/workflows/')) return 'vro-workflow';
    if (normalized.startsWith('src/actions/')) return 'vro-action';
    if (normalized.startsWith('src/abx/')) return normalized.endsWith('.py') ? 'abx-python' : 'abx-node';
    if (normalized.startsWith('src/blueprints/')) return 'blueprint';
    if (normalized.startsWith('src/subscriptions/')) return 'subscription';
    if (normalized.startsWith('tests/')) return 'test';
    return 'text';
}

function runProjectTests(projectRoot) {
    return new Promise(function (resolve) {
        const child = spawn(process.execPath, ['--test', 'tests/*.test.js'], {
            cwd: projectRoot,
            env: process.env
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', function (d) { stdout += d.toString(); });
        child.stderr.on('data', function (d) { stderr += d.toString(); });
        child.on('close', function (code) {
            resolve({
                passed: code === 0,
                exitCode: code,
                output: (stdout + (stderr ? '\n' + stderr : '')).trim()
            });
        });
    });
}

/**
 * Creates the local Web Workbench HTTP server.
 *
 * @param {Object} [options]
 * @param {string} [options.projectRoot]
 * @param {number} [options.port=4173]
 * @param {string} [options.host='127.0.0.1']
 * @param {boolean} [options.offline=false]
 */
function createWorkbenchServer(options) {
    const opts = options || {};
    const projectRoot = path.resolve(opts.projectRoot || path.resolve(__dirname, '../..'));
    const publicDir = path.resolve(__dirname, 'public');
    const host = opts.host || '127.0.0.1';
    const port = opts.port !== undefined ? opts.port : Number(process.env.UI_PORT || 4173);
    const apiRef = opts.apiRef || createApiReference({ offline: Boolean(opts.offline) });
    const bridge = opts.bridge || createMcpBridge({ projectRoot: projectRoot });

    const server = http.createServer(async function (req, res) {
        const urlObj = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
        const pathname = urlObj.pathname;
        const method = req.method.toUpperCase();

        try {
            // Static UI assets
            if (method === 'GET' && !pathname.startsWith('/api/')) {
                const targetFile = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
                const fullAsset = safeResolveUnder(publicDir, targetFile);
                if (!fs.existsSync(fullAsset) || !fs.statSync(fullAsset).isFile()) {
                    res.writeHead(404);
                    res.end('Not Found');
                    return;
                }
                const ext = path.extname(fullAsset);
                res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
                fs.createReadStream(fullAsset).pipe(res);
                return;
            }

            // Workspace explorer tree
            if (method === 'GET' && pathname === '/api/workspace') {
                const groups = WORKSPACE_GROUPS.map(function (g) {
                    return {
                        key: g.key,
                        label: g.label,
                        kind: g.kind,
                        files: collectFilesRecursive(path.join(projectRoot, g.dir), projectRoot)
                    };
                });
                sendJson(res, 200, { projectRoot: projectRoot, groups: groups });
                return;
            }

            // Read / save workspace files
            if (method === 'GET' && pathname === '/api/file') {
                const rel = urlObj.searchParams.get('path') || '';
                const target = safeResolveUnder(projectRoot, rel);
                if (!fs.existsSync(target)) {
                    sendJson(res, 404, { error: 'File not found' });
                    return;
                }
                sendJson(res, 200, {
                    path: rel,
                    kind: detectFileKind(rel),
                    content: fs.readFileSync(target, 'utf8')
                });
                return;
            }

            if (method === 'POST' && pathname === '/api/file') {
                const body = await readJsonBody(req);
                const srcBase = path.join(projectRoot, 'src');
                const target = safeResolveUnder(projectRoot, body.path);
                if (!target.startsWith(srcBase + path.sep)) {
                    sendJson(res, 403, { error: 'Edits via UI are restricted to files inside src/.' });
                    return;
                }
                fs.mkdirSync(path.dirname(target), { recursive: true });
                fs.writeFileSync(target, String(body.content || ''), 'utf8');
                sendJson(res, 200, { saved: true, path: body.path });
                return;
            }

            // Validation
            if (method === 'POST' && pathname === '/api/validate') {
                const body = await readJsonBody(req);
                const kind = body.kind || detectFileKind(body.path);
                if (kind === 'blueprint') {
                    sendJson(res, 200, validateBlueprintYaml(String(body.content || '')));
                    return;
                }
                if (kind === 'vro-workflow' || kind === 'vro-action') {
                    const result = await validateVroScript(String(body.content || ''), {
                        allowTopLevelReturn: kind === 'vro-action',
                        apiRef: apiRef
                    });
                    sendJson(res, 200, result);
                    return;
                }
                if (kind === 'subscription') {
                    JSON.parse(String(body.content || '[]'));
                    sendJson(res, 200, { valid: true, issues: [], warnings: [] });
                    return;
                }
                sendJson(res, 200, { valid: true, issues: [], warnings: [] });
                return;
            }

            // Execution runners
            if (method === 'POST' && pathname === '/api/run/vro') {
                const body = await readJsonBody(req);
                const restHost = createMockRestHost({ routes: body.restRoutes || {} });
                const actionsRoot = path.join(projectRoot, 'src/actions');

                if (body.kind === 'vro-action' && body.moduleName && body.actionName) {
                    const actRes = runAction(body.moduleName, body.actionName, body.args || [], {
                        restHost: restHost,
                        actionsRoot: actionsRoot
                    });
                    sendJson(res, 200, actRes);
                    return;
                }

                const wfRes = runScriptCode(String(body.code || ''), {
                    inputs: body.inputs || {},
                    outputs: body.outputs || { isSuccess: false, errorMsg: '' },
                    restHost: restHost,
                    fixtures: body.fixtures || {},
                    actionsRoot: actionsRoot
                });
                sendJson(res, 200, {
                    outputs: wfRes.outputs,
                    logs: wfRes.logs,
                    restCalls: wfRes.restCalls,
                    sleeps: wfRes.sleeps,
                    attributes: wfRes.attributes
                });
                return;
            }

            if (method === 'POST' && pathname === '/api/run/abx') {
                const body = await readJsonBody(req);
                const abxRes = await runAbxCode(String(body.code || ''), {
                    runtime: body.runtime || 'nodejs',
                    inputs: body.inputs || {},
                    secrets: body.secrets || {},
                    routes: body.routes || {}
                });
                sendJson(res, 200, abxRes);
                return;
            }

            if (method === 'GET' && pathname === '/api/event-broker/topics') {
                sendJson(res, 200, { topics: EVENT_TOPIC_PRESETS });
                return;
            }

            if (method === 'POST' && pathname === '/api/event-broker/simulate') {
                const body = await readJsonBody(req);
                const simRes = await simulateEvent({
                    topicId: body.topicId,
                    data: body.data || {},
                    subscriptions: body.subscriptions,
                    secrets: body.secrets || {},
                    projectRoot: projectRoot,
                    restHost: body.restRoutes ? createMockRestHost({ routes: body.restRoutes }) : null
                });
                sendJson(res, 200, simRes);
                return;
            }

            if (method === 'POST' && pathname === '/api/blueprint/resolve') {
                const body = await readJsonBody(req);
                sendJson(res, 200, resolveBlueprint(String(body.yaml || ''), body.inputs || {}));
                return;
            }

            // SDK explorer
            if (method === 'GET' && pathname === '/api/sdk/search') {
                const q = urlObj.searchParams.get('q') || '';
                sendJson(res, 200, { classes: await apiRef.searchClasses(q, 30) });
                return;
            }

            if (method === 'GET' && pathname === '/api/sdk/class') {
                const name = urlObj.searchParams.get('name') || '';
                const cls = await apiRef.getClass(name);
                sendJson(res, 200, { found: Boolean(cls), classDefinition: cls });
                return;
            }

            // Package inspector & builder
            if (method === 'POST' && pathname === '/api/package/inspect') {
                const body = await readJsonBody(req);
                const buf = Buffer.from(String(body.base64 || ''), 'base64');
                sendJson(res, 200, await inspectPackage(buf));
                return;
            }

            if (method === 'POST' && pathname === '/api/package/pack') {
                const body = await readJsonBody(req);
                const packed = await packPackage({
                    name: body.name || 'com.example.vro-dev',
                    version: body.version || '1.0.0',
                    description: body.description || 'Built from vro-dev-and-test Workbench',
                    srcDir: path.join(projectRoot, 'src')
                });
                sendJson(res, 200, {
                    filename: (body.name || 'vro-dev-and-test') + '.package',
                    base64: packed.buffer.toString('base64'),
                    counts: packed.counts
                });
                return;
            }

            // Test suite runner
            if (method === 'POST' && pathname === '/api/tests/run') {
                sendJson(res, 200, await runProjectTests(projectRoot));
                return;
            }

            // MCP Bridge endpoints
            if (method === 'GET' && pathname === '/api/mcp/servers') {
                sendJson(res, 200, { servers: bridge.listServers() });
                return;
            }

            if (method === 'POST' && pathname === '/api/mcp/connect') {
                const body = await readJsonBody(req);
                await bridge.connect(body.name);
                sendJson(res, 200, { servers: bridge.listServers() });
                return;
            }

            if (method === 'POST' && pathname === '/api/mcp/call') {
                const body = await readJsonBody(req);
                const result = await bridge.callTool(body.serverName, body.toolName, body.arguments || {});
                sendJson(res, 200, result);
                return;
            }

            sendJson(res, 404, { error: 'Unknown endpoint' });
        } catch (err) {
            sendJson(res, 400, { error: err && err.message ? err.message : String(err) });
        }
    });

    return {
        server: server,
        bridge: bridge,
        start: function () {
            return new Promise(function (resolve) {
                server.listen(port, host, function () {
                    const addr = server.address();
                    resolve({ host: host, port: addr.port, url: 'http://' + host + ':' + addr.port });
                });
            });
        },
        stop: async function () {
            await bridge.disconnectAll();
            return new Promise(function (resolve, reject) {
                server.close(function (err) {
                    if (err) reject(err);
                    else resolve();
                });
            });
        }
    };
}

if (require.main === module) {
    const workbench = createWorkbenchServer();
    workbench.start().then(function (info) {
        console.log('vRO & VCFA Workbench UI listening at ' + info.url);
    });
}

module.exports = {
    createWorkbenchServer: createWorkbenchServer
};
