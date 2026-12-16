/**
 * Curated interactive vRO & VCF Automation learning lessons with automated
 * validation, simulator execution, and step-by-step hints.
 */

'use strict';

const path = require('path');
const { runScriptCode } = require('../runtime/runner');
const { createMockRestHost } = require('../mocks/mock-rest-host');
const { validateEs5, validateVroScript } = require('../validator/es5-validator');
const { runAbxCode } = require('../vcfa/abx-runner');
const { simulateEvent } = require('../vcfa/event-broker');
const { validateBlueprintYaml, resolveBlueprint } = require('../vcfa/blueprint-validator');

const LESSONS = [
    {
        id: 'vro-es5-rhino-basics',
        category: 'vRO Basics',
        difficulty: 'Beginner',
        title: '1. Convert Modern JS to vRO Rhino ES5.1',
        kind: 'vro-workflow',
        summary: 'Classic vRO Scriptable Tasks run on Rhino ES5.1. Convert ES6 const/arrow/template code into valid ES5 and log matching VM names.',
        concepts: [
            'Use var instead of let or const.',
            'Use function(item) { ... } instead of arrow functions (=>).',
            'Use "+" concatenation instead of backtick template strings.',
            'Use System.log(...) to emit execution logs visible in vRO.'
        ],
        pitfalls: [
            'Leaving a single const, let, =>, or backtick anywhere causes a Rhino syntax error when saving in vRO.',
            'Always initialize workflow output variables (such as matchedCount) before updating them.'
        ],
        inputs: {
            vmNames: ['prod-web-01', 'dev-app-01', 'prod-db-01'],
            prefix: 'prod-'
        },
        outputs: {
            matchedCount: 0
        },
        restRoutes: {},
        starterCode: [
            '// TODO: Fix ES6 syntax so this passes vRO ES5.1 validation and sets matchedCount',
            'var matchedCount = 0;',
            'const matches = vmNames.filter(name => name.indexOf(prefix) === 0);',
            'matches.forEach(vm => System.log(`Matched VM: ${vm}`));',
            'matchedCount = matches.length;'
        ].join('\n'),
        solutionCode: [
            'var matchedCount = 0;',
            'var matches = [];',
            'for (var i = 0; i < vmNames.length; i++) {',
            '    if (vmNames[i].indexOf(prefix) === 0) {',
            '        matches.push(vmNames[i]);',
            '        System.log("Matched VM: " + vmNames[i]);',
            '    }',
            '}',
            'matchedCount = matches.length;'
        ].join('\n'),
        hint: 'Replace const with var, replace arrow functions with function(...) or a for-loop, and use quotes with "+" instead of backticks.',
        verify: function (execRes) {
            return [
                {
                    label: 'matchedCount equals 2',
                    passed: execRes.outputs.matchedCount === 2,
                    detail: 'Actual matchedCount: ' + JSON.stringify(execRes.outputs.matchedCount)
                },
                {
                    label: 'Logged at least 2 messages via System.log',
                    passed: execRes.logs.length >= 2,
                    detail: 'Log entries captured: ' + execRes.logs.length
                }
            ];
        }
    },
    {
        id: 'vro-properties-and-locking',
        category: 'vRO Basics',
        difficulty: 'Beginner',
        title: '2. Properties Map & LockingSystem Guard',
        kind: 'vro-workflow',
        summary: 'Practice storing metadata in vRO Properties and guarding critical sections with LockingSystem.lock / unlock inside try/finally.',
        concepts: [
            'new Properties() creates a vRO map with .put(k, v), .get(k), and .keys.',
            'LockingSystem.lock(lockId, owner) prevents concurrent workflow runs from colliding on the same VM.',
            'Always release locks in a finally block so failed runs do not leave stale locks.'
        ],
        pitfalls: [
            'Unlocking outside finally leaks the lock if an error is thrown mid-task.',
            'LockingSystem.unlock requires the same owner string used when acquiring the lock.'
        ],
        inputs: {
            vmName: 'app-vm-01',
            owner: 'lesson-wf'
        },
        outputs: {
            storedHost: '',
            lockReleased: false
        },
        restRoutes: {},
        starterCode: [
            'var props = new Properties();',
            'props.put("targetVm", vmName);',
            'var storedHost = props.get("targetVm");',
            'var lockId = "lock-" + vmName;',
            'var acquired = LockingSystem.lock(lockId, owner);',
            'if (!acquired) {',
            '    throw new Error("Could not acquire lock");',
            '}',
            '// TODO: Release the lock safely inside try/finally and verify LockingSystem.retrieveAll().length === 0',
            'var lockReleased = false;'
        ].join('\n'),
        solutionCode: [
            'var props = new Properties();',
            'props.put("targetVm", vmName);',
            'var storedHost = props.get("targetVm");',
            'var lockId = "lock-" + vmName;',
            'var acquired = LockingSystem.lock(lockId, owner);',
            'if (!acquired) {',
            '    throw new Error("Could not acquire lock");',
            '}',
            'try {',
            '    System.log("Running protected step for " + storedHost);',
            '} finally {',
            '    LockingSystem.unlock(lockId, owner);',
            '}',
            'var lockReleased = LockingSystem.retrieveAll().length === 0;'
        ].join('\n'),
        hint: 'Wrap your work in try { ... } finally { LockingSystem.unlock(lockId, owner); } and set lockReleased = LockingSystem.retrieveAll().length === 0.',
        verify: function (execRes) {
            return [
                {
                    label: 'storedHost read from Properties',
                    passed: execRes.outputs.storedHost === 'app-vm-01',
                    detail: 'Actual storedHost: ' + JSON.stringify(execRes.outputs.storedHost)
                },
                {
                    label: 'No active locks left after execution',
                    passed: Object.keys(execRes.locks || {}).length === 0 && execRes.outputs.lockReleased === true,
                    detail: 'Active locks: ' + JSON.stringify(execRes.locks)
                }
            ];
        }
    },
    {
        id: 'vro-rest-session-cleanup',
        category: 'vRO REST & Integration',
        difficulty: 'Intermediate',
        title: '3. RESTHost Auth Flow with Guaranteed Logout',
        kind: 'vro-workflow',
        summary: 'Call POST /v1/auth/login, fetch GET /v1/items with the session header, and always run DELETE /v1/auth/logout in finally.',
        concepts: [
            'restHost.createRequest(method, uri, body) creates a RESTRequest; call .setHeader(k, v) and .execute().',
            'Response headers expose .get(name) (case-insensitive Java Map style).',
            'Keep logout inside try/finally so sessions close even when GET or business logic fails.'
        ],
        pitfalls: [
            'Forgetting to logout exhausts max concurrent sessions on appliances like Zerto or NSX.',
            'Remember JSON.parse(resp.contentAsString) when reading RESTResponse bodies.'
        ],
        inputs: {
            tokenUser: 'admin'
        },
        outputs: {
            itemCount: 0,
            isSuccess: false
        },
        restRoutes: {
            'POST /v1/auth/login': { statusCode: 200, headers: { 'x-session': 'tok-abc' }, body: { ok: true } },
            'GET /v1/items': { statusCode: 200, body: [{ id: 1 }, { id: 2 }, { id: 3 }] },
            'DELETE /v1/auth/logout': { statusCode: 204, body: '' }
        },
        starterCode: [
            '/** @param {REST:RESTHost} restHost */',
            'var itemCount = 0;',
            'var isSuccess = false;',
            'var loginReq = restHost.createRequest("POST", "/v1/auth/login", "");',
            'var loginResp = loginReq.execute();',
            'var token = loginResp.headers.get("x-session");',
            '// TODO: Use token to call GET /v1/items, set itemCount & isSuccess, and DELETE /v1/auth/logout in finally'
        ].join('\n'),
        solutionCode: [
            '/** @param {REST:RESTHost} restHost */',
            'var itemCount = 0;',
            'var isSuccess = false;',
            'var loginReq = restHost.createRequest("POST", "/v1/auth/login", "");',
            'var loginResp = loginReq.execute();',
            'var token = loginResp.headers.get("x-session");',
            'try {',
            '    var itemsReq = restHost.createRequest("GET", "/v1/items", "");',
            '    itemsReq.setHeader("x-session", token);',
            '    var itemsResp = itemsReq.execute();',
            '    var list = JSON.parse(itemsResp.contentAsString);',
            '    itemCount = list.length;',
            '    isSuccess = true;',
            '} finally {',
            '    var logoutReq = restHost.createRequest("DELETE", "/v1/auth/logout", "");',
            '    logoutReq.setHeader("x-session", token);',
            '    logoutReq.execute();',
            '}'
        ].join('\n'),
        hint: 'Create GET /v1/items inside try { ... }, parse response.contentAsString, and execute DELETE /v1/auth/logout inside finally { ... }.',
        verify: function (execRes) {
            const calls = (execRes.restCalls || []).map(function (c) { return c.method + ' ' + c.url; });
            return [
                {
                    label: 'isSuccess is true and itemCount is 3',
                    passed: execRes.outputs.isSuccess === true && execRes.outputs.itemCount === 3,
                    detail: 'Outputs: ' + JSON.stringify(execRes.outputs)
                },
                {
                    label: 'Called login -> GET /v1/items -> DELETE /v1/auth/logout',
                    passed: calls.join(' -> ') === 'POST /v1/auth/login -> GET /v1/items -> DELETE /v1/auth/logout',
                    detail: 'Calls: ' + calls.join(' -> ')
                }
            ];
        }
    },
    {
        id: 'vro-action-module',
        category: 'vRO REST & Integration',
        difficulty: 'Intermediate',
        title: '4. Write a Reusable vRO Action Body',
        kind: 'vro-action',
        summary: 'vRO Actions declare parameters via JSDoc/@param and end with a top-level return statement. Write an ES5 tag formatter action.',
        concepts: [
            'In vRO Actions, inputs are declared in signature metadata (modeled here with @param {type} name) and returned with top-level return.',
            'Validate missing inputs early and throw clear Error messages.',
            'Keep Actions pure and reusable across workflows via System.getModule(...).'
        ],
        pitfalls: [
            'Returning inside an IIFE without returning the IIFE result causes the Action to return undefined.',
            'Remember scripts inside Actions still use ES5.1 Rhino syntax.'
        ],
        inputs: {
            args: ['  Prod ', 'App-01']
        },
        outputs: {},
        restRoutes: {},
        starterCode: [
            '/**',
            ' * @param {string} env',
            ' * @param {string} appName',
            ' * @returns {string}',
            ' */',
            '// TODO: Trim env, lowercase both values, and return "<env>:<appName>"',
            'return "";'
        ].join('\n'),
        solutionCode: [
            '/**',
            ' * @param {string} env',
            ' * @param {string} appName',
            ' * @returns {string}',
            ' */',
            'if (!env || !appName) {',
            '    throw new Error("env and appName are required.");',
            '}',
            'var cleanEnv = String(env).replace(/^\\s+|\\s+$/g, "").toLowerCase();',
            'var cleanApp = String(appName).replace(/^\\s+|\\s+$/g, "").toLowerCase();',
            'return cleanEnv + ":" + cleanApp;'
        ].join('\n'),
        hint: 'Trim whitespace with .replace(/^\\s+|\\s+$/g, "") (ES5-safe!), call .toLowerCase(), and return cleanEnv + ":" + cleanApp.',
        verify: function (execRes) {
            return [
                {
                    label: 'Action returned "prod:app-01"',
                    passed: execRes.result === 'prod:app-01',
                    detail: 'Actual return value: ' + JSON.stringify(execRes.result)
                }
            ];
        }
    },
    {
        id: 'vcfa-abx-node-tagger',
        category: 'VCFA ABX',
        difficulty: 'Beginner',
        title: '5. Node.js ABX Action with Secrets & HTTP',
        kind: 'abx-node',
        summary: 'Write an exports.handler(context, inputs) ABX action that reads a secret and returns enriched customProperties.',
        concepts: [
            'VCFA ABX Node.js actions export async function(context, inputs) and run in modern Node.js (ES6+ allowed).',
            'context.getSecret(name) reads encrypted ABX action secrets safely.',
            'Return an object with updated properties (such as customProperties) so VCFA merges them back into the deployment.'
        ],
        pitfalls: [
            'Mutating inputs directly without returning the object may not persist changes in VCFA.',
            'Always handle null/missing customProperties defensively.'
        ],
        inputs: {
            resourceNames: ['web-01'],
            customProperties: { environment: 'staging' }
        },
        secrets: {
            cmdbKey: 'demo-key-42'
        },
        restRoutes: {
            'POST /api/cmdb/tags': { statusCode: 200, body: { tag: 'cmdb-42' } }
        },
        starterCode: [
            'exports.handler = async function (context, inputs) {',
            '    // TODO: Read secret "cmdbKey", POST /api/cmdb/tags with x-api-key header, and return updated customProperties.cmdbTag',
            '    return { customProperties: inputs.customProperties || {} };',
            '};'
        ].join('\n'),
        solutionCode: [
            'exports.handler = async function (context, inputs) {',
            '    const key = context.getSecret("cmdbKey");',
            '    const res = await context.request({',
            '        url: "/api/cmdb/tags",',
            '        method: "POST",',
            '        headers: { "x-api-key": key },',
            '        body: { names: inputs.resourceNames || [] }',
            '    });',
            '    return {',
            '        customProperties: Object.assign({}, inputs.customProperties || {}, {',
            '            cmdbTag: res.body && res.body.tag ? res.body.tag : "missing"',
            '        })',
            '    };',
            '};'
        ].join('\n'),
        hint: 'Use const key = context.getSecret("cmdbKey"); and await context.request({ url: "/api/cmdb/tags", method: "POST", headers: { "x-api-key": key } }).',
        verify: function (execRes) {
            return [
                {
                    label: 'Read secret cmdbKey via context.getSecret',
                    passed: (execRes.secretsAccessed || []).indexOf('cmdbKey') !== -1,
                    detail: 'Secrets accessed: ' + JSON.stringify(execRes.secretsAccessed)
                },
                {
                    label: 'Returned customProperties.cmdbTag === "cmdb-42"',
                    passed: Boolean(execRes.result && execRes.result.customProperties && execRes.result.customProperties.cmdbTag === 'cmdb-42'),
                    detail: 'Result: ' + JSON.stringify(execRes.result)
                }
            ];
        }
    },
    {
        id: 'vcfa-event-broker-guard',
        category: 'Event Broker',
        difficulty: 'Intermediate',
        title: '6. Event Broker Subscription & Criteria',
        kind: 'subscription',
        summary: 'Configure a blocking Event Broker subscription on compute.provision.pre that runs tag-vm.js when environment equals dev.',
        concepts: [
            'Subscriptions match an eventTopicId and optional criteria filter against event.data.*',
            'runnableType is "extensibility.abx" for ABX actions or "extensibility.vro" for vRO workflows.',
            'blocking: true pauses provisioning until the runnable succeeds or aborts.'
        ],
        pitfalls: [
            'Setting disabled: true or misspelling eventTopicId silently skips the subscription.',
            'Criteria errors evaluate safely to false, so test your criteria expression locally.'
        ],
        topicId: 'compute.provision.pre',
        inputs: {
            resourceNames: ['dev-vm-01'],
            customProperties: { environment: 'dev' }
        },
        restRoutes: {
            'POST /api/cmdb/tags': { statusCode: 200, body: { tag: 'dev-cmdb-99' } }
        },
        starterCode: JSON.stringify([
            {
                id: 'sub-lesson-1',
                name: 'Tag Dev VMs',
                eventTopicId: 'compute.provision.pre',
                type: 'RUNNABLE',
                runnableType: 'extensibility.abx',
                runnableId: 'tag-vm.js',
                blocking: true,
                priority: 10,
                criteria: "event.data.customProperties.environment == 'prod'",
                disabled: false
            }
        ], null, 2),
        solutionCode: JSON.stringify([
            {
                id: 'sub-lesson-1',
                name: 'Tag Dev VMs',
                eventTopicId: 'compute.provision.pre',
                type: 'RUNNABLE',
                runnableType: 'extensibility.abx',
                runnableId: 'tag-vm.js',
                blocking: true,
                priority: 10,
                criteria: "event.data.customProperties.environment == 'dev'",
                disabled: false
            }
        ], null, 2),
        hint: "Change the criteria check from 'prod' to 'dev' so the subscription triggers for dev events.",
        verify: function (execRes) {
            return [
                {
                    label: 'Subscription "Tag Dev VMs" matched and executed',
                    passed: (execRes.matchedSubscriptions || []).indexOf('Tag Dev VMs') !== -1,
                    detail: 'Matched: ' + JSON.stringify(execRes.matchedSubscriptions)
                },
                {
                    label: 'Event enriched customProperties.enrichedBy',
                    passed: Boolean(execRes.finalData && execRes.finalData.customProperties && execRes.finalData.customProperties.enrichedBy === 'abx-sample-tagger'),
                    detail: 'finalData: ' + JSON.stringify(execRes.finalData)
                }
            ];
        }
    },
    {
        id: 'vcfa-blueprint-yaml',
        category: 'Cloud Templates',
        difficulty: 'Beginner',
        title: '7. Fix Cloud Template YAML Bindings',
        kind: 'blueprint',
        summary: 'Repair undefined ${input.*} and ${resource.*} references in a VCFA Cloud Template so validation and dry-run resolution succeed.',
        concepts: [
            'Every ${input.X} expression must match a key declared under inputs.',
            'Every ${resource.R.*} expression must match a resource key declared under resources.',
            'Inputs support type, default, enum, minimum/maximum, and regex pattern constraints.'
        ],
        pitfalls: [
            'Typos inside ${input...} or ${resource...} only surface during provisioning unless validated early.'
        ],
        inputs: {
            vmName: 'app-01',
            cpuCount: 2
        },
        starterCode: [
            'formatVersion: 1',
            'inputs:',
            '  vmName:',
            '    type: string',
            '    default: app-01',
            '  cpuCount:',
            '    type: integer',
            '    minimum: 1',
            '    maximum: 8',
            '    default: 2',
            'resources:',
            '  Web_VM:',
            '    type: Cloud.vSphere.Machine',
            '    properties:',
            '      name: ${input.hostName}',
            '      cpuCount: ${input.cpuCount}',
            '      networks:',
            '        - network: ${resource.Missing_Net.id}',
            '  App_Net:',
            '    type: Cloud.Network',
            '    properties:',
            '      networkType: existing'
        ].join('\n'),
        solutionCode: [
            'formatVersion: 1',
            'inputs:',
            '  vmName:',
            '    type: string',
            '    default: app-01',
            '  cpuCount:',
            '    type: integer',
            '    minimum: 1',
            '    maximum: 8',
            '    default: 2',
            'resources:',
            '  Web_VM:',
            '    type: Cloud.vSphere.Machine',
            '    properties:',
            '      name: ${input.vmName}',
            '      cpuCount: ${input.cpuCount}',
            '      networks:',
            '        - network: ${resource.App_Net.id}',
            '  App_Net:',
            '    type: Cloud.Network',
            '    properties:',
            '      networkType: existing'
        ].join('\n'),
        hint: 'Point name to ${input.vmName} and network to ${resource.App_Net.id}.',
        verify: function (execRes) {
            return [
                {
                    label: 'Blueprint YAML and bindings valid',
                    passed: execRes.valid === true,
                    detail: 'Issues: ' + JSON.stringify(execRes.issues)
                },
                {
                    label: 'Web_VM.properties.name resolved to "app-01"',
                    passed: Boolean(execRes.resolvedResources && execRes.resolvedResources.Web_VM && execRes.resolvedResources.Web_VM.properties.name === 'app-01'),
                    detail: 'Resolved: ' + JSON.stringify(execRes.resolvedResources)
                }
            ];
        }
    }
];

