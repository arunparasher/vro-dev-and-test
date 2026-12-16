/**
 * Simulated VCF Automation (VCFA 9) & Orchestrator Gateway (/vco/api) routes
 * mounted on top of `mock-http-server.js` for offline development and testing.
 */

'use strict';

const crypto = require('crypto');
const { validateBlueprintYaml } = require('../vcfa/blueprint-validator');
const { EVENT_TOPIC_PRESETS } = require('../vcfa/event-broker');

/**
 * Builds fresh VCFA mock state (blueprints, catalog items, deployments, ABX, subscriptions, vRO).
 */
function createVcfaSeedState() {
    return {
        accessTokens: new Set(['mock-vcfa-access-token']),
        refreshTokens: new Set(['mock-vcfa-refresh-token']),
        blueprints: [
            {
                id: 'bp-sample-01',
                name: 'Sample Ubuntu VM',
                projectId: 'proj-dev-01',
                status: 'RELEASED',
                version: '1.0.0',
                content: 'formatVersion: 1\nresources:\n  vm:\n    type: Cloud.vSphere.Machine\n'
            }
        ],
        catalogItems: [
            {
                id: 'cat-item-01',
                name: 'Sample Ubuntu VM',
                type: { id: 'com.vmw.blueprint', name: 'Cloud Template' },
                projectIds: ['proj-dev-01']
            }
        ],
        deployments: [
            {
                id: 'dep-1001',
                name: 'dev-sample-01',
                projectId: 'proj-dev-01',
                blueprintId: 'bp-sample-01',
                status: 'CREATE_SUCCESSFUL',
                resources: [{ id: 'res-vm-101', name: 'app-vm-01', type: 'Cloud.vSphere.Machine' }]
            }
        ],
        abxActions: [
            {
                id: 'abx-tag-vm',
                name: 'tag-vm',
                runtime: 'nodejs',
                entrypoint: 'handler',
                memoryInMB: 300
            }
        ],
        subscriptions: [
            {
                id: 'sub-abx-tag-vm',
                name: 'Enrich VM with CMDB Tag',
                eventTopicId: 'compute.provision.pre',
                type: 'RUNNABLE',
                runnableType: 'extensibility.abx',
                runnableId: 'abx-tag-vm',
                blocking: true,
                disabled: false
            }
        ],
        vroWorkflows: [
            {
                id: 'wf-sample-rest',
                name: 'Sample REST Resource Lookup',
                version: '1.0.0',
                category: 'vro-dev-and-test'
            }
        ],
        vroExecutions: {}
    };
}

/**
 * Handles VCFA and vRO Gateway routes. Returns `{ statusCode, body, headers }` or `null` if unmatched.
 */
