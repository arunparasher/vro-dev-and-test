'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateEs5 } = require('../src/validator/es5-validator');

test('accepts valid ES5.1 code and ignores ES6 keywords inside comments, strings, and properties', function () {
    const code = [
        '// const let class => `template`',
        '/* async await export import */',
        'var msg = "const x = 1; let y = () => `hi`;";',
        'var obj = { class: "VirtualMachine", const: true };',
        'var flag = obj.const;',
        'var regex = /const|let/;',
        'var ratio = 10 / 2;',
        'function add(a, b) { return a + b; }'
    ].join('\n');

    const result = validateEs5(code);
    assert.equal(result.valid, true);
    assert.deepEqual(result.issues, []);
});

test('supports allowTopLevelReturn for vRO Action script bodies', function () {
    const actionBody = 'var x = 42;\nreturn x;';

    const asScript = validateEs5(actionBody, { allowTopLevelReturn: false });
    assert.equal(asScript.valid, false);

    const asAction = validateEs5(actionBody, { allowTopLevelReturn: true });
    assert.equal(asAction.valid, true);
});

test('flags ES6+ declarations, arrows, template literals, spread, and for...of', function () {
    const samples = [
        'const a = 1;',
        'let b = 2;',
        'var fn = function() { return [1, 2].map(x => x * 2); };',
        'var s = `hello ${name}`;',
        'class VmHelper {}',
        'var copy = [].concat(...items);',
        'for (var item of list) { System.log(item); }',
        'async function run() { await work(); }'
    ];

    for (let i = 0; i < samples.length; i++) {
        const res = validateEs5(samples[i]);
        assert.equal(res.valid, false, 'Expected failure for: ' + samples[i]);
        assert.ok(res.issues.length >= 1);
    }
});
