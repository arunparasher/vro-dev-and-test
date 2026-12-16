/**
 * Zero-dependency ES5.1 (vRO Rhino) syntax validator.
 * Checks JavaScript syntax via Node's parser and scans non-comment, non-string
 * code tokens to flag ES6+ features unsupported by classic vRO Rhino engines.
 */

'use strict';

const vm = require('vm');

const ES6_KEYWORDS = new Set([
    'let',
    'const',
    'class',
    'extends',
    'import',
    'export',
    'async',
    'await',
    'yield',
    'super'
]);

const REGEX_PRECEDING_KEYWORDS = new Set([
    'return',
    'throw',
    'case',
    'delete',
    'void',
    'typeof',
    'in',
    'instanceof',
    'new',
    'else',
    'do'
]);

/**
 * Checks whether `/` at the current position starts a regex literal rather than division.
 */
function canStartRegex(prevToken) {
    if (!prevToken) {
        return true;
    }
    if (prevToken.type === 'keyword' || prevToken.type === 'ident') {
        return REGEX_PRECEDING_KEYWORDS.has(prevToken.value);
    }
    if (prevToken.type === 'punct') {
        return prevToken.value !== ')' && prevToken.value !== ']' && prevToken.value !== '++' && prevToken.value !== '--';
    }
    return false;
}

/**
 * Tokenizes JavaScript source into non-whitespace/non-comment tokens with line numbers,
 * skipping string literals, comments, and regex literals cleanly.
 *
 * @param {string} source
 * @returns {{ tokens: Array<{type: string, value: string, line: number}>, issues: Array<{line: number, message: string}> }}
 */
function tokenize(source) {
    const tokens = [];
    const issues = [];
    const len = source.length;
    let i = 0;
    let line = 1;

    while (i < len) {
        const ch = source[i];
        const next = source[i + 1];

        if (ch === '\n') {
            line++;
            i++;
            continue;
        }
        if (/\s/.test(ch)) {
            i++;
            continue;
        }

        // Single-line comment
        if (ch === '/' && next === '/') {
            i += 2;
            while (i < len && source[i] !== '\n') {
                i++;
            }
            continue;
        }

        // Multi-line comment
        if (ch === '/' && next === '*') {
            i += 2;
            while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
                if (source[i] === '\n') {
                    line++;
                }
                i++;
            }
            i += 2;
            continue;
        }

        // String literals ('...' or "...")
        if (ch === '\'' || ch === '"') {
            const quote = ch;
            i++;
            while (i < len) {
                if (source[i] === '\\') {
                    if (source[i + 1] === '\n') {
                        line++;
                    }
                    i += 2;
                    continue;
                }
                if (source[i] === '\n') {
                    line++;
                }
                if (source[i] === quote) {
                    i++;
                    break;
                }
                i++;
            }
            tokens.push({ type: 'string', value: quote, line: line });
            continue;
        }

        // Template literal (ES6+)
        if (ch === '`') {
            issues.push({ line: line, message: 'ES6 template literal (`...`) is not supported in ES5.1/Rhino' });
            i++;
            while (i < len) {
                if (source[i] === '\\') {
                    i += 2;
                    continue;
                }
                if (source[i] === '\n') {
                    line++;
                }
                if (source[i] === '`') {
                    i++;
                    break;
                }
                i++;
            }
            tokens.push({ type: 'template', value: '`', line: line });
            continue;
        }

        // Regex literal
        const prevToken = tokens.length > 0 ? tokens[tokens.length - 1] : null;
        if (ch === '/' && canStartRegex(prevToken)) {
            i++;
            let inCharClass = false;
            while (i < len) {
                if (source[i] === '\\') {
                    i += 2;
                    continue;
                }
                if (source[i] === '[') {
                    inCharClass = true;
                } else if (source[i] === ']') {
                    inCharClass = false;
                } else if (source[i] === '/' && !inCharClass) {
                    i++;
                    while (i < len && /[a-zA-Z]/.test(source[i])) {
                        i++;
                    }
                    break;
                } else if (source[i] === '\n') {
                    line++;
                    break;
                }
                i++;
            }
            tokens.push({ type: 'regex', value: '//', line: line });
            continue;
        }

        // Spread/rest (...)
        if (ch === '.' && next === '.' && source[i + 2] === '.') {
            issues.push({ line: line, message: 'ES6 spread/rest operator (...) is not supported in ES5.1/Rhino' });
            tokens.push({ type: 'punct', value: '...', line: line });
            i += 3;
            continue;
        }

        // Arrow function (=>)
        if (ch === '=' && next === '>') {
            issues.push({ line: line, message: 'ES6 arrow function (=>) is not supported in ES5.1/Rhino' });
            tokens.push({ type: 'punct', value: '=>', line: line });
            i += 2;
            continue;
        }

        // Identifiers and keywords
        if (/[a-zA-Z_$]/.test(ch)) {
            let end = i + 1;
            while (end < len && /[a-zA-Z0-9_$]/.test(source[end])) {
                end++;
            }
            const word = source.slice(i, end);
            tokens.push({
                type: ES6_KEYWORDS.has(word) ? 'es6_keyword' : 'ident',
                value: word,
                line: line
            });
            i = end;
            continue;
        }

        // Numbers
        if (/[0-9]/.test(ch)) {
            let end = i + 1;
            while (end < len && /[0-9a-zA-ZxX._]/.test(source[end])) {
                end++;
            }
            tokens.push({ type: 'number', value: source.slice(i, end), line: line });
            i = end;
            continue;
        }

        // Two-character punctuation
        if ((ch === '+' && next === '+') || (ch === '-' && next === '-')) {
            tokens.push({ type: 'punct', value: ch + next, line: line });
            i += 2;
            continue;
        }

        tokens.push({ type: 'punct', value: ch, line: line });
        i++;
    }

    return { tokens: tokens, issues: issues };
}

