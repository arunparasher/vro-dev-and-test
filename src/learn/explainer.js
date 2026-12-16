/**
 * Offline AST & YAML code explainer for vRO, ABX, Event Broker, and Blueprint files.
 * Produces plain-English breakdowns, detected API calls, and learning tips.
 */

'use strict';

const acorn = require('acorn');
const walk = require('acorn-walk');
const yaml = require('js-yaml');
const { validateEs5 } = require('../validator/es5-validator');
const { createApiReference, typeToClassCandidates } = require('../validator/modernvroapi-client');
const { validateBlueprintYaml } = require('../vcfa/blueprint-validator');

function extractJsDocTags(source) {
    const params = [];
    const rx = /@param\s+\{([^}]+)\}\s+([a-zA-Z_$][a-zA-Z0-9_$]*)(?:\s*-\s*(.*))?/g;
    let m;
    while ((m = rx.exec(source)) !== null) {
        params.push({ type: m[1], name: m[2], description: (m[3] || '').trim() });
    }
    return params;
}

function formatCallTarget(callee) {
    if (!callee) return '';
    if (callee.type === 'Identifier') return callee.name;
    if (callee.type === 'MemberExpression' && !callee.computed && callee.property) {
        const obj = formatCallTarget(callee.object);
        return obj ? obj + '.' + callee.property.name : callee.property.name;
    }
    return '';
}

async function explainVroScript(source, kind, apiRef) {
    const allowReturn = kind === 'vro-action';
    const syntax = validateEs5(source, { allowTopLevelReturn: allowReturn });
    const params = extractJsDocTags(source);
    const bindings = new Map([
        ['System', 'System'],
        ['Server', 'Server'],
        ['LockingSystem', 'LockingSystem'],
        ['Properties', 'Properties']
    ]);

    params.forEach(function (p) {
        const candidates = typeToClassCandidates(p.type);
        if (candidates.length > 0) bindings.set(p.name, candidates[0]);
    });

    const patterns = [];
    const tips = [];
    const apiCalls = [];
    const seenCalls = new Set();

    if (!syntax.valid) {
        tips.push('Fix ES5.1 syntax errors first — classic vRO Rhino rejects let/const/=>/template literals.');
        return {
            kind: kind,
            summary: 'This vRO script currently has an ES5.1 syntax error that prevents full AST analysis.',
            syntaxValid: false,
            syntaxIssues: syntax.issues,
            parameters: params,
            apiCalls: [],
            patterns: [],
            tips: tips
        };
    }

    let hasTryFinally = false;
    let hasIife = false;
    let hasModuleCall = false;
    let hasRestExecute = false;

    walk.simple(syntax.ast, {
        TryStatement: function (node) {
            if (node.finalizer) hasTryFinally = true;
        },
        CallExpression: function (node) {
            if (node.callee && node.callee.type === 'FunctionExpression') {
                hasIife = true;
            }
            const fullCall = formatCallTarget(node.callee);
            if (!fullCall) return;

            if (fullCall === 'System.getModule') hasModuleCall = true;
            if (/\.execute$/.test(fullCall)) hasRestExecute = true;

            if (node.callee.type === 'MemberExpression' && !node.callee.computed && node.callee.object.type === 'Identifier') {
                const objName = node.callee.object.name;
                const clsName = bindings.get(objName);
                const methodName = node.callee.property.name;
                if (clsName && !seenCalls.has(clsName + '.' + methodName)) {
                    seenCalls.add(clsName + '.' + methodName);
                    apiCalls.push({
                        line: node.loc ? node.loc.start.line : 1,
                        call: objName + '.' + methodName + '()',
                        className: clsName,
                        methodName: methodName
                    });
                }
            }
        }
    });

    for (let i = 0; i < apiCalls.length; i++) {
        const item = apiCalls[i];
        const sig = await apiRef.getMethodSignature(item.className, item.methodName);
        if (sig.found && sig.overloads.length > 0) {
            item.signature = item.className + '.' + item.methodName + '(' + (sig.overloads[0].parameters || '') + ') : ' + (sig.overloads[0].returnType || 'void');
            item.description = sig.overloads[0].description || '';
        }
    }

    if (hasIife) patterns.push('Uses an IIFE ((function(){ ... })()) to keep helper variables isolated from workflow globals.');
    if (hasTryFinally) patterns.push('Uses try/finally for guaranteed resource or session cleanup.');
    if (hasModuleCall) patterns.push('Loads shared vRO Actions dynamically via System.getModule(...).');
    if (hasRestExecute && !hasTryFinally) {
        tips.push('You are calling REST .execute() without a try/finally block—if authentication creates a session, close it in finally.');
    }
    if (kind === 'vro-action' && !/\breturn\b/.test(source)) {
        tips.push('vRO Actions usually end with a top-level return statement to pass a value back to callers.');
    }
    if (tips.length === 0) {
        tips.push('Looks clean and ES5.1-compatible! Try running it with mock inputs in the Run & Test tab.');
    }

    return {
        kind: kind,
        summary: kind === 'vro-action'
            ? 'ES5.1 vRO Action script with ' + params.length + ' documented parameter(s) and ' + apiCalls.length + ' SDK call(s).'
            : 'ES5.1 vRO Scriptable Task with ' + params.length + ' documented binding(s) and ' + apiCalls.length + ' SDK call(s).',
        syntaxValid: true,
        parameters: params,
        apiCalls: apiCalls,
        patterns: patterns,
        tips: tips
    };
}

