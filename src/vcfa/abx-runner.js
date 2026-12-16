/**
 * Local ABX (Action-Based Extensibility) runner for Node.js and Python actions.
 * Simulates VCF Automation's `handler(context, inputs)` contract locally.
 */

'use strict';

const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createMockRestHost } = require('../mocks/mock-rest-host');

const PYTHON_SHIM = `
import json, re, sys

payload = json.load(sys.stdin)
source = payload["source"]
inputs = payload.get("inputs") or {}
secrets = payload.get("secrets") or {}
routes = payload.get("routes") or []
exec_ctx = payload.get("executionContext") or {}
logs = []
http_calls = []
secrets_accessed = []

class MockContext:
    def __init__(self):
        self.executionContext = exec_ctx

    def getSecret(self, name):
        secrets_accessed.append(name)
        return secrets.get(name)

    def log(self, *args):
        logs.append({"level": "info", "message": " ".join(str(a) for a in args)})

    def request(self, url, method="GET", body=None, headers=None):
        m = str(method or "GET").upper()
        call = {"method": m, "url": str(url), "headers": headers or {}, "body": body}
        http_calls.append(call)
        clean_url = str(url).split("?")[0]
        for r in routes:
            if str(r.get("method", "GET")).upper() != m:
                continue
            pattern = r.get("path", "")
            if pattern == clean_url or re.match("^" + re.sub(r":[^/]+", "[^/]+", pattern) + "$", clean_url):
                return {
                    "statusCode": r.get("statusCode", 200),
                    "body": r.get("body"),
                    "headers": r.get("headers") or {}
                }
        return {"statusCode": 404, "body": {"message": "Not Found"}, "headers": {}}

namespace = {}
exec(compile(source, payload.get("filename", "abx_action.py"), "exec"), namespace)
handler = namespace.get("handler")
if not callable(handler):
    raise RuntimeError("Python ABX action must define a 'handler(context, inputs)' function.")

ctx = MockContext()
result = handler(ctx, inputs)
print(json.dumps({
    "result": result,
    "logs": logs,
    "httpCalls": http_calls,
    "secretsAccessed": secrets_accessed
}))
`;

/**
 * Normalizes routes into a serializable `{ method, path, statusCode, body, headers }` list
 * for Python ABX execution, or invokes `createMockRestHost` for Node.js actions.
 */
function normalizeStaticRoutes(routes) {
    if (!routes) {
        return [];
    }
    if (Array.isArray(routes)) {
        return routes.map(function (r) {
            const resp = typeof r.handler === 'function' ? r.handler({ method: r.method, url: r.path }) : r.handler;
            return {
                method: r.method || 'GET',
                path: r.path,
                statusCode: resp && resp.statusCode !== undefined ? resp.statusCode : (r.statusCode || 200),
                body: resp && resp.body !== undefined ? resp.body : r.body,
                headers: (resp && resp.headers) || r.headers || {}
            };
        });
    }
    return Object.keys(routes).map(function (key) {
        const parts = key.trim().split(/\s+/);
        const method = parts.length > 1 ? parts[0].toUpperCase() : 'GET';
        const routePath = parts.length > 1 ? parts.slice(1).join(' ') : parts[0];
        const val = routes[key];
        return {
            method: method,
            path: routePath,
            statusCode: val && val.statusCode !== undefined ? val.statusCode : 200,
            body: val && val.body !== undefined ? val.body : val,
            headers: (val && val.headers) || {}
        };
    });
}

/**
 * Executes a Node.js ABX script inside an isolated VM context.
 */
