'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runScriptCode, runAction } = require('../src/runtime/runner');
const { createMockRestHost } = require('../src/mocks/mock-rest-host');

test('System logging, sleep, UUID, and workflow context work inside sandbox', function () {
    const res = runScriptCode(
        [
            'System.log("hello");',
            'System.warn("careful");',
            'System.error("boom");',
            'System.sleep(250);',
            'var ctx = System.getContext();',
            'ctx.setAttribute("step", "done");',
            'generatedId = System.nextUUID();',
            'paramCopy = ctx.getParameter("env");'
        ].join('\n'),
        {
            inputs: { env: 'staging' },
            outputs: { generatedId: '', paramCopy: '' }
        }
    );

    assert.equal(res.logs.length, 3);
    assert.deepEqual(res.logs.map(function (l) { return l.level; }), ['info', 'warn', 'error']);
    assert.deepEqual(res.sleeps, [250]);
    assert.equal(res.attributes.step, 'done');
    assert.equal(res.outputs.paramCopy, 'staging');
    assert.match(res.outputs.generatedId, /^[0-9a-f-]{36}$/i);
});

test('Properties and LockingSystem simulate vRO state accurately', function () {
    const res = runScriptCode(
        [
            'var props = new Properties();',
            'props.put("host", "vc01.lab.local");',
            'props.put("port", 443);',
            'hostVal = props.get("host");',
            'missingVal = props.get("nope");',
            'keyCount = props.keys.length;',
            'props.remove("port");',
            'remainingKeys = props.keys.length;',
            'lock1 = LockingSystem.lock("vm-1", "wf-a");',
            'lockDup = LockingSystem.lock("vm-1", "wf-b");',
            'unlockWrong = LockingSystem.unlock("vm-1", "wf-b");',
            'activeBefore = LockingSystem.retrieveAll().length;',
            'unlockRight = LockingSystem.unlock("vm-1", "wf-a");',
            'activeAfter = LockingSystem.retrieveAll().length;'
        ].join('\n'),
        {
            outputs: {
                hostVal: '',
                missingVal: 'unset',
                keyCount: 0,
                remainingKeys: 0,
                lock1: false,
                lockDup: true,
                unlockWrong: true,
                activeBefore: 0,
                unlockRight: false,
                activeAfter: -1
            }
        }
    );

    assert.equal(res.outputs.hostVal, 'vc01.lab.local');
    assert.equal(res.outputs.missingVal, null);
    assert.equal(res.outputs.keyCount, 2);
    assert.equal(res.outputs.remainingKeys, 1);
    assert.equal(res.outputs.lock1, true);
    assert.equal(res.outputs.lockDup, false);
    assert.equal(res.outputs.unlockWrong, false);
    assert.equal(res.outputs.activeBefore, 1);
    assert.equal(res.outputs.unlockRight, true);
    assert.equal(res.outputs.activeAfter, 0);
});

test('Server fixtures resolve types, configuration elements, and credentials', function () {
    const res = runScriptCode(
        [
            'var vms = Server.findAllForType("VC:VirtualMachine", "prod");',
            'vmCount = vms.length;',
            'var cat = Server.getConfigurationElementCategoryWithPath("Common/Integrations");',
            'var el = cat.getConfigurationElementWithName("API");',
            'endpointVal = el.getAttributeWithKey("baseUrl").value;',
            'credUser = Server.getCredential("api-cred").username;'
        ].join('\n'),
        {
            fixtures: {
                types: {
                    'VC:VirtualMachine': [
                        { id: 'vm-1', name: 'web-prod-01' },
                        { id: 'vm-2', name: 'web-dev-01' }
                    ]
                },
                configCategories: {
                    'Common/Integrations': {
                        API: {
                            baseUrl: { type: 'string', value: 'https://api.example.local' }
                        }
                    }
                },
                credentials: {
                    'api-cred': { username: 'svc-vro', password: 'secret' }
                }
            },
            outputs: { vmCount: 0, endpointVal: '', credUser: '' }
        }
    );

    assert.equal(res.outputs.vmCount, 1);
    assert.equal(res.outputs.endpointVal, 'https://api.example.local');
    assert.equal(res.outputs.credUser, 'svc-vro');
});

test('runAction executes both return-style actions and helper functions', function () {
    const authRes = runAction('com.example.common', 'encodeBasicAuth', ['admin', 'pass123']);
    assert.equal(authRes.result, 'Basic ' + Buffer.from('admin:pass123').toString('base64'));

    const mockHost = createMockRestHost({
        routes: [
            {
                method: 'GET',
                path: '/items/:id',
                handler: function (req) {
                    return {
                        statusCode: 200,
                        headers: { 'X-Trace-Id': 'trace-99' },
                        body: { id: req.params.id }
                    };
                }
            }
        ]
    });

    const httpRes = runAction('com.example.common', 'executeJsonRequest', [
        mockHost,
        'GET',
        '/items/42',
        null,
        { 'X-Caller': 'unit-test' }
    ]);

    assert.equal(httpRes.result.statusCode, 200);
    assert.deepEqual(httpRes.result.body, { id: '42' });
    assert.equal(httpRes.result.headers.get('x-trace-id'), 'trace-99');
    assert.equal(mockHost.getCalls().length, 1);
    assert.equal(mockHost.getCalls()[0].headers['X-Caller'], 'unit-test');
});
