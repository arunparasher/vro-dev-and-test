/**
 * Client and disk cache for the modernvroapi.in static JSON API.
 * Endpoints:
 *   {baseUrl}/plugins.json
 *   {baseUrl}/classes.json
 *   {baseUrl}/plugins/{pluginId}.json
 *   {baseUrl}/plugins/{pluginId}/{ClassName}.json
 *
 * Includes a built-in core vRO SDK fallback seed so validation and lookups
 * still work in air-gapped labs or offline test runs.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_BASE_URL = 'https://modernvroapi.in/api/v1';

const CORE_PLUGINS_SEED = [
    { id: 'o11n-core', name: 'System (Core Classes)', description: 'Core Orchestrator scripting objects', badge: 'IN-BUILT' },
    { id: 'o11n-plugin-rest', name: 'REST API', description: 'HTTP-REST client objects', badge: 'OFFICIAL' }
];

const CORE_CLASSES_SEED = {
    System: {
        plugin: 'o11n-core',
        pluginName: 'System (Core Classes)',
        name: 'System',
        description: 'Core Orchestrator system utilities, logging, modules, and workflow context.',
        attributes: [],
        methods: [
            { name: 'log', parameters: 'string message', returnType: 'void', description: 'Logs an informational message.' },
            { name: 'warn', parameters: 'string message', returnType: 'void', description: 'Logs a warning message.' },
            { name: 'error', parameters: 'string message', returnType: 'void', description: 'Logs an error message.' },
            { name: 'debug', parameters: 'string message', returnType: 'void', description: 'Logs a debug message.' },
            { name: 'sleep', parameters: 'number milliseconds', returnType: 'void', description: 'Pauses workflow execution.' },
            { name: 'nextUUID', parameters: '', returnType: 'string', description: 'Generates a random UUID.' },
            { name: 'getContext', parameters: '', returnType: 'WorkflowToken', description: 'Returns the current execution context.' },
            { name: 'getModule', parameters: 'string moduleName', returnType: 'Module', description: 'Loads an Action module by name.' },
            { name: 'waitUntil', parameters: 'Date date, number pollRate', returnType: 'void', description: 'Waits until the target date.' }
        ]
    },
    Server: {
        plugin: 'o11n-core',
        pluginName: 'System (Core Classes)',
        name: 'Server',
        description: 'Orchestrator inventory, configuration element, and credential lookup API.',
        attributes: [],
        methods: [
            { name: 'getAllForType', parameters: 'string type', returnType: 'Array/any', description: 'Lists all objects of a plugin type.' },
            { name: 'findAllForType', parameters: 'string type, string query', returnType: 'Array/any', description: 'Searches objects of a plugin type.' },
            { name: 'getWorkflowWithId', parameters: 'string id', returnType: 'Workflow', description: 'Finds a workflow by UUID.' },
            { name: 'getConfigurationElementCategoryWithPath', parameters: 'string path', returnType: 'ConfigurationElementCategory', description: 'Loads a configuration category.' },
            { name: 'getCredential', parameters: 'string key', returnType: 'Credential', description: 'Retrieves a stored credential.' }
        ]
    },
    LockingSystem: {
        plugin: 'o11n-core',
        pluginName: 'System (Core Classes)',
        name: 'LockingSystem',
        description: 'Distributed locking primitives across concurrent vRO workflow runs.',
        attributes: [],
        methods: [
            { name: 'lock', parameters: 'string lockId, string owner', returnType: 'boolean', description: 'Attempts to acquire a lock immediately.' },
            { name: 'lockAndWait', parameters: 'string lockId, string owner', returnType: 'void', description: 'Blocks until the lock is acquired.' },
            { name: 'unlock', parameters: 'string lockId, string owner', returnType: 'boolean', description: 'Releases a lock owned by owner.' },
            { name: 'retrieveAll', parameters: '', returnType: 'Array/string', description: 'Lists active locks.' }
        ]
    },
    Properties: {
        plugin: 'o11n-core',
        pluginName: 'System (Core Classes)',
        name: 'Properties',
        description: 'Key-value property map.',
        attributes: [
            { name: 'keys', type: 'Array/string', description: 'Keys stored in the map.' }
        ],
        methods: [
            { name: 'put', parameters: 'string key, any value', returnType: 'void', description: 'Stores a key-value entry.' },
            { name: 'get', parameters: 'string key', returnType: 'any', description: 'Retrieves a value by key.' },
            { name: 'remove', parameters: 'string key', returnType: 'void', description: 'Deletes a key from the map.' }
        ]
    },
    RESTHost: {
        plugin: 'o11n-plugin-rest',
        pluginName: 'REST API',
        name: 'RESTHost',
        description: 'Configured HTTP-REST endpoint.',
        attributes: [
            { name: 'name', type: 'string', description: 'Configured REST host name.' },
            { name: 'url', type: 'string', description: 'Base URL.' }
        ],
        methods: [
            { name: 'createRequest', parameters: 'string method, string uri, string content', returnType: 'RESTRequest', description: 'Creates a RESTRequest.' },
            { name: 'createRequest', parameters: 'string method, string uri', returnType: 'RESTRequest', description: 'Creates a RESTRequest without body.' }
        ]
    },
    RESTRequest: {
        plugin: 'o11n-plugin-rest',
        pluginName: 'REST API',
        name: 'RESTRequest',
        description: 'Executable HTTP-REST request.',
        attributes: [
            { name: 'contentType', type: 'string', description: 'Content-Type header.' }
        ],
        methods: [
            { name: 'setHeader', parameters: 'string name, string value', returnType: 'void', description: 'Sets an HTTP header.' },
            { name: 'execute', parameters: '', returnType: 'RESTResponse', description: 'Executes the HTTP request.' }
        ]
    },
    RESTResponse: {
        plugin: 'o11n-plugin-rest',
        pluginName: 'REST API',
        name: 'RESTResponse',
        description: 'HTTP-REST response.',
        attributes: [
            { name: 'statusCode', type: 'number', description: 'HTTP status code.' },
            { name: 'contentAsString', type: 'string', description: 'Response body string.' },
            { name: 'headers', type: 'Properties', description: 'Response headers map.' }
        ],
        methods: [
            { name: 'getAllHeaders', parameters: '', returnType: 'Properties', description: 'Returns all response headers.' }
        ]
    }
};

/**
 * Computes parameter count from a vRO signature parameter list string.
 * Examples: "" -> 0, "void" -> 0, "string a, number b" -> 2.
 */
