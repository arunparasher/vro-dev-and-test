/**
 * Execution runner for vRO Scriptable Tasks and Actions inside an isolated sandbox.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createVroContext } = require('./vro-context');

/**
 * Normalizes plain objects and arrays created inside a VM realm to host-realm
 * equivalents so `node:assert/strict` (`deepStrictEqual`) works seamlessly.
 */
function toHostValue(value, seen) {
    if (value === null || typeof value !== 'object') {
        return value;
    }
    const map = seen || new WeakMap();
    if (map.has(value)) {
        return map.get(value);
    }

    const tag = Object.prototype.toString.call(value);
    if (tag === '[object Date]') {
        return value instanceof Date ? value : new Date(value.getTime());
    }
    if (tag === '[object RegExp]') {
        return value instanceof RegExp ? value : new RegExp(value.source, value.flags);
    }
    if (Array.isArray(value)) {
        const arr = [];
        map.set(value, arr);
        for (let i = 0; i < value.length; i++) {
            arr.push(toHostValue(value[i], map));
        }
        return arr;
    }

    const proto = Object.getPrototypeOf(value);
    const isForeignPlainObject =
        tag === '[object Object]' &&
        proto !== Object.prototype &&
        proto !== null &&
        Object.getPrototypeOf(proto) === null &&
        proto.constructor &&
        proto.constructor.name === 'Object';

    if (!isForeignPlainObject) {
        return value;
    }

    const out = {};
    map.set(value, out);
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i++) {
        out[keys[i]] = toHostValue(value[keys[i]], map);
    }
    return out;
}

/**
 * Executes a vRO Scriptable Task from raw JavaScript source code.
 *
 * @param {string} source
 * @param {Object} [options] - Options passed to `createVroContext`, plus `filename` and `outputKeys`.
 * @returns {Object} Execution result (`outputs`, `logs`, `restCalls`, `sleeps`, `locks`, `attributes`, `sandbox`).
 */
function runScriptCode(source, options) {
    const opts = options || {};
    const ctx = createVroContext(opts);
    const filename = opts.filename || 'vro-script.js';

    vm.runInContext(source, ctx.sandbox, { filename: filename });

    const outputKeys = opts.outputKeys || (opts.outputs ? Object.keys(opts.outputs) : []);
    return {
        outputs: toHostValue(ctx.getOutputs(outputKeys)),
        logs: ctx.logs,
        restCalls: ctx.restHost && typeof ctx.restHost.getCalls === 'function' ? ctx.restHost.getCalls() : [],
        sleeps: ctx.sleepCalls,
        locks: ctx.getLocks(),
        attributes: toHostValue(ctx.attributes),
        sandbox: ctx.sandbox
    };
}

/**
 * Executes a vRO Scriptable Task file from disk inside the simulated vRO context.
 *
 * @param {string} filePath
 * @param {Object} [options]
 * @returns {Object}
 */
function runScriptFile(filePath, options) {
    const resolved = path.resolve(filePath);
    const source = fs.readFileSync(resolved, 'utf8');
    return runScriptCode(source, Object.assign({}, options, { filename: resolved }));
}

/**
 * Executes a named Action inside a vRO module (`System.getModule(moduleName)[actionName](...args)`).
 *
 * @param {string} moduleName
 * @param {string} actionName
 * @param {Array} [args=[]]
 * @param {Object} [options]
 * @returns {Object}
 */
function runAction(moduleName, actionName, args, options) {
    const opts = options || {};
    const ctx = createVroContext(opts);
    const mod = ctx.sandbox.System.getModule(moduleName);

    if (!mod || typeof mod[actionName] !== 'function') {
        throw new Error("Action '" + actionName + "' not found in module '" + moduleName + "'");
    }

    const result = mod[actionName].apply(null, args || []);

    return {
        result: toHostValue(result),
        logs: ctx.logs,
        restCalls: ctx.restHost && typeof ctx.restHost.getCalls === 'function' ? ctx.restHost.getCalls() : [],
        sleeps: ctx.sleepCalls,
        locks: ctx.getLocks(),
        attributes: toHostValue(ctx.attributes)
    };
}

module.exports = {
    runScriptCode: runScriptCode,
    runScriptFile: runScriptFile,
    runAction: runAction
};
