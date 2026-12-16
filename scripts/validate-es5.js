/**
 * CLI tool to verify all vRO Action and Workflow scripts comply with ES5.1 (Rhino).
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { validateEs5 } = require('../src/validator/es5-validator');

const TARGET_DIRS = [
    { dir: path.resolve(__dirname, '../src/actions'), allowTopLevelReturn: true },
    { dir: path.resolve(__dirname, '../src/workflows'), allowTopLevelReturn: false }
];

/**
 * Recursively collects all `.js` files under a directory.
 */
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

let hasFailures = false;
let checkedCount = 0;

for (let i = 0; i < TARGET_DIRS.length; i++) {
    const group = TARGET_DIRS[i];
    const files = collectJsFiles(group.dir);

    for (let f = 0; f < files.length; f++) {
        const filePath = files[f];
        const relPath = path.relative(path.resolve(__dirname, '..'), filePath);
        const source = fs.readFileSync(filePath, 'utf8');
        const result = validateEs5(source, {
            allowTopLevelReturn: group.allowTopLevelReturn,
            filename: relPath
        });

        checkedCount++;
        if (result.valid) {
            console.log('PASS  ' + relPath);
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
