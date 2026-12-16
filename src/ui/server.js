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
const { safeResolveUnder, detectFileKind, listWorkspaceGroups } = require('../runtime/workspace');
const { createMockRestHost } = require('../mocks/mock-rest-host');
const { validateVroScript } = require('../validator/es5-validator');
const { createApiReference } = require('../validator/modernvroapi-client');
const { runAbxCode } = require('../vcfa/abx-runner');
const { EVENT_TOPIC_PRESETS, simulateEvent } = require('../vcfa/event-broker');
const { validateBlueprintYaml, resolveBlueprint } = require('../vcfa/blueprint-validator');
const { inspectPackage, packPackage } = require('../package/vro-package');
const { createMcpBridge } = require('../mcp/bridge');
const { listLessons, getLesson, checkLesson } = require('../learn/lessons');
const { explainCode } = require('../learn/explainer');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml'
};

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
    const autoStop = opts.autoStop !== undefined
        ? Boolean(opts.autoStop)
        : (process.argv.indexOf('--auto-stop') !== -1 || process.env.AUTO_STOP === '1');
    const idleGraceMs = opts.idleGraceMs !== undefined ? opts.idleGraceMs : 8000;
    const startupTimeoutMs = opts.startupTimeoutMs !== undefined ? opts.startupTimeoutMs : 60000;

    const sseClients = new Set();
    let hasSeenClient = false;
    let shutdownTimer = null;
    let startupTimer = null;
    let keepaliveTimer = null;
    let isStopping = false;

    function clearTimers() {
        if (shutdownTimer) {
            clearTimeout(shutdownTimer);
            shutdownTimer = null;
        }
        if (startupTimer) {
            clearTimeout(startupTimer);
            startupTimer = null;
        }
        if (keepaliveTimer) {
            clearInterval(keepaliveTimer);
            keepaliveTimer = null;
        }
    }

    function scheduleAutoStop(delayMs) {
        if (!autoStop || isStopping) {
            return;
        }
        if (shutdownTimer) {
            clearTimeout(shutdownTimer);
        }
        shutdownTimer = setTimeout(function () {
            if (sseClients.size === 0 && !isStopping) {
                if (typeof opts.onAutoStop === 'function') {
                    opts.onAutoStop();
                }
                stopController().catch(function () {});
            }
        }, delayMs);
        if (typeof shutdownTimer.unref === 'function') {
            shutdownTimer.unref();
        }
    }

    const server = http.createServer(async function (req, res) {
        const urlObj = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
        const pathname = urlObj.pathname;
        const method = req.method.toUpperCase();

        try {
            // Live client presence stream (for auto-stop when last browser tab closes)
            if (method === 'GET' && pathname === '/api/events') {
                res.writeHead(200, {
                    'Content-Type': 'text/event-stream; charset=utf-8',
                    'Cache-Control': 'no-cache, no-transform',
                    Connection: 'keep-alive'
                });
                res.write('event: connected\ndata: {"autoStop":' + JSON.stringify(autoStop) + '}\n\n');
                sseClients.add(res);
                hasSeenClient = true;
                if (startupTimer) {
                    clearTimeout(startupTimer);
                    startupTimer = null;
                }
                if (shutdownTimer) {
                    clearTimeout(shutdownTimer);
                    shutdownTimer = null;
                }
                req.on('close', function () {
                    sseClients.delete(res);
                    if (sseClients.size === 0 && hasSeenClient) {
                        scheduleAutoStop(idleGraceMs);
                    }
                });
                return;
            }

            if (method === 'POST' && pathname === '/api/shutdown') {
                sendJson(res, 200, { stopping: true });
                setTimeout(function () { stopController().catch(function () {}); }, 50);
                return;
            }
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
                sendJson(res, 200, { projectRoot: projectRoot, groups: listWorkspaceGroups(projectRoot) });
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

            // Code Learning Helper endpoints
            if (method === 'GET' && pathname === '/api/learn/lessons') {
                sendJson(res, 200, { lessons: listLessons() });
                return;
            }

            if (method === 'GET' && pathname === '/api/learn/lesson') {
                const id = urlObj.searchParams.get('id') || '';
                const lesson = getLesson(id);
                if (!lesson) {
                    sendJson(res, 404, { error: 'Lesson not found' });
                    return;
                }
                sendJson(res, 200, { lesson: lesson });
                return;
            }

            if (method === 'POST' && pathname === '/api/learn/check') {
                const body = await readJsonBody(req);
                sendJson(res, 200, await checkLesson(body.lessonId, body.code, { projectRoot: projectRoot }));
                return;
            }

            if (method === 'POST' && pathname === '/api/learn/explain') {
                const body = await readJsonBody(req);
                const kind = body.kind || detectFileKind(body.path);
                sendJson(res, 200, await explainCode(String(body.code || ''), kind, { apiRef: apiRef }));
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

    async function stopController() {
        if (isStopping) {
            return;
        }
        isStopping = true;
        clearTimers();
        sseClients.forEach(function (clientRes) {
            try { clientRes.end(); } catch (e) {}
        });
        sseClients.clear();
        await bridge.disconnectAll();
        return new Promise(function (resolve, reject) {
            server.close(function (err) {
                if (err) reject(err);
                else resolve();
            });
        });
    }

    return {
        server: server,
        bridge: bridge,
        activeClientCount: function () { return sseClients.size; },
        start: function () {
            return new Promise(function (resolve) {
                server.listen(port, host, function () {
                    const addr = server.address();
                    keepaliveTimer = setInterval(function () {
                        sseClients.forEach(function (clientRes) {
                            try { clientRes.write(': ping\n\n'); } catch (e) {}
                        });
                    }, 20000);
                    if (typeof keepaliveTimer.unref === 'function') {
                        keepaliveTimer.unref();
                    }
                    if (autoStop && startupTimeoutMs > 0) {
                        startupTimer = setTimeout(function () {
                            if (!hasSeenClient && sseClients.size === 0 && !isStopping) {
                                stopController().catch(function () {});
                            }
                        }, startupTimeoutMs);
                        if (typeof startupTimer.unref === 'function') {
                            startupTimer.unref();
                        }
                    }
                    resolve({ host: host, port: addr.port, url: 'http://' + host + ':' + addr.port });
                });
            });
        },
        stop: stopController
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
