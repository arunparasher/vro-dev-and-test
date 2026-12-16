/**
 * VCF Automation Cloud Template (Blueprint) YAML validator and input dry-run resolver.
 */

'use strict';

const yaml = require('js-yaml');

const ALLOWED_INPUT_TYPES = new Set(['string', 'integer', 'number', 'boolean', 'object', 'array']);

/**
 * Recursively walks an arbitrary YAML value and invokes `visitor(str, path)` for strings.
 */
function walkStrings(value, currentPath, visitor) {
    if (typeof value === 'string') {
        visitor(value, currentPath);
        return;
    }
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
            walkStrings(value[i], currentPath + '[' + i + ']', visitor);
        }
        return;
    }
    if (value && typeof value === 'object') {
        const keys = Object.keys(value);
        for (let i = 0; i < keys.length; i++) {
            walkStrings(value[keys[i]], currentPath ? currentPath + '.' + keys[i] : keys[i], visitor);
        }
    }
}

/**
 * Validates input definitions and default constraints.
 */
function validateInputDefinitions(inputs, issues) {
    if (inputs === undefined) {
        return;
    }
    if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) {
        issues.push({ path: 'inputs', message: "'inputs' must be an object mapping input names to schemas." });
        return;
    }

    Object.keys(inputs).forEach(function (name) {
        const def = inputs[name];
        const prefix = 'inputs.' + name;
        if (!def || typeof def !== 'object') {
            issues.push({ path: prefix, message: 'Input definition must be an object.' });
            return;
        }
        if (def.type && !ALLOWED_INPUT_TYPES.has(def.type)) {
            issues.push({ path: prefix + '.type', message: "Unsupported input type '" + def.type + "'." });
        }
        if (def.default !== undefined && Array.isArray(def.enum) && def.enum.indexOf(def.default) === -1) {
            issues.push({ path: prefix + '.default', message: 'Default value is not present in enum list.' });
        }
    });
}

/**
 * Validates `${...}` expression references inside resources and outputs.
 */
function validateExpressions(doc, inputNames, resourceNames, issues) {
    const exprRegex = /\$\{([^}]*)\}/g;

    function checkString(str, locPath) {
        // Detect unclosed `${` expression
        const openCount = (str.match(/\$\{/g) || []).length;
        const closeCount = (str.match(/\}/g) || []).length;
        if (openCount > closeCount) {
            issues.push({ path: locPath, message: "Unclosed template expression in '" + str + "'." });
            return;
        }

        let match;
        exprRegex.lastIndex = 0;
        while ((match = exprRegex.exec(str)) !== null) {
            const expr = match[1].trim();
            const inputMatch = expr.match(/\binput\.([a-zA-Z0-9_-]+)/g);
            if (inputMatch) {
                for (let i = 0; i < inputMatch.length; i++) {
                    const name = inputMatch[i].slice(6);
                    if (!inputNames.has(name)) {
                        issues.push({
                            path: locPath,
                            message: "Expression references undefined input '" + name + "'."
                        });
                    }
                }
            }

            const resMatch = expr.match(/\bresource\.([a-zA-Z0-9_-]+)/g);
            if (resMatch) {
                for (let i = 0; i < resMatch.length; i++) {
                    const resName = resMatch[i].slice(9);
                    if (!resourceNames.has(resName)) {
                        issues.push({
                            path: locPath,
                            message: "Expression references undefined resource '" + resName + "'."
                        });
                    }
                }
            }
        }
    }

    if (doc.resources) {
        walkStrings(doc.resources, 'resources', checkString);
    }
    if (doc.outputs) {
        walkStrings(doc.outputs, 'outputs', checkString);
    }
}

/**
 * Validates a VCF Automation Cloud Template (Blueprint) YAML string.
 *
 * @param {string} yamlSource
 * @returns {{ valid: boolean, issues: Array<{path: string, message: string}>, parsed: Object|null, summary: Object|null }}
 */
