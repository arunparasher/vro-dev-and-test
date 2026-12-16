'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { runScriptFile } = require('../src/runtime/runner');
const { createMockRestHost } = require('../src/mocks/mock-rest-host');

const WORKFLOW_PATH = path.resolve(__dirname, '../src/workflows/sample-rest-workflow.js');

function buildRestHost(options) {
    const opts = options || {};
    const resources = opts.resources || [
        { id: 'res-101', name: 'app-vm-01', status: 'active' },
        { id: 'res-102', name: 'db-vm-01', status: 'maintenance' }
    ];
    let activeToken = null;

    return createMockRestHost({
        routes: {
            'POST /v1/auth/login': function (req) {
                if (opts.failAuth || !req.headers.Authorization || !req.headers.Authorization.startsWith('Basic ')) {
                    return { statusCode: 401, body: { message: 'Unauthorized' } };
                }
                activeToken = 'token-abc-123';
                return {
                    statusCode: 200,
                    headers: { 'X-Vro-Session': activeToken },
                    body: { token: activeToken }
                };
            },
            'GET /v1/resources': function (req) {
                if (!activeToken || req.headers['x-vro-session'] !== activeToken) {
                    return { statusCode: 401, body: { message: 'Invalid session' } };
                }
                return { statusCode: 200, body: resources };
            },
            'DELETE /v1/auth/logout': function (req) {
                if (req.headers['x-vro-session'] === activeToken) {
                    activeToken = null;
                    return { statusCode: 204, body: null };
                }
                return { statusCode: 400, body: { message: 'No active session' } };
            }
        }
    });
}

test('sample-rest-workflow locates resource case-insensitively and logs out', function () {
    const restHost = buildRestHost();
    const res = runScriptFile(WORKFLOW_PATH, {
        restHost: restHost,
        inputs: {
            username: 'admin',
            password: 'secret',
            resourceName: 'APP-VM-01'
        },
        outputs: {
            isSuccess: false,
            errorMsg: '',
            matchedResourceJson: ''
        }
    });

    assert.equal(res.outputs.isSuccess, true);
    assert.equal(res.outputs.errorMsg, '');
    assert.deepEqual(JSON.parse(res.outputs.matchedResourceJson), {
        id: 'res-101',
        name: 'app-vm-01',
        status: 'active'
    });
    assert.deepEqual(
        res.restCalls.map(function (c) { return c.method + ' ' + c.url; }),
        ['POST /v1/auth/login', 'GET /v1/resources', 'DELETE /v1/auth/logout']
    );
});

test('sample-rest-workflow returns clean error and still closes session when resource missing', function () {
    const restHost = buildRestHost();
    const res = runScriptFile(WORKFLOW_PATH, {
        restHost: restHost,
        inputs: {
            username: 'admin',
            password: 'secret',
            resourceName: 'missing-vm'
        },
        outputs: {
            isSuccess: false,
            errorMsg: '',
            matchedResourceJson: ''
        }
    });

    assert.equal(res.outputs.isSuccess, false);
    assert.match(res.outputs.errorMsg, /was not found/);
    assert.equal(res.outputs.matchedResourceJson, '');
    assert.equal(res.restCalls.length, 3);
    assert.equal(res.restCalls[2].method, 'DELETE');
});

test('sample-rest-workflow fails cleanly on bad credentials without calling GET or DELETE', function () {
    const restHost = buildRestHost({ failAuth: true });
    const res = runScriptFile(WORKFLOW_PATH, {
        restHost: restHost,
        inputs: {
            username: 'admin',
            password: 'wrong',
            resourceName: 'app-vm-01'
        },
        outputs: {
            isSuccess: false,
            errorMsg: '',
            matchedResourceJson: ''
        }
    });

    assert.equal(res.outputs.isSuccess, false);
    assert.match(res.outputs.errorMsg, /Authentication failed/);
    assert.equal(res.restCalls.length, 1);
});

test('sample-rest-workflow validates required inputs', function () {
    const res = runScriptFile(WORKFLOW_PATH, {
        restHost: null,
        inputs: {
            username: 'admin',
            password: 'secret',
            resourceName: 'app-vm-01'
        },
        outputs: {
            isSuccess: false,
            errorMsg: '',
            matchedResourceJson: ''
        }
    });

    assert.equal(res.outputs.isSuccess, false);
    assert.match(res.outputs.errorMsg, /restHost/);
});
