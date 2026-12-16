/**
 * vRO (Aria Automation Orchestrator / vRealize Orchestrator) local Rhino runtime simulator.
 * Provides isolated VM globals for System, Server, Properties, LockingSystem, and RESTHost.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createMockRestHost } = require('../mocks/mock-rest-host');

/**
 * Simulated vRO Properties map (`new Properties()`).
 */
class VroProperties {
    constructor(initial) {
        this._store = Object.create(null);
        if (initial && typeof initial === 'object') {
            const keys = Object.keys(initial);
            for (let i = 0; i < keys.length; i++) {
                this._store[keys[i]] = initial[keys[i]];
            }
        }
    }

    put(key, value) {
        this._store[String(key)] = value;
    }

    get(key) {
        const k = String(key);
        return Object.prototype.hasOwnProperty.call(this._store, k) ? this._store[k] : null;
    }

    remove(key) {
        delete this._store[String(key)];
    }

    get keys() {
        return Object.keys(this._store);
    }

    toJSON() {
        return Object.assign({}, this._store);
    }
}

/**
 * Extracts formal parameter names from leading JSDoc `@param` annotations.
 *
 * @param {string} source
 * @returns {string[]}
 */
function extractJSDocParams(source) {
    const docMatch = source.match(/^\s*\/\*\*([\s\S]*?)\*\//);
    if (!docMatch) {
        return [];
    }
    const params = [];
    const paramRegex = /@param\s+\{[^}]+\}\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/g;
    let match;
    while ((match = paramRegex.exec(docMatch[1])) !== null) {
        params.push(match[1]);
    }
    return params;
}

/**
 * Loads all `.js` action scripts from `<actionsRoot>/<moduleName>/`.
 * Supports both authentic vRO action bodies (with top-level `return`) and
 * multi-function helper modules.
 *
 * @param {string} moduleName
 * @param {string} actionsRoot
 * @param {Object} sandbox
 * @returns {Object}
 */
function loadDiskModule(moduleName, actionsRoot, sandbox) {
    const moduleDir = path.join(actionsRoot, moduleName);
    if (!fs.existsSync(moduleDir) || !fs.statSync(moduleDir).isDirectory()) {
        throw new Error("vRO module not found: '" + moduleName + "' (checked " + moduleDir + ')');
    }

    const moduleExports = {};
    const entries = fs.readdirSync(moduleDir).filter(function (name) {
        return name.endsWith('.js');
    }).sort();

    for (let i = 0; i < entries.length; i++) {
        const fileName = entries[i];
        const actionName = path.basename(fileName, '.js');
        const fullPath = path.join(moduleDir, fileName);
        const source = fs.readFileSync(fullPath, 'utf8');

        try {
            new vm.Script(source, { filename: fullPath });
            // Valid standalone script: execute in a child proxy that shares vRO globals
            const moduleScope = Object.create(sandbox);
            vm.runInNewContext(source, moduleScope, { filename: fullPath });

            const definedKeys = Object.keys(moduleScope);
            for (let k = 0; k < definedKeys.length; k++) {
                const key = definedKeys[k];
                if (typeof moduleScope[key] === 'function') {
                    moduleExports[key] = moduleScope[key];
                }
            }
        } catch (err) {
            if (!/Illegal return statement/.test(err.message)) {
                throw err;
            }
            const params = extractJSDocParams(source);
            const wrapped = '(function(' + params.join(', ') + ') {\n' + source + '\n})';
            moduleExports[actionName] = vm.runInContext(wrapped, sandbox, { filename: fullPath });
        }
    }

    return moduleExports;
}

/**
 * Creates a simulated vRO `LockingSystem`.
 */