function validateBlueprintYaml(yamlSource) {
    const issues = [];
    let doc;

    try {
        doc = yaml.load(yamlSource);
    } catch (err) {
        return {
            valid: false,
            parsed: null,
            summary: null,
            issues: [
                {
                    path: err && err.mark ? 'line:' + (err.mark.line + 1) : 'yaml',
                    message: 'YAML parse error: ' + (err && err.message ? err.message : String(err))
                }
            ]
        };
    }

    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
        return {
            valid: false,
            parsed: null,
            summary: null,
            issues: [{ path: 'root', message: 'Blueprint YAML must evaluate to a top-level mapping.' }]
        };
    }

    if (doc.formatVersion === undefined) {
        issues.push({ path: 'formatVersion', message: "Missing required 'formatVersion' (typically 1)." });
    }

    validateInputDefinitions(doc.inputs, issues);

    if (!doc.resources || typeof doc.resources !== 'object' || Object.keys(doc.resources).length === 0) {
        issues.push({ path: 'resources', message: "Blueprint must define at least one entry under 'resources'." });
    } else {
        Object.keys(doc.resources).forEach(function (resName) {
            const res = doc.resources[resName];
            if (!res || typeof res !== 'object') {
                issues.push({ path: 'resources.' + resName, message: 'Resource definition must be an object.' });
                return;
            }
            if (!res.type || typeof res.type !== 'string') {
                issues.push({ path: 'resources.' + resName + '.type', message: "Resource is missing a string 'type'." });
            }
        });
    }

    const inputNames = new Set(doc.inputs && typeof doc.inputs === 'object' ? Object.keys(doc.inputs) : []);
    const resourceNames = new Set(doc.resources && typeof doc.resources === 'object' ? Object.keys(doc.resources) : []);

    validateExpressions(doc, inputNames, resourceNames, issues);

    return {
        valid: issues.length === 0,
        issues: issues,
        parsed: doc,
        summary: {
            formatVersion: doc.formatVersion,
            inputs: Array.from(inputNames),
            resources: Array.from(resourceNames).map(function (name) {
                return { name: name, type: doc.resources[name] && doc.resources[name].type };
            }),
            outputs: doc.outputs && typeof doc.outputs === 'object' ? Object.keys(doc.outputs) : []
        }
    };
}

/**
 * Validates concrete user inputs against blueprint input constraints and resolves `${input.*}` bindings.
 *
 * @param {string} yamlSource
 * @param {Object} [providedInputs={}]
 * @returns {{ valid: boolean, issues: Array, resolvedInputs: Object, resolvedResources: Object }}
 */
function resolveBlueprint(yamlSource, providedInputs) {
    const validation = validateBlueprintYaml(yamlSource);
    if (!validation.valid) {
        return {
            valid: false,
            issues: validation.issues,
            resolvedInputs: {},
            resolvedResources: {}
        };
    }

    const doc = validation.parsed;
    const inputSchema = doc.inputs || {};
    const supplied = providedInputs || {};
    const resolvedInputs = {};
    const issues = [];

    Object.keys(inputSchema).forEach(function (name) {
        const def = inputSchema[name] || {};
        const val = Object.prototype.hasOwnProperty.call(supplied, name) ? supplied[name] : def.default;

        if (val === undefined) {
            issues.push({ path: 'inputs.' + name, message: "Missing required input '" + name + "'." });
            return;
        }
        if (def.type === 'integer' && (!Number.isInteger(val))) {
            issues.push({ path: 'inputs.' + name, message: "Input '" + name + "' must be an integer." });
        } else if (def.type === 'number' && typeof val !== 'number') {
            issues.push({ path: 'inputs.' + name, message: "Input '" + name + "' must be a number." });
        } else if (def.type === 'boolean' && typeof val !== 'boolean') {
            issues.push({ path: 'inputs.' + name, message: "Input '" + name + "' must be a boolean." });
        } else if (def.type === 'string' && typeof val !== 'string') {
            issues.push({ path: 'inputs.' + name, message: "Input '" + name + "' must be a string." });
        }

        if (Array.isArray(def.enum) && def.enum.indexOf(val) === -1) {
            issues.push({
                path: 'inputs.' + name,
                message: "Input '" + name + "' must be one of: " + def.enum.join(', ')
            });
        }
        if (typeof val === 'number') {
            if (def.minimum !== undefined && val < def.minimum) {
                issues.push({ path: 'inputs.' + name, message: "Input '" + name + "' must be >= " + def.minimum });
            }
            if (def.maximum !== undefined && val > def.maximum) {
                issues.push({ path: 'inputs.' + name, message: "Input '" + name + "' must be <= " + def.maximum });
            }
        }
        if (typeof val === 'string' && def.pattern) {
            if (!(new RegExp(def.pattern).test(val))) {
                issues.push({ path: 'inputs.' + name, message: "Input '" + name + "' does not match pattern " + def.pattern });
            }
        }

        resolvedInputs[name] = val;
    });

    function substitute(node) {
        if (typeof node === 'string') {
            const exact = node.match(/^\$\{input\.([a-zA-Z0-9_-]+)\}$/);
            if (exact && Object.prototype.hasOwnProperty.call(resolvedInputs, exact[1])) {
                return resolvedInputs[exact[1]];
            }
            return node.replace(/\$\{input\.([a-zA-Z0-9_-]+)\}/g, function (_, k) {
                return Object.prototype.hasOwnProperty.call(resolvedInputs, k) ? String(resolvedInputs[k]) : '${input.' + k + '}';
            });
        }
        if (Array.isArray(node)) {
            return node.map(substitute);
        }
        if (node && typeof node === 'object') {
            const out = {};
            Object.keys(node).forEach(function (k) { out[k] = substitute(node[k]); });
            return out;
        }
        return node;
    }

    return {
        valid: issues.length === 0,
        issues: issues,
        resolvedInputs: resolvedInputs,
        resolvedResources: substitute(doc.resources || {})
    };
}

module.exports = {
    validateBlueprintYaml: validateBlueprintYaml,
    resolveBlueprint: resolveBlueprint
};