async function runNodeAbx(source, options) {
    const opts = options || {};
    const logs = [];
    const secrets = opts.secrets || {};
    const secretsAccessed = [];
    const restHost = opts.restHost || createMockRestHost({ routes: opts.routes || [] });
    const executionContext = Object.assign({
        orgId: 'mock-org-01',
        projectId: 'mock-project-01',
        userName: 'abx-dev@example.local',
        requestId: crypto.randomUUID()
    }, opts.executionContext || {});

    function addLog(level, args) {
        const message = Array.prototype.slice.call(args).map(function (a) {
            return typeof a === 'object' ? JSON.stringify(a) : String(a);
        }).join(' ');
        logs.push({ level: level, message: message });
    }

    const moduleObj = { exports: {} };
    const sandbox = {
        module: moduleObj,
        exports: moduleObj.exports,
        Buffer: Buffer,
        URL: URL,
        setTimeout: setTimeout,
        clearTimeout: clearTimeout,
        console: {
            log: function () { addLog('info', arguments); },
            warn: function () { addLog('warn', arguments); },
            error: function () { addLog('error', arguments); }
        }
    };

    vm.createContext(sandbox);
    vm.runInContext(source, sandbox, { filename: opts.filename || 'abx-action.js' });

    const handlerFn = typeof moduleObj.exports === 'function'
        ? moduleObj.exports
        : (moduleObj.exports && typeof moduleObj.exports.handler === 'function'
            ? moduleObj.exports.handler
            : (typeof sandbox.handler === 'function' ? sandbox.handler : null));

    if (!handlerFn) {
        throw new Error("Node.js ABX action must export a 'handler(context, inputs)' function.");
    }

    const context = {
        executionContext: executionContext,
        log: function () { addLog('info', arguments); },
        getSecret: function (name) {
            secretsAccessed.push(name);
            return Object.prototype.hasOwnProperty.call(secrets, name) ? secrets[name] : null;
        },
        request: async function (urlOrOpts, method, body, headers) {
            const reqCfg = typeof urlOrOpts === 'object' && urlOrOpts !== null
                ? urlOrOpts
                : { url: urlOrOpts, method: method || 'GET', body: body, headers: headers };

            if (typeof opts.requestHandler === 'function') {
                return opts.requestHandler(reqCfg);
            }
            const reqMethod = String(reqCfg.method || 'GET').toUpperCase();
            const content = reqCfg.body !== undefined && reqCfg.body !== null
                ? (typeof reqCfg.body === 'string' ? reqCfg.body : JSON.stringify(reqCfg.body))
                : '';
            const req = restHost.createRequest(reqMethod, reqCfg.url, content);
            if (reqCfg.headers) {
                Object.keys(reqCfg.headers).forEach(function (k) {
                    req.setHeader(k, reqCfg.headers[k]);
                });
            }
            const resp = req.execute();
            let parsed = resp.contentAsString;
            if (parsed) {
                try {
                    parsed = JSON.parse(parsed);
                } catch (e) {
                    // Preserve non-JSON text body
                }
            }
            return {
                statusCode: resp.statusCode,
                body: parsed,
                headers: resp.headers
            };
        }
    };

    const inputsCopy = JSON.parse(JSON.stringify(opts.inputs || {}));
    const result = await handlerFn(context, inputsCopy);

    return {
        runtime: 'nodejs',
        result: result !== undefined ? JSON.parse(JSON.stringify(result)) : null,
        logs: logs,
        httpCalls: typeof restHost.getCalls === 'function' ? restHost.getCalls() : [],
        secretsAccessed: secretsAccessed
    };
}

/**
 * Executes a Python ABX script via `python3` subprocess shim.
 */
function runPythonAbx(source, options) {
    const opts = options || {};
    const pythonBin = opts.pythonBin || 'python3';
    const payload = {
        source: source,
        filename: opts.filename || 'abx-action.py',
        inputs: opts.inputs || {},
        secrets: opts.secrets || {},
        routes: normalizeStaticRoutes(opts.routes),
        executionContext: Object.assign({
            orgId: 'mock-org-01',
            projectId: 'mock-project-01',
            userName: 'abx-dev@example.local',
            requestId: crypto.randomUUID()
        }, opts.executionContext || {})
    };

    const proc = spawnSync(pythonBin, ['-c', PYTHON_SHIM], {
        input: JSON.stringify(payload),
        encoding: 'utf8',
        timeout: opts.timeoutMs || 10000
    });

    if (proc.error) {
        throw new Error('Failed to launch Python runtime (' + pythonBin + '): ' + proc.error.message);
    }
    if (proc.status !== 0) {
        throw new Error('Python ABX execution failed: ' + (proc.stderr || proc.stdout || 'Exit code ' + proc.status));
    }

    const parsed = JSON.parse(proc.stdout.trim());
    return {
        runtime: 'python',
        result: parsed.result,
        logs: parsed.logs || [],
        httpCalls: parsed.httpCalls || [],
        secretsAccessed: parsed.secretsAccessed || []
    };
}

/**
 * Executes an ABX action from raw source code.
 */
async function runAbxCode(source, options) {
    const opts = options || {};
    const runtime = opts.runtime || (opts.filename && opts.filename.endsWith('.py') ? 'python' : 'nodejs');
    if (runtime === 'python') {
        return runPythonAbx(source, opts);
    }
    return runNodeAbx(source, opts);
}

/**
 * Executes an ABX action file (`.js` or `.py`) from disk.
 */
async function runAbxFile(filePath, options) {
    const resolved = path.resolve(filePath);
    const source = fs.readFileSync(resolved, 'utf8');
    const runtime = (options && options.runtime) || (resolved.endsWith('.py') ? 'python' : 'nodejs');
    return runAbxCode(source, Object.assign({}, options, { filename: resolved, runtime: runtime }));
}

module.exports = {
    runAbxCode: runAbxCode,
    runAbxFile: runAbxFile
};
