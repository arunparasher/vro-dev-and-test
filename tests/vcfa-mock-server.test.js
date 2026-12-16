'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMockHttpServer } = require('../src/mocks/mock-http-server');

test('mock HTTP server exposes VCFA auth, blueprint, catalog, deployment, event-broker, and vRO routes', async function () {
    const mockServer = createMockHttpServer({ port: 0 });
    const info = await mockServer.start();

    try {
        const tokenRes = await fetch(info.url + '/tm/oauth/tenant/demo-org/token', { method: 'POST' });
        assert.equal(tokenRes.status, 200);
        const tokenData = await tokenRes.json();
        assert.ok(tokenData.access_token);
        assert.ok(tokenData.refresh_token);

        const aboutRes = await fetch(info.url + '/iaas/api/about');
        assert.equal(aboutRes.status, 200);

        const bpValid = await fetch(info.url + '/blueprint/api/blueprint-validation', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: 'formatVersion: 1\nresources:\n  vm:\n    type: Cloud.Machine' })
        });
        assert.equal((await bpValid.json()).valid, true);

        const reqCat = await fetch(info.url + '/catalog/api/items/cat-item-01/request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ deploymentName: 'vcfa-test-deploy', projectId: 'proj-dev-01' })
        });
        assert.equal(reqCat.status, 201);
        const created = await reqCat.json();
        const depId = created[0].deploymentId;

        const depsRes = await fetch(info.url + '/deployment/api/deployments');
        const depsJson = await depsRes.json();
        assert.ok(depsJson.content.some(function (d) { return d.id === depId; }));

        const subRes = await fetch(info.url + '/event-broker/api/subscriptions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'test-sub', eventTopicId: 'compute.provision.pre', runnableType: 'extensibility.vro' })
        });
        assert.equal(subRes.status, 201);

        const execRes = await fetch(info.url + '/vco/api/workflows/wf-sample-rest/executions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ parameters: [] })
        });
        assert.equal(execRes.status, 202);
        const execJson = await execRes.json();
        const pollRes = await fetch(info.url + '/vco/api/workflows/wf-sample-rest/executions/' + execJson.id);
        assert.equal((await pollRes.json()).state, 'completed');
    } finally {
        await mockServer.stop();
    }
});
