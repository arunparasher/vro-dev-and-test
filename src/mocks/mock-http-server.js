/**
 * Lightweight standalone HTTP mock server for testing vRO REST integrations
 * against an external endpoint (e.g., Postman, curl, or a dev vRO REST host).
 */

'use strict';

const http = require('http');
const { createVcfaSeedState, handleVcfaRoute } = require('./vcfa-routes');

/**
 * Builds a default seed dataset for out-of-the-box local testing.
 */
function createDefaultSeed() {
    return {
        tokens: new Set(),
        resources: [
            { id: 'res-101', name: 'app-vm-01', status: 'active', environment: 'dev' },
            { id: 'res-102', name: 'app-vm-02', status: 'active', environment: 'staging' }
        ]
    };
}

/**
 * Sends a JSON response cleanly.
 */
function sendJson(res, statusCode, payload, headers) {
    const extraHeaders = headers || {};
    const responseHeaders = Object.assign({ 'Content-Type': 'application/json' }, extraHeaders);
    res.writeHead(statusCode, responseHeaders);
    res.end(payload === undefined || payload === null ? '' : JSON.stringify(payload));
}

/**
 * Reads and parses the incoming HTTP request body.
 */
function readBody(req) {
    return new Promise(function (resolve, reject) {
        const chunks = [];
        req.on('data', function (chunk) { chunks.push(chunk); });
        req.on('end', function () {
            const raw = Buffer.concat(chunks).toString('utf8');
            if (!raw) {
                resolve(null);
                return;
            }
            try {
                resolve(JSON.parse(raw));
            } catch (e) {
                resolve(raw);
            }
        });
        req.on('error', reject);
    });
}

/**
 * Creates a configurable local HTTP mock server.
 *
 * @param {Object} [options]
 * @param {number} [options.port=9669]
 * @param {string} [options.host='127.0.0.1']
 * @returns {Object}
 */
function createMockHttpServer(options) {
    const opts = options || {};
    const host = opts.host || '127.0.0.1';
    const port = opts.port !== undefined ? opts.port : Number(process.env.MOCK_PORT || 9669);

    let state = createDefaultSeed();
    let vcfaState = createVcfaSeedState();
    let callLog = [];
    const customRoutes = [];

    function registerRoute(method, pattern, handler) {
        customRoutes.push({
            method: String(method || 'GET').toUpperCase(),
            pattern: pattern,
            handler: handler
        });
    }

    function reset() {
        state = createDefaultSeed();
        vcfaState = createVcfaSeedState();
        callLog = [];
    }

    function matchCustomRoute(method, pathname) {
        for (let i = 0; i < customRoutes.length; i++) {
            const route = customRoutes[i];
            if (route.method !== method) {
                continue;
            }
            if (route.pattern instanceof RegExp && route.pattern.test(pathname)) {
                return route;
            }
            if (route.pattern === pathname) {
                return route;
            }
        }
        return null;
    }

    const server = http.createServer(async function (req, res) {
        const urlObj = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
        const pathname = urlObj.pathname;
        const method = req.method.toUpperCase();
        const body = await readBody(req);

        callLog.push({
            method: method,
            path: pathname,
            headers: req.headers,
            body: body
        });

        // Built-in diagnostics & state reset endpoints
        if (method === 'GET' && pathname === '/__health') {
            sendJson(res, 200, { status: 'ok', activeTokens: state.tokens.size });
            return;
        }
        if (method === 'GET' && pathname === '/__calls') {
            sendJson(res, 200, { calls: callLog });
            return;
        }
        if (method === 'POST' && pathname === '/__reset') {
            reset();
            sendJson(res, 200, { reset: true });
            return;
        }

        const custom = matchCustomRoute(method, pathname);
        if (custom) {
            const customRes = await custom.handler({ method: method, path: pathname, headers: req.headers, body: body, state: state });
            sendJson(res, customRes.statusCode || 200, customRes.body, customRes.headers);
            return;
        }

        // Default demo REST endpoints for vRO development
        if (method === 'POST' && pathname === '/v1/auth/login') {
            const authHeader = req.headers.authorization || '';
            if (!authHeader.startsWith('Basic ')) {
                sendJson(res, 401, { message: 'Missing Basic authorization header' });
                return;
            }
            const token = 'vro-mock-session-' + Date.now();
            state.tokens.add(token);
            sendJson(res, 200, { token: token }, { 'x-vro-session': token });
            return;
        }

        if (method === 'GET' && pathname === '/v1/resources') {
            const session = req.headers['x-vro-session'];
            if (!session || !state.tokens.has(session)) {
                sendJson(res, 401, { message: 'Unauthorized' });
                return;
            }
            sendJson(res, 200, state.resources);
            return;
        }

        if (method === 'DELETE' && pathname === '/v1/auth/logout') {
            const session = req.headers['x-vro-session'];
            if (session) {
                state.tokens.delete(session);
            }
            sendJson(res, 204, null);
            return;
        }

        const vcfaResponse = handleVcfaRoute({
            method: method,
            path: pathname,
            headers: req.headers,
            body: body,
            vcfa: vcfaState
        });
        if (vcfaResponse) {
            sendJson(res, vcfaResponse.statusCode, vcfaResponse.body, vcfaResponse.headers);
            return;
        }

        sendJson(res, 404, { message: 'Not Found' });
    });

    return {
        server: server,
        registerRoute: registerRoute,
        reset: reset,
        getCalls: function () { return callLog.slice(); },
        start: function () {
            return new Promise(function (resolve) {
                server.listen(port, host, function () {
                    const addr = server.address();
                    resolve({ host: host, port: addr.port, url: 'http://' + host + ':' + addr.port });
                });
            });
        },
        stop: function () {
            return new Promise(function (resolve, reject) {
                server.close(function (err) {
                    if (err) {
                        reject(err);
                    } else {
                        resolve();
                    }
                });
            });
        }
    };
}

if (require.main === module) {
    const instance = createMockHttpServer();
    instance.start().then(function (info) {
        console.log('vRO Mock HTTP Server listening at ' + info.url);
    });
}

module.exports = {
    createMockHttpServer: createMockHttpServer
};
