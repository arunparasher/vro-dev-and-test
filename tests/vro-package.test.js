'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { packPackage, inspectPackage, unpackPackage } = require('../src/package/vro-package');

const ROOT = path.resolve(__dirname, '..');

test('packPackage, inspectPackage, and unpackPackage round-trip vRO artifacts cleanly', async function () {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vro-pkg-test-'));
    const pkgPath = path.join(tmpDir, 'test-bundle.package');

    try {
        const packed = await packPackage({
            name: 'com.example.test-bundle',
            version: '1.2.3',
            srcDir: path.join(ROOT, 'src'),
            configurations: [
                {
                    name: 'API-Settings',
                    folder: 'vro-dev-and-test',
                    attributes: [
                        { name: 'baseUrl', type: 'string', value: 'https://api.lab.local' },
                        { name: 'apiSecret', type: 'SecureString', value: 'TOPSECRET' }
                    ]
                }
            ],
            outputPath: pkgPath
        });

        assert.ok(fs.existsSync(pkgPath));
        assert.ok(packed.counts.workflows >= 1);
        assert.ok(packed.counts.actions >= 2);

        const inspected = await inspectPackage(pkgPath);
        assert.equal(inspected.metadata.name, 'com.example.test-bundle');
        assert.equal(inspected.configurations.length, 1);
        assert.equal(inspected.configurations[0].attributes[1].value, '•••••• (encrypted)');

        const wf = inspected.workflows.find(function (w) { return w.name === 'sample-rest-workflow'; });
        assert.ok(wf);
        assert.ok(wf.usesActions.indexOf('com.example.common.encodeBasicAuth') !== -1);

        const extractedDir = path.join(tmpDir, 'unpacked');
        const unpacked = await unpackPackage(pkgPath, extractedDir);
        assert.ok(unpacked.writtenFiles.some(function (f) { return f.endsWith('sample-rest-workflow.js'); }));
        assert.ok(fs.existsSync(path.join(extractedDir, 'actions/com.example.common/encodeBasicAuth.js')));
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
