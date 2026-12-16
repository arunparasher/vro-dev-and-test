'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMockHttpServer } = require('../src/mocks/mock-http-server');

test('mock HTTP server handles health, auth flow, custom routes, and reset', async function () {
    const mockServer = createMockHttpServer({ port: 0 });
    mockServer.registerRoute('GET', '/v1/custom/ping', function () {
        return { statusCode: 200, body: { pong: true } };
    });

    const info = await mockServer.start();
    try {
        const healthRes = await fetch(info.url + '/__health');
        assert.equal(healthRes.status, 200);
        const healthJson = await healthRes.json();
        assert.equal(healthJson.status, 'ok');

        const loginRes = await fetch(info.url + '/v1/auth/login', {
            method: 'POST',
            headers: {
                Authorization: 'Basic ' + Buffer.from('admin:secret').toString('base64')
            }
        });
        assert.equal(loginRes.status, 200);
        const sessionToken = loginRes.headers.get('x-vro-session');
        assert.ok(sessionToken);

        const listRes = await fetch(info.url + '/v1/resources', {
            headers: { 'x-vro-session': sessionToken }
        });
        assert.equal(listRes.status, 200);
        const items = await listRes.json();
        assert.equal(items.length, 2);

        const customRes = await fetch(info.url + '/v1/custom/ping');
        assert.equal(customRes.status, 200);
        assert.deepEqual(await customRes.json(), { pong: true });

        const callsRes = await fetch(info.url + '/__calls');
        const callsJson = await callsRes.json();
        assert.ok(callsJson.calls.length >= 4);

        const resetRes = await fetch(info.url + '/__reset', { method: 'POST' });
        assert.equal(resetRes.status, 200);
        assert.equal(mockServer.getCalls().length, 0);
    } finally {
        await mockServer.stop();
    }
});
