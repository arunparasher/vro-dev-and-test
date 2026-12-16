'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { runAbxFile } = require('../src/vcfa/abx-runner');
const { simulateEvent, evaluateCriteria } = require('../src/vcfa/event-broker');
const { validateBlueprintYaml, resolveBlueprint } = require('../src/vcfa/blueprint-validator');

const ROOT = path.resolve(__dirname, '..');

test('runAbxFile executes Node.js ABX action with secrets and mock HTTP routes', async function () {
    const res = await runAbxFile(path.join(ROOT, 'src/abx/tag-vm.js'), {
        inputs: { resourceNames: ['web-01'], customProperties: { environment: 'staging' } },
        secrets: { cmdbApiKey: 'secret-key-99' },
        routes: {
            'POST /api/cmdb/tags': { statusCode: 200, body: { tag: 'cmdb-staging-01' } }
        }
    });

    assert.equal(res.runtime, 'nodejs');
    assert.equal(res.result.customProperties.cmdbTag, 'cmdb-staging-01');
    assert.equal(res.result.customProperties.enrichedBy, 'abx-sample-tagger');
    assert.deepEqual(res.secretsAccessed, ['cmdbApiKey']);
    assert.equal(res.httpCalls.length, 1);
});

test('runAbxFile executes Python ABX action and enforces validation errors', async function () {
    const okRes = await runAbxFile(path.join(ROOT, 'src/abx/validate_naming.py'), {
        inputs: { resourceNames: ['prod-app-01'], customProperties: { environment: 'prod' } }
    });
    assert.equal(okRes.runtime, 'python');
    assert.equal(okRes.result.customProperties.namingChecked, true);

    await assert.rejects(
        function () {
            return runAbxFile(path.join(ROOT, 'src/abx/validate_naming.py'), {
                inputs: { resourceNames: ['bad-vm-01'], customProperties: { environment: 'prod' } }
            });
        },
        /must start with 'prod-'/
    );
});

test('simulateEvent evaluates criteria, chains ABX handlers, and blocks on failure', async function () {
    assert.equal(evaluateCriteria("event.data.customProperties.environment eq 'prod'", {
        data: { customProperties: { environment: 'prod' } }
    }), true);

    const devRun = await simulateEvent({
        topicId: 'compute.provision.pre',
        data: { resourceNames: ['dev-vm-01'], customProperties: { environment: 'dev' } },
        projectRoot: ROOT
    });
    assert.equal(devRun.blocked, false);
    assert.deepEqual(devRun.matchedSubscriptions, ['Enrich VM with CMDB Tag']);
    assert.equal(devRun.finalData.customProperties.enrichedBy, 'abx-sample-tagger');

    const prodBlocked = await simulateEvent({
        topicId: 'compute.provision.pre',
        data: { resourceNames: ['web-01'], customProperties: { environment: 'prod' } },
        projectRoot: ROOT
    });
    assert.equal(prodBlocked.blocked, true);
    assert.match(prodBlocked.blockReason, /must start with 'prod-'/);
    assert.deepEqual(prodBlocked.matchedSubscriptions, [
        'Enrich VM with CMDB Tag',
        'Enforce Naming Prefix on Prod'
    ]);
});

test('validateBlueprintYaml and resolveBlueprint validate Cloud Templates and inputs', function () {
    const sampleYaml = fs.readFileSync(path.join(ROOT, 'src/blueprints/sample-vm.yaml'), 'utf8');
    const check = validateBlueprintYaml(sampleYaml);
    assert.equal(check.valid, true);
    assert.equal(check.summary.resources.length, 2);

    const resolved = resolveBlueprint(sampleYaml, { vmName: 'prod-web-01', environment: 'prod', cpuCount: 4 });
    assert.equal(resolved.valid, true);
    assert.equal(resolved.resolvedResources.Cloud_vSphere_Machine_1.properties.name, 'prod-web-01');
    assert.equal(resolved.resolvedResources.Cloud_vSphere_Machine_1.properties.cpuCount, 4);

    const badInput = resolveBlueprint(sampleYaml, { vmName: 'BAD_UPPER', cpuCount: 99 });
    assert.equal(badInput.valid, false);
    assert.ok(badInput.issues.length >= 2);

    const brokenYaml = 'formatVersion: 1\ninputs:\n  a:\n    type: string\nresources:\n  vm:\n    type: Cloud.Machine\n    properties:\n      name: ${input.missing}\n      net: ${resource.noNet.id}';
    const badRefs = validateBlueprintYaml(brokenYaml);
    assert.equal(badRefs.valid, false);
    assert.equal(badRefs.issues.length, 2);
});