function createLockingSystem() {
    const activeLocks = new Map();

    return {
        lock: function (lockId, owner) {
            const id = String(lockId);
            const lockOwner = owner !== undefined ? String(owner) : 'default';
            if (activeLocks.has(id)) {
                return false;
            }
            activeLocks.set(id, lockOwner);
            return true;
        },

        lockAndWait: function (lockId, owner) {
            const id = String(lockId);
            const lockOwner = owner !== undefined ? String(owner) : 'default';
            if (activeLocks.has(id)) {
                throw new Error("LockingSystem contention: lock '" + id + "' is already held by '" + activeLocks.get(id) + "'");
            }
            activeLocks.set(id, lockOwner);
            return true;
        },

        unlock: function (lockId, owner) {
            const id = String(lockId);
            if (!activeLocks.has(id)) {
                return false;
            }
            if (owner !== undefined && activeLocks.get(id) !== String(owner)) {
                return false;
            }
            activeLocks.delete(id);
            return true;
        },

        retrieveAll: function () {
            const entries = [];
            activeLocks.forEach(function (owner, id) {
                entries.push(id + ' (' + owner + ')');
            });
            return entries;
        },

        _snapshot: function () {
            const result = {};
            activeLocks.forEach(function (owner, id) {
                result[id] = owner;
            });
            return result;
        }
    };
}

/**
 * Wraps plain configuration element fixtures with vRO ConfigurationElement API methods.
 */
function createConfigElement(name, initialAttributes) {
    const attrs = new Map();
    const source = initialAttributes || {};
    const keys = Object.keys(source);
    for (let i = 0; i < keys.length; i++) {
        const entry = source[keys[i]];
        attrs.set(keys[i], {
            name: keys[i],
            type: (entry && entry.type) || typeof entry,
            value: entry && typeof entry === 'object' && Object.prototype.hasOwnProperty.call(entry, 'value')
                ? entry.value
                : entry
        });
    }

    return {
        name: name,
        get attributes() {
            return Array.from(attrs.values());
        },
        getAttributeWithKey: function (key) {
            return attrs.get(key) || null;
        },
        setAttributeWithKey: function (key, value, type) {
            const existing = attrs.get(key);
            attrs.set(key, {
                name: key,
                type: type || (existing && existing.type) || typeof value,
                value: value
            });
        }
    };
}

/**
 * Creates a simulated vRO `Server` global backed by in-memory fixtures.
 */
function createServerMock(fixtures) {
    const data = fixtures || {};
    const types = data.types || {};
    const credentials = data.credentials || {};
    const configCategories = data.configCategories || {};

    return {
        getAllForType: function (typeName) {
            return (types[typeName] || []).slice();
        },

        findAllForType: function (typeName, query) {
            const items = types[typeName] || [];
            if (!query) {
                return items.slice();
            }
            if (typeof query === 'function') {
                return items.filter(query);
            }
            const q = String(query).toLowerCase();
            return items.filter(function (item) {
                return JSON.stringify(item).toLowerCase().indexOf(q) !== -1;
            });
        },

        getConfigurationElementCategoryWithPath: function (categoryPath) {
            const rawElements = configCategories[categoryPath];
            if (!rawElements) {
                return null;
            }
            const elements = Object.keys(rawElements).map(function (elName) {
                return createConfigElement(elName, rawElements[elName]);
            });
            return {
                path: categoryPath,
                name: path.basename(categoryPath),
                configurationElements: elements,
                getConfigurationElementWithName: function (name) {
                    return elements.find(function (el) { return el.name === name; }) || null;
                }
            };
        },

        getCredential: function (key) {
            return credentials[key] || null;
        }
    };
}

/**
 * Creates an isolated vRO execution context (`vm.Context`) with simulated globals.
 *
 * @param {Object} [options]
 * @param {Object} [options.inputs] - Workflow/script input bindings.
 * @param {Object} [options.outputs] - Initial workflow output bindings.
 * @param {Object} [options.restHost] - Custom RESTHost mock instance.
 * @param {Array|Object} [options.restRoutes] - Shortcut route table to build a mock RESTHost.
 * @param {Object} [options.modules] - Pre-registered module mocks keyed by module name.
 * @param {string} [options.actionsRoot] - Directory containing vRO action modules.
 * @param {Object} [options.fixtures] - Server fixtures (`types`, `credentials`, `configCategories`).
 * @param {Object} [options.attributes] - Initial workflow context attributes.
 * @param {boolean} [options.verbose=false] - Print System logs to console.
 * @returns {Object} Context controller containing `sandbox` and telemetry accessors.
 */
