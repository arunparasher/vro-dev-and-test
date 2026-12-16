/**
 * Shared workspace file enumeration and path-safety helpers used by both
 * the Web Workbench HTTP server and the MCP server.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const WORKSPACE_GROUPS = [
    { key: 'workflows', label: 'Workflows', dir: 'src/workflows', kind: 'vro-workflow' },
    { key: 'actions', label: 'Actions', dir: 'src/actions', kind: 'vro-action' },
    { key: 'abx', label: 'ABX Actions', dir: 'src/abx', kind: 'abx' },
    { key: 'blueprints', label: 'Blueprints', dir: 'src/blueprints', kind: 'blueprint' },
    { key: 'subscriptions', label: 'Subscriptions', dir: 'src/subscriptions', kind: 'subscription' },
    { key: 'tests', label: 'Tests', dir: 'tests', kind: 'test' }
];

function safeResolveUnder(baseDir, relPath) {
    const resolvedBase = path.resolve(baseDir);
    const resolvedTarget = path.resolve(resolvedBase, String(relPath || ''));
    if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
        throw new Error('Path traversal outside workspace root is not permitted.');
    }
    return resolvedTarget;
}

function detectFileKind(relPath) {
    const normalized = String(relPath || '').replace(/\\/g, '/');
    if (normalized.startsWith('src/workflows/')) return 'vro-workflow';
    if (normalized.startsWith('src/actions/')) return 'vro-action';
    if (normalized.startsWith('src/abx/')) return normalized.endsWith('.py') ? 'abx-python' : 'abx-node';
    if (normalized.startsWith('src/blueprints/')) return 'blueprint';
    if (normalized.startsWith('src/subscriptions/')) return 'subscription';
    if (normalized.startsWith('tests/')) return 'test';
    return 'text';
}

function collectFilesRecursive(dirPath, rootDir) {
    if (!fs.existsSync(dirPath)) {
        return [];
    }
    const items = [];
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const full = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
            items.push.apply(items, collectFilesRecursive(full, rootDir));
        } else if (entry.isFile()) {
            items.push({
                name: entry.name,
                path: path.relative(rootDir, full).split(path.sep).join('/')
            });
        }
    }
    return items.sort(function (a, b) { return a.path.localeCompare(b.path); });
}

function listWorkspaceGroups(projectRoot) {
    return WORKSPACE_GROUPS.map(function (g) {
        return {
            key: g.key,
            label: g.label,
            kind: g.kind,
            files: collectFilesRecursive(path.join(projectRoot, g.dir), projectRoot)
        };
    });
}

module.exports = {
    WORKSPACE_GROUPS: WORKSPACE_GROUPS,
    safeResolveUnder: safeResolveUnder,
    detectFileKind: detectFileKind,
    listWorkspaceGroups: listWorkspaceGroups
};