/**
 * Validates whether JavaScript source parses cleanly and complies with ES5.1 (Rhino).
 *
 * @param {string} source
 * @param {Object} [options]
 * @param {boolean} [options.allowTopLevelReturn=false] - True for vRO Action script bodies.
 * @param {string} [options.filename='script.js']
 * @returns {{ valid: boolean, issues: Array<{line: number, message: string}> }}
 */
function validateEs5(source, options) {
    const opts = options || {};
    const filename = opts.filename || 'script.js';
    const issues = [];

    // 1. Verify syntactic validity with V8
    try {
        new vm.Script(source, { filename: filename });
    } catch (err) {
        if (opts.allowTopLevelReturn && /Illegal return statement/.test(err.message)) {
            try {
                new vm.Script('(function() {\n' + source + '\n})', { filename: filename });
            } catch (wrappedErr) {
                issues.push({ line: 1, message: 'SyntaxError: ' + wrappedErr.message });
                return { valid: false, issues: issues };
            }
        } else {
            issues.push({ line: 1, message: 'SyntaxError: ' + err.message });
            return { valid: false, issues: issues };
        }
    }

    // 2. Scan tokens for ES6+ constructs
    const scan = tokenize(source);
    issues.push.apply(issues, scan.issues);

    const tokens = scan.tokens;
    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        const prev = i > 0 ? tokens[i - 1] : null;
        const next = i + 1 < tokens.length ? tokens[i + 1] : null;

        if (tok.type === 'es6_keyword') {
            // Allow property access (`obj.const`) and object literal keys (`{ class: "x" }`)
            const isPropAccess = prev && prev.type === 'punct' && prev.value === '.';
            const isObjectKey = next && next.type === 'punct' && next.value === ':';
            if (!isPropAccess && !isObjectKey) {
                issues.push({
                    line: tok.line,
                    message: "ES6+ keyword '" + tok.value + "' is not supported in ES5.1/Rhino"
                });
            }
        }

        // Detect `for (... of ...)`
        if (tok.type === 'ident' && tok.value === 'for' && next && next.type === 'punct' && next.value === '(') {
            let depth = 0;
            let j = i + 1;
            while (j < tokens.length) {
                if (tokens[j].type === 'punct' && tokens[j].value === '(') {
                    depth++;
                } else if (tokens[j].type === 'punct' && tokens[j].value === ')') {
                    depth--;
                    if (depth === 0) {
                        break;
                    }
                } else if (depth === 1 && tokens[j].type === 'ident' && tokens[j].value === 'of') {
                    issues.push({
                        line: tokens[j].line,
                        message: "ES6 'for...of' loop is not supported in ES5.1/Rhino"
                    });
                    break;
                }
                j++;
            }
        }
    }

    return {
        valid: issues.length === 0,
        issues: issues
    };
}

module.exports = {
    validateEs5: validateEs5
};
