'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApiReference } = require('../src/validator/modernvroapi-client');
const { validateVroScript } = require('../src/validator/es5-validator');

test('modernvroapi client fetches, caches to disk, and checks method signatures', async function () {
    const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), 'vro-apiref-'));
    let fetchCount = 0;

    const fakeFetch = async function (url) {
        fetchCount++;
        if (url.endsWith('/classes.json')) {
            return {
                ok: true,
                json: async function () {
                    return {
                        VcVirtualMachine: [{ plugin: 'o11n-plugin-vc', url: '/plugins/o11n-plugin-vc/VcVirtualMachine.json' }]
                    };
                }
            };
        }
        if (url.endsWith('/VcVirtualMachine.json')) {
            return {
                ok: true,
                json: async function () {
                    return {
                        plugin: 'o11n-plugin-vc',
                        name: 'VcVirtualMachine',
                        methods: [
                            { name: 'powerOnVM_Task', parameters: 'VcHostSystem host', returnType: 'VcTask' },
                            { name: 'powerOffVM_Task', parameters: '', returnType: 'VcTask' }
                        ]
                    };
                }
            };
        }
        return { ok: false, json: async function () { return null; } };
    };

    try {
        const apiRef = createApiReference({ cacheDir: tmpCache, fetchFn: fakeFetch });
        const cls1 = await apiRef.getClass('VcVirtualMachine');
        assert.equal(cls1.name, 'VcVirtualMachine');
        assert.equal(fetchCount, 2);

        // Second client reusing disk cache should not hit network
        const apiRef2 = createApiReference({ cacheDir: tmpCache, fetchFn: fakeFetch });
        const sig = await apiRef2.getMethodSignature('VcVirtualMachine', 'powerOnVM_Task');
        assert.equal(sig.found, true);
        assert.equal(fetchCount, 2);

        const badMethod = await apiRef2.checkMethodCall('VcVirtualMachine', 'powerOnVM', 0);
        assert.equal(badMethod.status, 'unknown_method');
        assert.ok(badMethod.suggestions.indexOf('powerOnVM_Task') !== -1);
    } finally {
        fs.rmSync(tmpCache, { recursive: true, force: true });
    }
});

test('validateVroScript flags invalid vRO SDK calls and arity mismatches offline', async function () {
    const validScript = [
        '/** @param {REST:RESTHost} restHost */',
        'System.log("Starting");',
        'var p = new Properties();',
        'p.put("k", "v");',
        'var req = restHost.createRequest("GET", "/v1/items", "");'
    ].join('\n');

    const okRes = await validateVroScript(validScript, { offline: true });
    assert.equal(okRes.valid, true);
    assert.equal(okRes.issues.length, 0);
    assert.equal(okRes.warnings.length, 0);
    assert.equal(okRes.checkedCalls, 3);

    const badScript = [
        '/** @param {REST:RESTHost} restHost */',
        'System.logg("oops");',
        'restHost.createRequest("GET");'
    ].join('\n');

    const badRes = await validateVroScript(badScript, { offline: true });
    assert.equal(badRes.valid, false);
    assert.equal(badRes.issues.length, 1);
    assert.match(badRes.issues[0].message, /Did you mean: log/);
    assert.equal(badRes.warnings.length, 1);
    assert.match(badRes.warnings[0].message, /called with 1 arg/);
});