function handleVcfaRoute(ctx) {
    const { method, path: pathname, body, vcfa } = ctx;

    // 1. Auth & connectivity probes (matches vcf-automation-mcp)
    if (method === 'POST' && pathname === '/cloudapi/1.0.0/sessions') {
        const token = 'vcfa-access-' + crypto.randomUUID().slice(0, 8);
        vcfa.accessTokens.add(token);
        return {
            statusCode: 200,
            headers: { 'x-vmware-vcloud-access-token': token },
            body: { user: { name: 'mock-admin' }, org: { name: 'mock-org' } }
        };
    }

    if (method === 'POST' && /^\/(?:tm\/)?oauth\/tenant\/[^/]+\/token$/.test(pathname)) {
        const nextAccess = 'vcfa-access-' + crypto.randomUUID().slice(0, 8);
        const nextRefresh = 'vcfa-refresh-' + crypto.randomUUID().slice(0, 8);
        vcfa.accessTokens.add(nextAccess);
        vcfa.refreshTokens.add(nextRefresh);
        return {
            statusCode: 200,
            body: {
                token_type: 'Bearer',
                access_token: nextAccess,
                refresh_token: nextRefresh,
                expires_in: 1800
            }
        };
    }

    if (method === 'GET' && pathname === '/iaas/api/about') {
        return { statusCode: 200, body: { apiVersion: '2021-07-15', latestApiVersion: '2024-01-01', mode: 'mock-vcfa' } };
    }
    if (method === 'GET' && pathname === '/rbac-service/api/auth-context') {
        return { statusCode: 200, body: { orgId: 'mock-org-01', roles: ['Organization Owner', 'Orchestrator Administrator'] } };
    }

    // 2. Blueprints
    if (method === 'GET' && pathname === '/blueprint/api/blueprints') {
        return { statusCode: 200, body: { content: vcfa.blueprints, totalElements: vcfa.blueprints.length } };
    }
    if (method === 'POST' && pathname === '/blueprint/api/blueprints') {
        const created = Object.assign({
            id: 'bp-' + crypto.randomUUID().slice(0, 8),
            status: 'DRAFT',
            version: '0.1.0'
        }, body || {});
        vcfa.blueprints.push(created);
        return { statusCode: 201, body: created };
    }
    if (method === 'POST' && pathname === '/blueprint/api/blueprint-validation') {
        const yamlText = body && (body.content || body.blueprintYaml || '');
        const check = validateBlueprintYaml(yamlText);
        return {
            statusCode: 200,
            body: {
                valid: check.valid,
                validationMessages: check.issues.map(function (iss) {
                    return { type: 'ERROR', path: iss.path, message: iss.message };
                })
            }
        };
    }
    const bpMatch = pathname.match(/^\/blueprint\/api\/blueprints\/([^/]+)$/);
    if (bpMatch && method === 'GET') {
        const found = vcfa.blueprints.find(function (b) { return b.id === bpMatch[1]; });
        return found ? { statusCode: 200, body: found } : { statusCode: 404, body: { message: 'Blueprint not found' } };
    }

    // 3. Catalog & Deployments
    if (method === 'GET' && pathname === '/catalog/api/items') {
        return { statusCode: 200, body: { content: vcfa.catalogItems, totalElements: vcfa.catalogItems.length } };
    }
    const reqCatMatch = pathname.match(/^\/catalog\/api\/items\/([^/]+)\/request$/);
    if (reqCatMatch && method === 'POST') {
        const item = vcfa.catalogItems.find(function (c) { return c.id === reqCatMatch[1]; });
        if (!item) {
            return { statusCode: 404, body: { message: 'Catalog item not found' } };
        }
        const deploymentId = 'dep-' + crypto.randomUUID().slice(0, 8);
        const dep = {
            id: deploymentId,
            name: (body && body.deploymentName) || ('deployment-' + deploymentId),
            projectId: (body && body.projectId) || 'proj-dev-01',
            blueprintId: 'bp-sample-01',
            status: 'CREATE_SUCCESSFUL',
            inputs: (body && body.inputs) || {},
            resources: [{ id: 'res-' + crypto.randomUUID().slice(0, 6), name: 'vm-01', type: 'Cloud.vSphere.Machine' }]
        };
        vcfa.deployments.push(dep);
        return { statusCode: 201, body: [{ deploymentId: deploymentId, deploymentName: dep.name }] };
    }

    if (method === 'GET' && pathname === '/deployment/api/deployments') {
        return { statusCode: 200, body: { content: vcfa.deployments, totalElements: vcfa.deployments.length } };
    }
    const depMatch = pathname.match(/^\/deployment\/api\/deployments\/([^/]+)$/);
    if (depMatch) {
        const idx = vcfa.deployments.findIndex(function (d) { return d.id === depMatch[1]; });
        if (idx === -1) {
            return { statusCode: 404, body: { message: 'Deployment not found' } };
        }
        if (method === 'GET') {
            return { statusCode: 200, body: vcfa.deployments[idx] };
        }
        if (method === 'DELETE') {
            vcfa.deployments.splice(idx, 1);
            return { statusCode: 200, body: { id: depMatch[1], status: 'DELETED' } };
        }
    }
    const day2Match = pathname.match(/^\/deployment\/api\/deployments\/([^/]+)\/requests$/);
    if (day2Match && method === 'POST') {
        const dep = vcfa.deployments.find(function (d) { return d.id === day2Match[1]; });
        if (!dep) {
            return { statusCode: 404, body: { message: 'Deployment not found' } };
        }
        return {
            statusCode: 202,
            body: {
                id: 'req-' + crypto.randomUUID().slice(0, 8),
                actionId: (body && body.actionId) || 'Deployment.Update',
                status: 'SUCCESSFUL'
            }
        };
    }

    // 4. ABX Actions
    if (method === 'GET' && pathname === '/abx/api/resources/actions') {
        return { statusCode: 200, body: { content: vcfa.abxActions, totalElements: vcfa.abxActions.length } };
    }
    if (method === 'POST' && pathname === '/abx/api/resources/actions') {
        const act = Object.assign({ id: 'abx-' + crypto.randomUUID().slice(0, 8) }, body || {});
        vcfa.abxActions.push(act);
        return { statusCode: 201, body: act };
    }
    const abxRunMatch = pathname.match(/^\/abx\/api\/resources\/actions\/([^/]+)\/action-runs$/);
    if (abxRunMatch && method === 'POST') {
        return {
            statusCode: 201,
            body: {
                id: 'run-' + crypto.randomUUID().slice(0, 8),
                actionId: abxRunMatch[1],
                state: 'FINISHED',
                outputs: body && body.inputs ? body.inputs : {}
            }
        };
    }

    // 5. Event Broker
    if (method === 'GET' && pathname === '/event-broker/api/topics') {
        const topics = Object.keys(EVENT_TOPIC_PRESETS).map(function (k) {
            return { id: k, description: EVENT_TOPIC_PRESETS[k].description };
        });
        return { statusCode: 200, body: { content: topics, totalElements: topics.length } };
    }
    if (method === 'GET' && pathname === '/event-broker/api/subscriptions') {
        return { statusCode: 200, body: { content: vcfa.subscriptions, totalElements: vcfa.subscriptions.length } };
    }
    if (method === 'POST' && pathname === '/event-broker/api/subscriptions') {
        const sub = body || {};
        if (sub.id) {
            const idx = vcfa.subscriptions.findIndex(function (s) { return s.id === sub.id; });
            if (idx !== -1) {
                vcfa.subscriptions[idx] = Object.assign({}, vcfa.subscriptions[idx], sub);
                return { statusCode: 200, body: vcfa.subscriptions[idx] };
            }
        }
        const created = Object.assign({ id: 'sub-' + crypto.randomUUID().slice(0, 8) }, sub);
        vcfa.subscriptions.push(created);
        return { statusCode: 201, body: created };
    }
    const subDelMatch = pathname.match(/^\/event-broker\/api\/subscriptions\/([^/]+)$/);
    if (subDelMatch && method === 'DELETE') {
        vcfa.subscriptions = vcfa.subscriptions.filter(function (s) { return s.id !== subDelMatch[1]; });
        return { statusCode: 204, body: null };
    }

    // 6. Orchestrator Gateway (/vco/api/*)
    if (method === 'GET' && pathname === '/vco/api/about') {
        return { statusCode: 200, body: { version: '9.0.0-mock', 'build-number': 'mock-001', 'api-version': '6.0.0' } };
    }
    if (method === 'GET' && pathname === '/vco/api/workflows') {
        return {
            statusCode: 200,
            body: {
                link: vcfa.vroWorkflows.map(function (wf) {
                    return {
                        attributes: [
                            { name: 'id', value: wf.id },
                            { name: 'name', value: wf.name },
                            { name: 'version', value: wf.version }
                        ]
                    };
                })
            }
        };
    }
    const wfExecPost = pathname.match(/^\/vco\/api\/workflows\/([^/]+)\/executions$/);
    if (wfExecPost && method === 'POST') {
        const execId = 'exec-' + crypto.randomUUID().slice(0, 8);
        const execRecord = {
            id: execId,
            workflowId: wfExecPost[1],
            state: 'completed',
            'input-parameters': (body && body.parameters) || [],
            'output-parameters': []
        };
        vcfa.vroExecutions[execId] = execRecord;
        return {
            statusCode: 202,
            headers: { location: '/vco/api/workflows/' + wfExecPost[1] + '/executions/' + execId },
            body: execRecord
        };
    }
    const wfExecGet = pathname.match(/^\/vco\/api\/workflows\/([^/]+)\/executions\/([^/]+)$/);
    if (wfExecGet && method === 'GET') {
        const rec = vcfa.vroExecutions[wfExecGet[2]];
        return rec ? { statusCode: 200, body: rec } : { statusCode: 404, body: { message: 'Execution not found' } };
    }

    return null;
}

module.exports = {
    createVcfaSeedState: createVcfaSeedState,
    handleVcfaRoute: handleVcfaRoute
};
