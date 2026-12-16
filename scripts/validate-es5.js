/**
 * CLI tool to verify all vRO Action and Workflow scripts comply with ES5.1 (Rhino),
 * with optional `--sdk` check against cached/live modernvroapi.in definitions.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { validateEs5, validateVroScript } = require('../src/validator/es5-validator');

const TARGET_DIRS = [
    { dir: path.resolve(__dirname, '../src/actions'), allowTopLevelReturn: true },
    { dir: path.resolve(__dirname, '../src/workflows'), allowTopLevelReturn: false }
];

function collectJsFiles(dirPath) {
    if (!fs.existsSync(dirPath)) {
        return [];
    }
    const collected = [];
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
            collected.push.apply(collected, collectJsFiles(fullPath));
        } else if (entry.isFile() && entry.name.endsWith('.js')) {
            collected.push(fullPath);
        }
    }
    return collected.sort();
}

async function main() {
    const checkSdk = process.argv.indexOf('--sdk') !== -1;
    const offline = process.argv.indexOf('--offline') !== -1;
    let hasFailures = false;
    let checkedCount = 0;

    for (let i = 0; i < TARGET_DIRS.length; i++) {
        const group = TARGET_DIRS[i];
        const files = collectJsFiles(group.dir);

        for (let f = 0; f < files.length; f++) {
            const filePath = files[f];
            const relPath = path.relative(path.resolve(__dirname, '..'), filePath);
            const source = fs.readFileSync(filePath, 'utf8');
            const result = checkSdk
                ? await validateVroScript(source, { allowTopLevelReturn: group.allowTopLevelReturn, offline: offline })
                : validateEs5(source, { allowTopLevelReturn: group.allowTopLevelReturn });

            checkedCount++;
            if (result.valid) {
                console.log('PASS  ' + relPath);
                if (result.warnings && result.warnings.length > 0) {
                    for (let w = 0; w < result.warnings.length; w++) {
                        const warn = result.warnings[w];
                        console.warn('      WARN Line ' + warn.line + ': ' + warn.message);
                    }
                }
            } else {
                hasFailures = true;
                console.error('FAIL  ' + relPath);
                for (let k = 0; k < result.issues.length; k++) {
                    const issue = result.issues[k];
                    console.error('      Line ' + issue.line + ': ' + issue.message);
                }
            }
        }
    }

    if (checkedCount === 0) {
        console.log('No vRO scripts found to validate.');
    } else if (hasFailures) {
        process.exit(1);
    } else {
        console.log('\nValidated ' + checkedCount + ' vRO script(s) for ES5.1/Rhino compatibility.');
    }
}

main();
