/**
 * AST-based ES5.1 (vRO Rhino) + modernvroapi.in SDK validator.
 * Uses `acorn` with `ecmaVersion: 5` for exact syntax verification and
 * `acorn-walk` + `modernvroapi-client` to inspect vRO class/method usage.
 */

'use strict';

const acorn = require('acorn');
const walk = require('acorn-walk');
const { createApiReference, typeToClassCandidates } = require('./modernvroapi-client');

/**
 * Validates JavaScript source for strict ES5.1 (Rhino) syntax compatibility.
 *
 * @param {string} source
 * @param {Object} [options]
 * @param {boolean} [options.allowTopLevelReturn=false] - True for vRO Action bodies.
 * @returns {{ valid: boolean, issues: Array<{line: number, column: number, message: string}>, ast: Object|null }}
 */
function validateEs5(source, options) {
    const opts = options || {};
    const allowReturn = Boolean(opts.allowTopLevelReturn);

    try {
        const ast = acorn.parse(source, {
            ecmaVersion: 5,
            sourceType: 'script',
            locations: true,
            allowReturnOutsideFunction: allowReturn
        });
        return { valid: true, issues: [], ast: ast };
    } catch (err) {
        const line = err && err.loc ? err.loc.line : 1;
        const column = err && err.loc ? err.loc.column : 0;
        const cleanMsg = err && err.message ? err.message : String(err);
        return {
            valid: false,
            ast: null,
            issues: [
                {
                    line: line,
                    column: column,
                    message: 'ES5.1 SyntaxError: ' + cleanMsg
                }
            ]
        };
    }
}

/**
 * Infers variable -> vRO class bindings from JSDoc `@param {Type} name` tags
 * and simple `new ClassName(...)` variable initializations.
 */
function collectTypeBindings(source, ast) {
    const bindings = new Map([
        ['System', 'System'],
        ['Server', 'Server'],
        ['LockingSystem', 'LockingSystem'],
        ['Properties', 'Properties']
    ]);

    const paramRegex = /@param\s+\{([^}]+)\}\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/g;
    let match;
    while ((match = paramRegex.exec(source)) !== null) {
        const candidates = typeToClassCandidates(match[1]);
        if (candidates.length > 0) {
            bindings.set(match[2], candidates[0]);
        }
    }

    if (ast) {
        walk.simple(ast, {
            VariableDeclarator: function (node) {
                if (
                    node.id &&
                    node.id.type === 'Identifier' &&
                    node.init &&
                    node.init.type === 'NewExpression' &&
                    node.init.callee &&
                    node.init.callee.type === 'Identifier'
                ) {
                    bindings.set(node.id.name, node.init.callee.name);
                }
            }
        });
    }

    return bindings;
}

/**
 * Validates both ES5.1 AST syntax and vRO SDK calls against modernvroapi.in (with cache/fallback).
 *
 * @param {string} source
 * @param {Object} [options]
 * @param {boolean} [options.allowTopLevelReturn=false]
 * @param {Object} [options.apiRef] - Optional preconfigured `createApiReference` instance.
 * @param {boolean} [options.offline=false]
 * @returns {Promise<{ valid: boolean, issues: Array, warnings: Array, checkedCalls: number }>}
 */
async function validateVroScript(source, options) {
    const opts = options || {};
    const syntax = validateEs5(source, opts);
    if (!syntax.valid) {
        return {
            valid: false,
            issues: syntax.issues,
            warnings: [],
            checkedCalls: 0
        };
    }

    const apiRef = opts.apiRef || createApiReference({ offline: opts.offline });
    const bindings = collectTypeBindings(source, syntax.ast);
    const callSites = [];

    walk.simple(syntax.ast, {
        CallExpression: function (node) {
            if (
                node.callee &&
                node.callee.type === 'MemberExpression' &&
                !node.callee.computed &&
                node.callee.object &&
                node.callee.object.type === 'Identifier' &&
                node.callee.property &&
                node.callee.property.type === 'Identifier'
            ) {
                const targetName = node.callee.object.name;
                const mappedClass = bindings.get(targetName);
                if (mappedClass) {
                    callSites.push({
                        className: mappedClass,
                        objectName: targetName,
                        methodName: node.callee.property.name,
                        argCount: node.arguments ? node.arguments.length : 0,
                        line: node.loc ? node.loc.start.line : 1,
                        column: node.loc ? node.loc.start.column : 0
                    });
                }
            }
        }
    });

    const sdkIssues = [];
    const warnings = [];

    for (let i = 0; i < callSites.length; i++) {
        const site = callSites[i];
        const check = await apiRef.checkMethodCall(site.className, site.methodName, site.argCount);

        if (check.status === 'unknown_method') {
            const hint = check.suggestions.length > 0
                ? ' Did you mean: ' + check.suggestions.join(', ') + '?'
                : '';
            sdkIssues.push({
                line: site.line,
                column: site.column,
                message: "Unknown method '" + site.className + '.' + site.methodName + "'." + hint
            });
        } else if (check.status === 'arity_mismatch') {
            warnings.push({
                line: site.line,
                column: site.column,
                message: "Method '" + site.className + '.' + site.methodName + "' called with " +
                    site.argCount + ' arg(s), expected ' + check.expectedCounts.join(' or ') + '.'
            });
        }
    }

    return {
        valid: sdkIssues.length === 0,
        issues: sdkIssues,
        warnings: warnings,
        checkedCalls: callSites.length
    };
}

module.exports = {
    validateEs5: validateEs5,
    validateVroScript: validateVroScript
};