function explainAbx(source, kind) {
    const patterns = [];
    const tips = [];
    const secrets = [];
    const secretRx = /getSecret\(\s*['"]([^'"]+)['"]\s*\)/g;
    let sm;
    while ((sm = secretRx.exec(source)) !== null) secrets.push(sm[1]);

    if (kind === 'abx-python') {
        if (/def\s+handler\s*\(/.test(source)) patterns.push('Defines standard Python ABX entrypoint def handler(context, inputs).');
        else tips.push('Python ABX actions must define def handler(context, inputs).');
    } else {
        try {
            acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'script' });
            patterns.push('Valid Node.js ABX syntax (supports async/await and modern ES syntax).');
        } catch (err) {
            tips.push('Syntax error: ' + err.message);
        }
        if (/exports\.handler|module\.exports/.test(source)) patterns.push('Exports standard Node.js ABX handler(context, inputs).');
        else tips.push('Export exports.handler = async function(context, inputs) { ... } so VCFA can invoke it.');
    }

    if (secrets.length > 0) patterns.push('Reads ABX secret(s): ' + secrets.join(', ') + '.');
    if (/context\.request\s*\(/.test(source)) patterns.push('Performs outbound HTTP requests via context.request(...).');
    if (tips.length === 0) tips.push('Test this ABX action locally with sample inputs and secrets in the Run & Test tab.');

    return {
        kind: kind,
        summary: (kind === 'abx-python' ? 'Python' : 'Node.js') + ' VCFA ABX extensibility action.',
        syntaxValid: true,
        parameters: [{ name: 'context', type: 'ABXContext' }, { name: 'inputs', type: 'Object/dict' }],
        apiCalls: [],
        patterns: patterns,
        tips: tips
    };
}

function explainBlueprint(source) {
    const check = validateBlueprintYaml(source);
    if (!check.valid) {
        return {
            kind: 'blueprint',
            summary: 'Cloud Template YAML has validation issues.',
            syntaxValid: false,
            syntaxIssues: check.issues,
            parameters: [],
            apiCalls: [],
            patterns: [],
            tips: check.issues.map(function (i) { return i.path + ': ' + i.message; })
        };
    }
    const doc = yaml.load(source);
    const inputs = Object.keys(doc.inputs || {}).map(function (name) {
        return { name: name, type: doc.inputs[name].type || 'any', description: doc.inputs[name].title || '' };
    });
    const resPatterns = Object.keys(doc.resources || {}).map(function (name) {
        return 'Resource "' + name + '" (' + doc.resources[name].type + ')';
    });
    return {
        kind: 'blueprint',
        summary: 'VCF Automation Cloud Template v' + doc.formatVersion + ' with ' + inputs.length + ' input(s) and ' + resPatterns.length + ' resource(s).',
        syntaxValid: true,
        parameters: inputs,
        apiCalls: [],
        patterns: resPatterns,
        tips: ['Click Run to validate input constraints and preview resolved ${input.*} bindings.']
    };
}

function explainSubscription(source) {
    let parsed;
    try {
        parsed = JSON.parse(source);
    } catch (e) {
        return {
            kind: 'subscription',
            summary: 'Invalid JSON subscription definition.',
            syntaxValid: false,
            tips: ['Fix JSON syntax: ' + e.message]
        };
    }
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const patterns = list.map(function (sub) {
        return (sub.name || sub.id) + ' → topic "' + sub.eventTopicId + '" → ' + sub.runnableType + ' (' + sub.runnableId + ')' + (sub.blocking ? ' [blocking]' : '');
    });
    return {
        kind: 'subscription',
        summary: 'VCFA Event Broker configuration with ' + list.length + ' subscription(s).',
        syntaxValid: true,
        parameters: [],
        apiCalls: [],
        patterns: patterns,
        tips: ['Select an Event Topic Preset in Run & Test and click Run to simulate dispatch order and criteria matching.']
    };
}

/**
 * Explains a vRO, ABX, Blueprint, or Subscription file in plain English.
 */
async function explainCode(source, kind, options) {
    const opts = options || {};
    const apiRef = opts.apiRef || createApiReference({ offline: Boolean(opts.offline) });

    if (kind === 'blueprint') return explainBlueprint(source);
    if (kind === 'subscription') return explainSubscription(source);
    if (kind === 'abx-node' || kind === 'abx-python') return explainAbx(source, kind);
    return explainVroScript(source, kind || 'vro-workflow', apiRef);
}

module.exports = {
    explainCode: explainCode
};
