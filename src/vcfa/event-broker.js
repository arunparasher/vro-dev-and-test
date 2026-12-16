/**
 * VCF Automation Event Broker simulator and subscription criteria evaluator.
 * Dispatches simulated VCFA lifecycle events to local vRO workflows or ABX actions.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { runScriptFile } = require('../runtime/runner');
const { runAbxFile } = require('./abx-runner');

const EVENT_TOPIC_PRESETS = {
    'compute.allocation.pre': {
        topicId: 'compute.allocation.pre',
        description: 'Triggered before compute placement and host/zone selection.',
        sampleData: {
            blueprintId: 'bp-sample-01',
            deploymentId: 'dep-1001',
            projectId: 'proj-dev-01',
            resourceNames: ['app-vm-01'],
            customProperties: { environment: 'dev', costCenter: 'ENG-100' },
            zoneIds: ['zone-vsphere-01'],
            hostSelectionIds: []
        }
    },
    'compute.provision.pre': {
        topicId: 'compute.provision.pre',
        description: 'Triggered immediately before compute VM provisioning.',
        sampleData: {
            blueprintId: 'bp-sample-01',
            deploymentId: 'dep-1001',
            projectId: 'proj-dev-01',
            resourceIds: ['res-vm-101'],
            resourceNames: ['app-vm-01'],
            customProperties: { environment: 'dev', backupTier: 'gold' },
            addresses: ['10.20.30.40']
        }
    },
    'compute.provision.post': {
        topicId: 'compute.provision.post',
        description: 'Triggered after compute VM provisioning completes.',
        sampleData: {
            blueprintId: 'bp-sample-01',
            deploymentId: 'dep-1001',
            projectId: 'proj-dev-01',
            resourceIds: ['res-vm-101'],
            resourceNames: ['app-vm-01'],
            hostNames: ['app-vm-01.lab.local'],
            addresses: ['10.20.30.40'],
            customProperties: { environment: 'dev' }
        }
    },
    'compute.removal.pre': {
        topicId: 'compute.removal.pre',
        description: 'Triggered before a provisioned compute VM is destroyed.',
        sampleData: {
            blueprintId: 'bp-sample-01',
            deploymentId: 'dep-1001',
            projectId: 'proj-dev-01',
            resourceIds: ['res-vm-101'],
            resourceNames: ['app-vm-01'],
            externalIds: ['vm-101'],
            customProperties: { environment: 'dev' }
        }
    },
    'deployment.request.pre': {
        topicId: 'deployment.request.pre',
        description: 'Triggered before a catalog or day-2 deployment request runs.',
        sampleData: {
            deploymentId: 'dep-1001',
            blueprintId: 'bp-sample-01',
            catalogItemId: 'cat-item-01',
            actionName: 'Deployment.Create',
            inputs: { vmName: 'app-vm-01', cpuCount: 2 }
        }
    }
};

/**
 * Builds a complete simulated VCFA Event Broker envelope from a topic preset and overrides.
 */
function buildEventEnvelope(topicId, dataOverrides, metaOverrides) {
    const preset = EVENT_TOPIC_PRESETS[topicId];
    const baseData = preset ? JSON.parse(JSON.stringify(preset.sampleData)) : {};
    const mergedData = Object.assign({}, baseData, dataOverrides || {});
    if (baseData.customProperties || (dataOverrides && dataOverrides.customProperties)) {
        mergedData.customProperties = Object.assign(
            {},
            baseData.customProperties || {},
            (dataOverrides && dataOverrides.customProperties) || {}
        );
    }

    return Object.assign({
        id: crypto.randomUUID(),
        eventTopicId: topicId,
        orgId: 'org-dev-01',
        userName: 'developer@example.local',
        timestamp: new Date().toISOString(),
        data: mergedData
    }, metaOverrides || {});
}

/**
 * Evaluates a VCFA Event Broker subscription `criteria` filter against an event object.
 * Supports empty criteria (always true) and standard JS/SpEL-like boolean expressions
 * such as `event.data.customProperties.environment == 'prod'`.
 */
function evaluateCriteria(criteria, eventEnvelope) {
    const expr = String(criteria || '').trim();
    if (!expr) {
        return true;
    }

    // Normalize simple SpEL operators (`and`/`or`/`eq`/`ne`) while preserving strings
    const normalized = expr
        .replace(/\band\b/gi, '&&')
        .replace(/\bor\b/gi, '||')
        .replace(/\beq\b/gi, '==')
        .replace(/\bne\b/gi, '!=');

    const sandbox = {
        event: JSON.parse(JSON.stringify(eventEnvelope))
    };
    vm.createContext(sandbox);
    try {
        return Boolean(vm.runInContext('Boolean(' + normalized + ')', sandbox, { timeout: 250 }));
    } catch (err) {
        return false;
    }
}

/**
 * Loads subscription definitions from a directory of `.json` files.
 */
function loadSubscriptionsFromDir(dirPath) {
    if (!dirPath || !fs.existsSync(dirPath)) {
        return [];
    }
    const files = fs.readdirSync(dirPath).filter(function (f) { return f.endsWith('.json'); }).sort();
    const subs = [];
    for (let i = 0; i < files.length; i++) {
        const content = JSON.parse(fs.readFileSync(path.join(dirPath, files[i]), 'utf8'));
        if (Array.isArray(content)) {
            subs.push.apply(subs, content);
        } else {
            subs.push(content);
        }
    }
    return subs;
}