function listLessons() {
    return LESSONS.map(function (lesson) {
        return {
            id: lesson.id,
            category: lesson.category,
            difficulty: lesson.difficulty,
            title: lesson.title,
            kind: lesson.kind,
            summary: lesson.summary
        };
    });
}

function getLesson(lessonId) {
    const lesson = LESSONS.find(function (l) { return l.id === lessonId; });
    if (!lesson) {
        return null;
    }
    return {
        id: lesson.id,
        category: lesson.category,
        difficulty: lesson.difficulty,
        title: lesson.title,
        kind: lesson.kind,
        summary: lesson.summary,
        concepts: lesson.concepts.slice(),
        pitfalls: lesson.pitfalls.slice(),
        inputs: lesson.inputs,
        outputs: lesson.outputs || {},
        secrets: lesson.secrets || {},
        topicId: lesson.topicId || null,
        restRoutes: lesson.restRoutes || {},
        starterCode: lesson.starterCode,
        solutionCode: lesson.solutionCode,
        hint: lesson.hint
    };
}

/**
 * Validates and runs user code against a lesson's assertions.
 */
async function checkLesson(lessonId, userCode, options) {
    const lesson = LESSONS.find(function (l) { return l.id === lessonId; });
    if (!lesson) {
        throw new Error("Unknown lesson '" + lessonId + "'.");
    }

    const opts = options || {};
    const projectRoot = opts.projectRoot || path.resolve(__dirname, '../..');
    const code = String(userCode !== undefined ? userCode : lesson.starterCode);

    if (lesson.kind === 'vro-workflow') {
        const val = await validateVroScript(code, { allowTopLevelReturn: false, offline: true });
        if (!val.valid) {
            return {
                lessonId: lesson.id,
                passed: false,
                checks: [{
                    label: 'ES5.1 & SDK Validation',
                    passed: false,
                    detail: val.issues.map(function (i) { return 'Line ' + i.line + ': ' + i.message; }).join(' | ')
                }],
                hint: lesson.hint,
                execution: null
            };
        }

        const restHost = createMockRestHost({ routes: lesson.restRoutes || {} });
        const execRes = runScriptCode(code, {
            inputs: lesson.inputs || {},
            outputs: lesson.outputs || {},
            restHost: restHost,
            actionsRoot: path.join(projectRoot, 'src/actions')
        });
        const checks = [
            { label: 'ES5.1 & SDK Validation', passed: true, detail: 'Valid ES5.1 Rhino script' }
        ].concat(lesson.verify(execRes));

        return {
            lessonId: lesson.id,
            passed: checks.every(function (c) { return c.passed; }),
            checks: checks,
            hint: lesson.hint,
            execution: {
                outputs: execRes.outputs,
                logs: execRes.logs,
                restCalls: execRes.restCalls,
                locks: execRes.locks
            }
        };
    }

    if (lesson.kind === 'vro-action') {
        const syntax = validateEs5(code, { allowTopLevelReturn: true });
        if (!syntax.valid) {
            return {
                lessonId: lesson.id,
                passed: false,
                checks: [{ label: 'ES5.1 Action Syntax', passed: false, detail: syntax.issues[0].message }],
                hint: lesson.hint,
                execution: null
            };
        }
        const params = [];
        const docMatch = code.match(/^\s*\/\*\*([\s\S]*?)\*\//);
        if (docMatch) {
            const rx = /@param\s+\{[^}]+\}\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/g;
            let m;
            while ((m = rx.exec(docMatch[1])) !== null) params.push(m[1]);
        }
        const captureRes = runScriptCode('__out = (function(' + params.join(', ') + ') {\n' + code + '\n}).apply(null, __lessonArgs);', {
            inputs: { __lessonArgs: (lesson.inputs && lesson.inputs.args) || [] },
            outputs: { __out: null }
        });
        const resultPayload = { result: captureRes.outputs.__out };
        const checks = [{ label: 'ES5.1 Action Syntax', passed: true, detail: 'Valid ES5.1 Action' }]
            .concat(lesson.verify(resultPayload));

        return {
            lessonId: lesson.id,
            passed: checks.every(function (c) { return c.passed; }),
            checks: checks,
            hint: lesson.hint,
            execution: resultPayload
        };
    }

    if (lesson.kind === 'abx-node' || lesson.kind === 'abx-python') {
        const execRes = await runAbxCode(code, {
            runtime: lesson.kind === 'abx-python' ? 'python' : 'nodejs',
            inputs: lesson.inputs || {},
            secrets: lesson.secrets || {},
            routes: lesson.restRoutes || {}
        });
        const checks = lesson.verify(execRes);
        return {
            lessonId: lesson.id,
            passed: checks.every(function (c) { return c.passed; }),
            checks: checks,
            hint: lesson.hint,
            execution: execRes
        };
    }

    if (lesson.kind === 'subscription') {
        const parsedSubs = JSON.parse(code);
        const execRes = await simulateEvent({
            topicId: lesson.topicId || 'compute.provision.pre',
            data: lesson.inputs || {},
            subscriptions: Array.isArray(parsedSubs) ? parsedSubs : [parsedSubs],
            projectRoot: projectRoot,
            restHost: createMockRestHost({ routes: lesson.restRoutes || {} })
        });
        const checks = lesson.verify(execRes);
        return {
            lessonId: lesson.id,
            passed: checks.every(function (c) { return c.passed; }),
            checks: checks,
            hint: lesson.hint,
            execution: execRes
        };
    }

    if (lesson.kind === 'blueprint') {
        const syntax = validateBlueprintYaml(code);
        const resolved = syntax.valid ? resolveBlueprint(code, lesson.inputs || {}) : syntax;
        const checks = lesson.verify(resolved);
        return {
            lessonId: lesson.id,
            passed: checks.every(function (c) { return c.passed; }),
            checks: checks,
            hint: lesson.hint,
            execution: resolved
        };
    }

    throw new Error("Unsupported lesson kind '" + lesson.kind + "'.");
}

module.exports = {
    LESSONS: LESSONS,
    listLessons: listLessons,
    getLesson: getLesson,
    checkLesson: checkLesson
};