function countSignatureParams(paramsStr) {
    const p = String(paramsStr || '').trim();
    if (!p || p === 'void') {
        return 0;
    }
    let depth = 0;
    let count = 1;
    for (let i = 0; i < p.length; i++) {
        const ch = p[i];
        if (ch === '(' || ch === '<' || ch === '[') {
            depth++;
        } else if (ch === ')' || ch === '>' || ch === ']') {
            depth--;
        } else if (ch === ',' && depth === 0) {
            count++;
        }
    }
    return count;
}

/**
 * Converts a vRO scripting type string (e.g. "REST:RESTHost", "Array/VC:VirtualMachine")
 * into candidate class names for SDK lookup.
 */
function typeToClassCandidates(typeName) {
    if (!typeName) {
        return [];
    }
    const clean = String(typeName).trim().replace(/^Array\//i, '');
    const colonMatch = clean.match(/^([A-Za-z0-9_]+):(.+)$/);
    if (!colonMatch) {
        return [clean];
    }
    const prefix = colonMatch[1];
    const base = colonMatch[2];
    const capPrefix = prefix.charAt(0).toUpperCase() + prefix.slice(1).toLowerCase();
    return Array.from(new Set([base, capPrefix + base, prefix + base, prefix.toUpperCase() + base]));
}

/**
 * Computes Levenshtein edit distance for close-match method suggestions.
 */
function editDistance(a, b) {
    const s1 = a.toLowerCase();
    const s2 = b.toLowerCase();
    const dp = [];
    for (let i = 0; i <= s1.length; i++) {
        dp[i] = [i];
    }
    for (let j = 0; j <= s2.length; j++) {
        dp[0][j] = j;
    }
    for (let i = 1; i <= s1.length; i++) {
        for (let j = 1; j <= s2.length; j++) {
            dp[i][j] = Math.min(
                dp[i - 1][j] + 1,
                dp[i][j - 1] + 1,
                dp[i - 1][j - 1] + (s1[i - 1] === s2[j - 1] ? 0 : 1)
            );
        }
    }
    return dp[s1.length][s2.length];
}

/**
 * Suggests closest candidate identifiers for an unknown method or class name.
 */
function suggestClosest(target, candidates, limit) {
    const maxResults = limit || 3;
    const lower = target.toLowerCase();
    return candidates
        .map(function (c) {
            const cl = c.toLowerCase();
            if (cl.indexOf(lower) !== -1 || lower.indexOf(cl) !== -1) {
                return { candidate: c, score: 0 };
            }
            return { candidate: c, score: editDistance(target, c) };
        })
        .filter(function (entry) {
            return entry.score <= Math.max(2, Math.floor(target.length / 2));
        })
        .sort(function (a, b) {
            return a.score - b.score || a.candidate.length - b.candidate.length;
        })
        .slice(0, maxResults)
        .map(function (entry) { return entry.candidate; });
}

/**
 * Creates a modernvroapi.in client with disk cache and offline core fallback.
 *
 * @param {Object} [options]
 * @param {string} [options.baseUrl='https://modernvroapi.in/api/v1']
 * @param {string} [options.cacheDir]
 * @param {number} [options.ttlHours=24]
 * @param {number} [options.timeoutMs=5000]
 * @param {boolean} [options.offline=false]
 * @param {Function} [options.fetchFn]
 */
function createApiReference(options) {
    const opts = options || {};
    const baseUrl = String(opts.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
    const cacheDir = opts.cacheDir || path.join(os.homedir(), '.vro-dev-and-test', 'apiref-cache');
    const ttlMs = (opts.ttlHours !== undefined ? opts.ttlHours : 24) * 3600 * 1000;
    const timeoutMs = opts.timeoutMs !== undefined ? opts.timeoutMs : 5000;
    const offline = Boolean(opts.offline);
    const fetchFn = opts.fetchFn || (typeof fetch === 'function' ? fetch : null);

    const memoryCache = new Map();

    function getCachePath(url) {
        const hash = crypto.createHash('sha1').update(url).digest('hex').slice(0, 16);
        return path.join(cacheDir, hash + '.json');
    }

    function readDiskCache(url) {
        const filePath = getCachePath(url);
        if (!fs.existsSync(filePath)) {
            return null;
        }
        try {
            const stat = fs.statSync(filePath);
            if (ttlMs > 0 && Date.now() - stat.mtimeMs > ttlMs) {
                return null;
            }
            return JSON.parse(fs.readFileSync(filePath, 'utf8'));
        } catch (e) {
            return null;
        }
    }

    function writeDiskCache(url, data) {
        try {
            fs.mkdirSync(cacheDir, { recursive: true });
            fs.writeFileSync(getCachePath(url), JSON.stringify(data), 'utf8');
        } catch (e) {
            // Non-fatal if cache directory is read-only
        }
    }

    async function fetchJson(relativePath) {
        const url = baseUrl + relativePath;
        if (memoryCache.has(url)) {
            return memoryCache.get(url);
        }
        const cached = readDiskCache(url);
        if (cached !== null) {
            memoryCache.set(url, cached);
            return cached;
        }
        if (offline || !fetchFn) {
            return null;
        }
        const controller = new AbortController();
        const timer = setTimeout(function () { controller.abort(); }, timeoutMs);
        try {
            const res = await fetchFn(url, { signal: controller.signal });
            if (!res.ok) {
                return null;
            }
            const data = await res.json();
            memoryCache.set(url, data);
            writeDiskCache(url, data);
            return data;
        } catch (e) {
            return null;
        } finally {
            clearTimeout(timer);
        }
    }

    async function listPlugins() {
        const remote = await fetchJson('/plugins.json');
        if (Array.isArray(remote)) {
            return remote;
        }
        if (remote && Array.isArray(remote.plugins)) {
            return remote.plugins;
        }
        return CORE_PLUGINS_SEED.slice();
    }

    async function getClassIndex() {
        const remote = await fetchJson('/classes.json');
        if (remote && typeof remote === 'object') {
            return remote;
        }
        const fallback = {};
        Object.keys(CORE_CLASSES_SEED).forEach(function (name) {
            const cls = CORE_CLASSES_SEED[name];
            fallback[name] = [{ plugin: cls.plugin, url: '/plugins/' + cls.plugin + '/' + name + '.json' }];
        });
        return fallback;
    }

    async function getClass(className, pluginId) {
        if (!className) {
            return null;
        }
        const index = await getClassIndex();
        const entries = index[className];
        let targetPlugin = pluginId;
        let classPath = null;

        if (Array.isArray(entries) && entries.length > 0) {
            const match = targetPlugin
                ? entries.find(function (e) { return e.plugin === targetPlugin; }) || entries[0]
                : entries[0];
            targetPlugin = match.plugin;
            classPath = match.url && match.url.startsWith('/')
                ? match.url.replace(/^\/api\/v1/, '')
                : '/plugins/' + targetPlugin + '/' + className + '.json';
        } else if (targetPlugin) {
            classPath = '/plugins/' + targetPlugin + '/' + className + '.json';
        }

        if (classPath) {
            const remoteClass = await fetchJson(classPath);
            if (remoteClass && remoteClass.name) {
                return remoteClass;
            }
        }

        return CORE_CLASSES_SEED[className] || null;
    }

    async function searchClasses(query, limit) {
        const q = String(query || '').trim().toLowerCase();
        const max = limit || 20;
        const index = await getClassIndex();
        const results = [];

        const names = Object.keys(index);
        for (let i = 0; i < names.length; i++) {
            const name = names[i];
            if (!q || name.toLowerCase().indexOf(q) !== -1) {
                results.push({
                    name: name,
                    plugins: (index[name] || []).map(function (entry) { return entry.plugin; })
                });
                if (results.length >= max) {
                    break;
                }
            }
        }
        return results;
    }

    async function getMethodSignature(className, methodName, pluginId) {
        const cls = await getClass(className, pluginId);
        if (!cls || !Array.isArray(cls.methods)) {
            return { found: false, classFound: Boolean(cls), overloads: [] };
        }
        const overloads = cls.methods.filter(function (m) {
            return m.name === methodName;
        });
        return {
            found: overloads.length > 0,
            classFound: true,
            className: cls.name,
            plugin: cls.plugin,
            overloads: overloads
        };
    }

    async function checkMethodCall(className, methodName, argCount) {
        const cls = await getClass(className);
        if (!cls) {
            return { status: 'unknown_class', suggestions: [], overloads: [] };
        }
        const methods = Array.isArray(cls.methods) ? cls.methods : [];
        const overloads = methods.filter(function (m) { return m.name === methodName; });

        if (overloads.length === 0) {
            const allMethodNames = Array.from(new Set(methods.map(function (m) { return m.name; })));
            return {
                status: 'unknown_method',
                className: cls.name,
                suggestions: suggestClosest(methodName, allMethodNames, 3),
                overloads: []
            };
        }

        if (typeof argCount === 'number') {
            const expectedCounts = overloads.map(function (m) {
                if (typeof m.parameters === 'string') {
                    return countSignatureParams(m.parameters);
                }
                if (Array.isArray(m.parameters)) {
                    return m.parameters.length;
                }
                if (typeof m.signature === 'string') {
                    const paren = m.signature.match(/\(([^)]*)\)/);
                    return paren ? countSignatureParams(paren[1]) : argCount;
                }
                return argCount;
            });

            if (expectedCounts.indexOf(argCount) === -1) {
                return {
                    status: 'arity_mismatch',
                    className: cls.name,
                    expectedCounts: expectedCounts,
                    overloads: overloads
                };
            }
        }

        return { status: 'ok', className: cls.name, overloads: overloads };
    }

    return {
        baseUrl: baseUrl,
        listPlugins: listPlugins,
        getClass: getClass,
        searchClasses: searchClasses,
        getMethodSignature: getMethodSignature,
        checkMethodCall: checkMethodCall
    };
}

module.exports = {
    createApiReference: createApiReference,
    typeToClassCandidates: typeToClassCandidates,
    countSignatureParams: countSignatureParams,
    CORE_CLASSES_SEED: CORE_CLASSES_SEED
};