/**
 * Simulates a VCFA Event Broker topic firing across matching subscriptions.
 *
 * @param {Object} options
 * @param {string} options.topicId
 * @param {Object} [options.data] - Overrides merged onto the event topic's `data` payload.
 * @param {Array} [options.subscriptions] - Explicit subscription list.
 * @param {string} [options.subscriptionsDir] - Optional directory of `.json` subscription files.
 * @param {string} [options.projectRoot] - Base directory for resolving relative runnable paths.
 * @param {Object} [options.restHost] - Shared mock RESTHost for vRO/ABX handlers.
 * @param {Object} [options.secrets] - Secrets map for ABX handlers.
 * @param {Object} [options.fixtures] - Server fixtures for vRO workflows.
 * @returns {Promise<Object>}
 */
async function simulateEvent(options) {
    const opts = options || {};
    const projectRoot = opts.projectRoot || path.resolve(__dirname, '../..');
    const event = buildEventEnvelope(opts.topicId, opts.data, opts.eventMeta);

    const subscriptions = opts.subscriptions
        ? opts.subscriptions.slice()
        : loadSubscriptionsFromDir(opts.subscriptionsDir || path.join(projectRoot, 'src/subscriptions'));

    const matched = subscriptions
        .filter(function (sub) {
            return sub && !sub.disabled && sub.eventTopicId === opts.topicId && evaluateCriteria(sub.criteria, event);
        })
        .sort(function (a, b) {
            return (a.priority !== undefined ? a.priority : 10) - (b.priority !== undefined ? b.priority : 10);
        });

    const executions = [];
    let blocked = false;
    let blockReason = '';

    for (let i = 0; i < matched.length; i++) {
        const sub = matched[i];
        const runnableType = sub.runnableType || 'extensibility.abx';
        const execRecord = {
            subscriptionId: sub.id || sub.name,
            subscriptionName: sub.name,
            runnableType: runnableType,
            runnableId: sub.runnableId,
            blocking: Boolean(sub.blocking),
            status: 'COMPLETED',
            logs: [],
            output: null
        };

        try {
            if (runnableType === 'extensibility.vro') {
                const wfPath = sub.runnablePath
                    ? path.resolve(projectRoot, sub.runnablePath)
                    : path.resolve(projectRoot, 'src/workflows', sub.runnableId + '.js');

                const wfInputs = Object.assign({
                    inputProperties: event.data,
                    eventPayload: event
                }, sub.inputs || {});

                const wfOutputs = Object.assign({
                    isSuccess: true,
                    errorMsg: '',
                    customProperties: event.data.customProperties || {}
                }, sub.outputs || {});

                const wfRes = runScriptFile(wfPath, {
                    inputs: wfInputs,
                    outputs: wfOutputs,
                    restHost: opts.restHost,
                    fixtures: opts.fixtures
                });

                execRecord.logs = wfRes.logs;
                execRecord.output = wfRes.outputs;
                execRecord.restCalls = wfRes.restCalls;

                if (wfRes.outputs && wfRes.outputs.customProperties) {
                    event.data.customProperties = Object.assign(
                        {},
                        event.data.customProperties || {},
                        wfRes.outputs.customProperties
                    );
                }

                if (wfRes.outputs && wfRes.outputs.isSuccess === false) {
                    execRecord.status = 'FAILED';
                    execRecord.error = wfRes.outputs.errorMsg || 'Workflow reported isSuccess=false';
                    if (sub.blocking) {
                        blocked = true;
                        blockReason = execRecord.error;
                    }
                }
            } else {
                const abxPath = sub.runnablePath
                    ? path.resolve(projectRoot, sub.runnablePath)
                    : path.resolve(projectRoot, 'src/abx', sub.runnableId);

                const abxRes = await runAbxFile(abxPath, {
                    inputs: event.data,
                    secrets: opts.secrets,
                    restHost: opts.restHost,
                    executionContext: {
                        orgId: event.orgId,
                        projectId: event.data.projectId,
                        blueprintId: event.data.blueprintId
                    }
                });

                execRecord.logs = abxRes.logs;
                execRecord.output = abxRes.result;
                execRecord.httpCalls = abxRes.httpCalls;

                if (abxRes.result && typeof abxRes.result === 'object') {
                    event.data = Object.assign({}, event.data, abxRes.result);
                }
            }
        } catch (err) {
            execRecord.status = 'FAILED';
            execRecord.error = err && err.message ? err.message : String(err);
            if (sub.blocking) {
                blocked = true;
                blockReason = execRecord.error;
            }
        }

        executions.push(execRecord);
        if (blocked) {
            break;
        }
    }

    return {
        topicId: opts.topicId,
        event: event,
        matchedSubscriptions: matched.map(function (s) { return s.name || s.id; }),
        executions: executions,
        finalData: event.data,
        blocked: blocked,
        blockReason: blockReason
    };
}

module.exports = {
    EVENT_TOPIC_PRESETS: EVENT_TOPIC_PRESETS,
    buildEventEnvelope: buildEventEnvelope,
    evaluateCriteria: evaluateCriteria,
    loadSubscriptionsFromDir: loadSubscriptionsFromDir,
    simulateEvent: simulateEvent
};
