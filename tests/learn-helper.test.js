'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');

const { listLessons, getLesson, checkLesson } = require('../src/learn/lessons');
const { explainCode } = require('../src/learn/explainer');
const { createVroDevMcpServer } = require('../src/mcp/server');
const { createWorkbenchServer } = require('../src/ui/server');

const ROOT = path.resolve(__dirname, '..');

test('every built-in lesson fails starterCode and passes solutionCode', async function () {
    const lessons = listLessons();
    assert.equal(lessons.length, 7);

    for (let i = 0; i < lessons.length; i++) {
        const lesson = getLesson(lessons[i].id);
        assert.ok(lesson, 'Missing lesson ' + lessons[i].id);

        const starterRes = await checkLesson(lesson.id, lesson.starterCode, { projectRoot: ROOT });
        assert.equal(starterRes.passed, false, 'Expected starterCode to fail for ' + lesson.id);

        const solutionRes = await checkLesson(lesson.id, lesson.solutionCode, { projectRoot: ROOT });
        assert.equal(solutionRes.passed, true, 'Expected solutionCode to pass for ' + lesson.id + ': ' + JSON.stringify(solutionRes.checks));
    }
});

test('explainCode analyzes vRO workflows, ABX scripts, Blueprints, and Subscriptions', async function () {
    const wfSource = fs.readFileSync(path.join(ROOT, 'src/workflows/sample-rest-workflow.js'), 'utf8');
    const wfExplain = await explainCode(wfSource, 'vro-workflow', { offline: true });
    assert.equal(wfExplain.syntaxValid, true);
    assert.ok(wfExplain.parameters.some(function (p) { return p.name === 'restHost'; }));
    assert.ok(wfExplain.apiCalls.some(function (c) { return c.call === 'System.log()'; }));
    assert.ok(wfExplain.patterns.some(function (p) { return /try\/finally/i.test(p); }));

    const abxSource = fs.readFileSync(path.join(ROOT, 'src/abx/tag-vm.js'), 'utf8');
    const abxExplain = await explainCode(abxSource, 'abx-node', { offline: true });
    assert.equal(abxExplain.syntaxValid, true);
    assert.ok(abxExplain.patterns.some(function (p) { return p.indexOf('cmdbApiKey') !== -1; }));

    const bpSource = fs.readFileSync(path.join(ROOT, 'src/blueprints/sample-vm.yaml'), 'utf8');
    const bpExplain = await explainCode(bpSource, 'blueprint', { offline: true });
    assert.equal(bpExplain.syntaxValid, true);
    assert.equal(bpExplain.parameters.length, 3);

    const subSource = fs.readFileSync(path.join(ROOT, 'src/subscriptions/sample-subscriptions.json'), 'utf8');
    const subExplain = await explainCode(subSource, 'subscription', { offline: true });
    assert.equal(subExplain.syntaxValid, true);
    assert.equal(subExplain.patterns.length, 2);
});

test('MCP server exposes learn_list_lessons, learn_check_lesson, and learn_explain_code', async function () {
    const localMcp = createVroDevMcpServer({ projectRoot: ROOT, offline: true });
    const [clientTx, serverTx] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'learn-test', version: '1.0.0' }, { capabilities: {} });

    await Promise.all([localMcp.server.connect(serverTx), client.connect(clientTx)]);

    try {
        const listRes = await client.callTool({ name: 'learn_list_lessons', arguments: {} });
        assert.equal(listRes.structuredContent.lessons.length, 7);

        const lessonData = await client.callTool({
            name: 'learn_get_lesson',
            arguments: { lessonId: 'vro-es5-rhino-basics' }
        });
        const checkRes = await client.callTool({
            name: 'learn_check_lesson',
            arguments: {
                lessonId: 'vro-es5-rhino-basics',
                code: lessonData.structuredContent.lesson.solutionCode
            }
        });
        assert.equal(checkRes.structuredContent.passed, true);

        const explainRes = await client.callTool({
            name: 'learn_explain_code',
            arguments: { code: 'System.log("hello");', kind: 'vro-workflow', offline: true }
        });
        assert.equal(explainRes.structuredContent.syntaxValid, true);
        assert.equal(explainRes.structuredContent.apiCalls[0].className, 'System');
    } finally {
        await client.close();
        await localMcp.bridge.disconnectAll();
    }
});

test('Web Workbench HTTP API serves /api/learn/* endpoints', async function () {
    const workbench = createWorkbenchServer({ projectRoot: ROOT, port: 0, offline: true });
    const info = await workbench.start();

    try {
        const listRes = await fetch(info.url + '/api/learn/lessons');
        assert.equal(listRes.status, 200);
        const listJson = await listRes.json();
        assert.equal(listJson.lessons.length, 7);

        const lessonRes = await fetch(info.url + '/api/learn/lesson?id=vcfa-blueprint-yaml');
        const lessonJson = await lessonRes.json();

        const checkRes = await fetch(info.url + '/api/learn/check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ lessonId: 'vcfa-blueprint-yaml', code: lessonJson.lesson.solutionCode })
        });
        assert.equal((await checkRes.json()).passed, true);

        const expRes = await fetch(info.url + '/api/learn/explain', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind: 'vro-workflow', code: 'System.warn("check");' })
        });
        const expJson = await expRes.json();
        assert.equal(expJson.apiCalls[0].methodName, 'warn');
    } finally {
        await workbench.stop();
    }
});