function createVroContext(options) {
    const opts = options || {};
    const logs = [];
    const sleepCalls = [];
    const attributes = Object.assign({}, opts.attributes || {});
    const inputs = opts.inputs || {};
    const outputs = opts.outputs || {};
    const actionsRoot = opts.actionsRoot || path.resolve(__dirname, '../actions');
    const customModules = opts.modules || {};
    const moduleCache = Object.create(null);

    const restHost = opts.restHost !== undefined
        ? opts.restHost
        : (opts.restRoutes ? createMockRestHost({ routes: opts.restRoutes }) : null);

    const lockingSystem = createLockingSystem();
    const serverMock = createServerMock(opts.fixtures);
    const workflowId = opts.workflowId || crypto.randomUUID();

    function recordLog(level, msg) {
        const message = String(msg);
        logs.push({ level: level, message: message, timestamp: new Date().toISOString() });
        if (opts.verbose) {
            const prefix = '[vRO-' + level.toUpperCase() + '] ';
            if (level === 'error') {
                console.error(prefix + message);
            } else if (level === 'warn') {
                console.warn(prefix + message);
            } else {
                console.log(prefix + message);
            }
        }
    }

    const sandbox = {
        Properties: VroProperties,
        LockingSystem: lockingSystem,
        Server: serverMock,
        restHost: restHost,
        System: {
            log: function (msg) { recordLog('info', msg); },
            debug: function (msg) { recordLog('debug', msg); },
            warn: function (msg) { recordLog('warn', msg); },
            error: function (msg) { recordLog('error', msg); },
            sleep: function (ms) { sleepCalls.push(Number(ms) || 0); },
            nextUUID: function () { return crypto.randomUUID(); },
            getContext: function () {
                return {
                    id: workflowId,
                    getParameter: function (name) {
                        return Object.prototype.hasOwnProperty.call(inputs, name) ? inputs[name] : null;
                    },
                    getAttribute: function (name) {
                        return Object.prototype.hasOwnProperty.call(attributes, name) ? attributes[name] : null;
                    },
                    setAttribute: function (name, value) {
                        attributes[name] = value;
                    }
                };
            },
            getModule: function (moduleName) {
                if (Object.prototype.hasOwnProperty.call(customModules, moduleName)) {
                    return customModules[moduleName];
                }
                if (!moduleCache[moduleName]) {
                    moduleCache[moduleName] = loadDiskModule(moduleName, actionsRoot, sandbox);
                }
                return moduleCache[moduleName];
            }
        }
    };

    // Bind workflow inputs and outputs as top-level globals matching vRO Scriptable Task semantics
    const inputKeys = Object.keys(inputs);
    for (let i = 0; i < inputKeys.length; i++) {
        sandbox[inputKeys[i]] = inputs[inputKeys[i]];
    }

    const outputKeys = Object.keys(outputs);
    for (let i = 0; i < outputKeys.length; i++) {
        sandbox[outputKeys[i]] = outputs[outputKeys[i]];
    }

    vm.createContext(sandbox);

    return {
        sandbox: sandbox,
        restHost: restHost,
        logs: logs,
        sleepCalls: sleepCalls,
        attributes: attributes,
        getLocks: function () {
            return lockingSystem._snapshot();
        },
        getOutputs: function (keys) {
            const targetKeys = keys || outputKeys;
            const collected = {};
            for (let i = 0; i < targetKeys.length; i++) {
                collected[targetKeys[i]] = sandbox[targetKeys[i]];
            }
            return collected;
        }
    };
}

module.exports = {
    createVroContext: createVroContext,
    VroProperties: VroProperties
};
