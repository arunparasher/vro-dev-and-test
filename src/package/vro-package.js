/**
 * vRO `.package` archive inspector, unpacker, and builder using `jszip`.
 * Supports Workflow, ScriptModule (Action), ConfigurationElement, and ResourceElement artifacts.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

function escapeXml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function unescapeXml(str) {
    return String(str || '')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&');
}

function deterministicUuid(seed) {
    const hash = crypto.createHash('sha1').update(String(seed)).digest('hex');
    return [
        hash.slice(0, 8),
        hash.slice(8, 12),
        '4' + hash.slice(13, 16),
        '8' + hash.slice(17, 20),
        hash.slice(20, 32)
    ].join('-');
}

/**
 * Extracts `<entry key="...">...</entry>` pairs from vRO Java properties XML.
 */
function parseEntriesXml(xml) {
    const out = {};
    const regex = /<entry\s+key="([^"]+)">([\s\S]*?)<\/entry>/g;
    let match;
    while ((match = regex.exec(String(xml || ''))) !== null) {
        out[match[1]] = unescapeXml(match[2].trim());
    }
    return out;
}

/**
 * Extracts `<category name="...">` entries from `categories` XML.
 */
function parseCategoriesXml(xml) {
    const cats = [];
    const regex = /<category\s+name="([^"]+)"/g;
    let match;
    while ((match = regex.exec(String(xml || ''))) !== null) {
        cats.push(unescapeXml(match[1]));
    }
    return cats;
}

function extractCdataOrText(block) {
    const cdata = block.match(/<!\[CDATA\[([\s\S]*?)\]\]>/);
    if (cdata) {
        return cdata[1];
    }
    return unescapeXml(block);
}

/**
 * Parses a vRO Workflow `data` XML document into metadata, params, schema items, and scripts.
 */
function parseWorkflowXml(xml) {
    const text = String(xml || '');
    const displayNameMatch = text.match(/<display-name>([\s\S]*?)<\/display-name>/);
    const descMatch = text.match(/<description>([\s\S]*?)<\/description>/);
    const items = [];
    const itemRegex = /<workflow-item\b([^>]*)>([\s\S]*?)<\/workflow-item>/g;
    let itemMatch;

    while ((itemMatch = itemRegex.exec(text)) !== null) {
        const attrs = itemMatch[1];
        const body = itemMatch[2];
        const nameAttr = attrs.match(/\bname="([^"]+)"/);
        const typeAttr = attrs.match(/\btype="([^"]+)"/);
        const outAttr = attrs.match(/\bout-name="([^"]+)"/);
        const displayMatch = body.match(/<display-name>([\s\S]*?)<\/display-name>/);
        const scriptMatch = body.match(/<script[^>]*>([\s\S]*?)<\/script>/);

        items.push({
            id: nameAttr ? nameAttr[1] : '',
            type: typeAttr ? typeAttr[1] : 'task',
            outName: outAttr ? outAttr[1] : null,
            displayName: displayMatch ? unescapeXml(displayMatch[1].trim()) : (nameAttr ? nameAttr[1] : ''),
            script: scriptMatch ? extractCdataOrText(scriptMatch[1]).trim() : ''
        });
    }

    const inputs = [];
    const inputBlock = text.match(/<input>([\s\S]*?)<\/input>/);
    if (inputBlock) {
        const paramRegex = /<param\s+name="([^"]+)"\s+type="([^"]+)"/g;
        let pm;
        while ((pm = paramRegex.exec(inputBlock[1])) !== null) {
            inputs.push({ name: pm[1], type: pm[2] });
        }
    }

    const outputs = [];
    const outputBlock = text.match(/<output>([\s\S]*?)<\/output>/);
    if (outputBlock) {
        const paramRegex = /<param\s+name="([^"]+)"\s+type="([^"]+)"/g;
        let pm;
        while ((pm = paramRegex.exec(outputBlock[1])) !== null) {
            outputs.push({ name: pm[1], type: pm[2] });
        }
    }

    return {
        displayName: displayNameMatch ? extractCdataOrText(displayNameMatch[1]).trim() : '',
        description: descMatch ? extractCdataOrText(descMatch[1]).trim() : '',
        inputs: inputs,
        outputs: outputs,
        items: items
    };
}

/**
 * Parses a vRO ScriptModule (Action) `data` XML document.
 */
function parseActionXml(xml) {
    const text = String(xml || '');
    const nameMatch = text.match(/<dunes-script-module[^>]*\bname="([^"]+)"/);
    const resultTypeMatch = text.match(/\bresult-type="([^"]+)"/);
    const versionMatch = text.match(/\bversion="([^"]+)"/);
    const scriptMatch = text.match(/<script[^>]*>([\s\S]*?)<\/script>/);
    const params = [];
    const paramRegex = /<param\s+n="([^"]+)"\s+t="([^"]+)"/g;
    let pm;
    while ((pm = paramRegex.exec(text)) !== null) {
        params.push({ name: pm[1], type: pm[2] });
    }

    return {
        name: nameMatch ? unescapeXml(nameMatch[1]) : '',
        resultType: resultTypeMatch ? resultTypeMatch[1] : 'Any',
        version: versionMatch ? versionMatch[1] : '1.0.0',
        params: params,
        script: scriptMatch ? extractCdataOrText(scriptMatch[1]).trim() : ''
    };
}

/**
 * Parses a vRO ConfigurationElement `data` XML document.
 */
function parseConfigElementXml(xml) {
    const text = String(xml || '');
    const atts = [];
    const attRegex = /<att\s+name="([^"]+)"\s+type="([^"]+)"[^>]*>([\s\S]*?)<\/att>/g;
    let am;
    while ((am = attRegex.exec(text)) !== null) {
        const type = am[2];
        const valueMatch = am[3].match(/<value[^>]*>([\s\S]*?)<\/value>/);
        const isSecret = /SecureString/i.test(type);
        atts.push({
            name: am[1],
            type: type,
            value: isSecret ? '•••••• (encrypted)' : (valueMatch ? extractCdataOrText(valueMatch[1]).trim() : '')
        });
    }
    return { attributes: atts };
}

/**
 * Inspects a `.package` file path or Buffer and returns structured elements and cross-references.
 */
async function inspectPackage(input) {
    const buffer = Buffer.isBuffer(input) ? input : fs.readFileSync(path.resolve(input));
    const zip = await JSZip.loadAsync(buffer);

    const metaFile = zip.file('dunes-meta-inf');
    const metaEntries = metaFile ? parseEntriesXml(await metaFile.async('string')) : {};

    const elementIds = new Set();
    zip.forEach(function (relPath) {
        const m = relPath.match(/^elements\/([^/]+)\//);
        if (m) {
            elementIds.add(m[1]);
        }
    });

    const workflows = [];
    const actions = [];
    const configurations = [];
    const resources = [];

    for (const id of Array.from(elementIds).sort()) {
        const infoFile = zip.file('elements/' + id + '/info');
        const catFile = zip.file('elements/' + id + '/categories');
        const dataFile = zip.file('elements/' + id + '/data');

        const info = infoFile ? parseEntriesXml(await infoFile.async('string')) : {};
        const categories = catFile ? parseCategoriesXml(await catFile.async('string')) : [];
        const rawData = dataFile ? await dataFile.async('string') : '';
        const elemType = info.type || 'Unknown';

        if (elemType === 'Workflow') {
            const parsedWf = parseWorkflowXml(rawData);
            workflows.push({
                id: info.id || id,
                name: info.name || parsedWf.displayName || id,
                version: info.version || '1.0.0',
                categories: categories,
                folder: categories.join('/'),
                description: parsedWf.description,
                inputs: parsedWf.inputs,
                outputs: parsedWf.outputs,
                items: parsedWf.items,
                usesActions: []
            });
        } else if (elemType === 'ScriptModule') {
            const parsedAct = parseActionXml(rawData);
            const moduleName = categories.join('.');
            actions.push({
                id: info.id || id,
                name: info.name || parsedAct.name || id,
                module: moduleName,
                fqn: moduleName ? moduleName + '.' + (info.name || parsedAct.name) : (info.name || parsedAct.name),
                version: info.version || parsedAct.version || '1.0.0',
                params: parsedAct.params,
                resultType: parsedAct.resultType,
                script: parsedAct.script,
                usedBy: []
            });
        } else if (elemType === 'ConfigurationElement') {
            const parsedCfg = parseConfigElementXml(rawData);
            configurations.push({
                id: info.id || id,
                name: info.name || id,
                version: info.version || '1.0.0',
                folder: categories.join('/'),
                attributes: parsedCfg.attributes
            });
        } else {
            const sizeBytes = dataFile ? (await dataFile.async('nodebuffer')).length : 0;
            resources.push({
                id: info.id || id,
                name: info.name || id,
                type: elemType,
                mimeType: info.mimetype || 'application/octet-stream',
                folder: categories.join('/'),
                sizeBytes: sizeBytes,
                preview: rawData.slice(0, 2000)
            });
        }
    }

    // Build bidirectional workflow <-> action cross-references
    workflows.forEach(function (wf) {
        const allCode = wf.items.map(function (it) { return it.script || ''; }).join('\n');
        actions.forEach(function (act) {
            if (act.module && allCode.indexOf(act.module) !== -1 && allCode.indexOf(act.name) !== -1) {
                wf.usesActions.push(act.fqn);
                act.usedBy.push(wf.name);
            }
        });
    });

    return {
        metadata: {
            name: metaEntries['pkg-name'] || metaEntries.name || 'vro-package',
            id: metaEntries['pkg-id'] || '',
            description: metaEntries['pkg-description'] || '',
            version: metaEntries['pkg-version'] || '1.0.0'
        },
        counts: {
            workflows: workflows.length,
            actions: actions.length,
            configurations: configurations.length,
            resources: resources.length
        },
        workflows: workflows,
        actions: actions,
        configurations: configurations,
        resources: resources
    };
}

/**
 * Sanitizes filenames safely for local extraction.
 */
function safeSegment(name) {
    return String(name || 'item').replace(/[^a-zA-Z0-9._-]+/g, '-');
}

/**
 * Unpacks a `.package` archive into structured local folders (`workflows/`, `actions/`, `configurations/`, `resources/`).
 */
async function unpackPackage(packagePath, targetDir) {
    const inspected = await inspectPackage(packagePath);
    const outRoot = path.resolve(targetDir);
    fs.mkdirSync(outRoot, { recursive: true });

    const written = [];

    inspected.workflows.forEach(function (wf) {
        const wfDir = path.join(outRoot, 'workflows');
        fs.mkdirSync(wfDir, { recursive: true });
        const baseName = safeSegment(wf.name);
        const taskScripts = wf.items
            .filter(function (it) { return Boolean(it.script); })
            .map(function (it) { return '// --- Step: ' + it.displayName + ' (' + it.id + ') ---\n' + it.script; });

        if (taskScripts.length > 0) {
            const scriptFile = path.join(wfDir, baseName + '.js');
            fs.writeFileSync(scriptFile, taskScripts.join('\n\n') + '\n', 'utf8');
            written.push(scriptFile);
        }

        const metaFile = path.join(wfDir, baseName + '.workflow.json');
        fs.writeFileSync(metaFile, JSON.stringify(wf, null, 2), 'utf8');
        written.push(metaFile);
    });

    inspected.actions.forEach(function (act) {
        const modName = act.module || 'default';
        const actDir = path.join(outRoot, 'actions', modName);
        fs.mkdirSync(actDir, { recursive: true });
        const actFile = path.join(actDir, safeSegment(act.name) + '.js');
        const header = act.params.length > 0
            ? '/**\n' + act.params.map(function (p) { return ' * @param {' + p.type + '} ' + p.name; }).join('\n') + '\n */\n'
            : '';
        fs.writeFileSync(actFile, header + act.script + '\n', 'utf8');
        written.push(actFile);
    });

    inspected.configurations.forEach(function (cfg) {
        const cfgDir = path.join(outRoot, 'configurations');
        fs.mkdirSync(cfgDir, { recursive: true });
        const cfgFile = path.join(cfgDir, safeSegment(cfg.name) + '.json');
        fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2), 'utf8');
        written.push(cfgFile);
    });

    const manifestPath = path.join(outRoot, 'vro-package.manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify(inspected.metadata, null, 2), 'utf8');
    written.push(manifestPath);

    return {
        metadata: inspected.metadata,
        counts: inspected.counts,
        writtenFiles: written
    };
}

/**
 * Extracts leading JSDoc `@param {type} name` lines from an action file.
 */
function parseActionParamsFromSource(source) {
    const params = [];
    const docMatch = source.match(/^\s*\/\*\*([\s\S]*?)\*\//);
    if (!docMatch) {
        return params;
    }
    const regex = /@param\s+\{([^}]+)\}\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/g;
    let m;
    while ((m = regex.exec(docMatch[1])) !== null) {
        params.push({ type: m[1], name: m[2] });
    }
    return params;
}

/**
 * Builds a valid vRO `.package` zip buffer from explicit artifact descriptors
 * or by scanning a local project `src/` directory (`workflows/`, `actions/`).
 *
 * @param {Object} options
 * @param {string} [options.name='com.example.vro-dev']
 * @param {string} [options.description='Built by vro-dev-and-test']
 * @param {string} [options.version='1.0.0']
 * @param {string} [options.srcDir] - Optional directory containing `workflows/` and `actions/`.
 * @param {Array} [options.workflows]
 * @param {Array} [options.actions]
 * @param {Array} [options.configurations]
 * @param {string} [options.outputPath] - Optional file path to write the `.package` archive.
 * @returns {Promise<{ buffer: Buffer, outputPath: string|null, counts: Object }>}
 */
async function packPackage(options) {
    const opts = options || {};
    const pkgName = opts.name || 'com.example.vro-dev';
    const pkgId = deterministicUuid('pkg:' + pkgName);
    const zip = new JSZip();

    zip.file(
        'dunes-meta-inf',
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n' +
        '<!DOCTYPE properties SYSTEM "http://java.sun.com/dtd/properties.dtd">\n' +
        '<properties>\n' +
        '  <entry key="pkg-name">' + escapeXml(pkgName) + '</entry>\n' +
        '  <entry key="pkg-id">' + pkgId + '</entry>\n' +
        '  <entry key="pkg-description">' + escapeXml(opts.description || 'Built by vro-dev-and-test') + '</entry>\n' +
        '  <entry key="pkg-version">' + escapeXml(opts.version || '1.0.0') + '</entry>\n' +
        '</properties>\n'
    );

    const workflows = (opts.workflows || []).slice();
    const actions = (opts.actions || []).slice();
    const configurations = (opts.configurations || []).slice();

    if (opts.srcDir) {
        const wfRoot = path.join(opts.srcDir, 'workflows');
        if (fs.existsSync(wfRoot)) {
            fs.readdirSync(wfRoot).filter(function (f) { return f.endsWith('.js'); }).sort().forEach(function (file) {
                const base = path.basename(file, '.js');
                const script = fs.readFileSync(path.join(wfRoot, file), 'utf8');
                workflows.push({ name: base, script: script, folder: 'vro-dev-and-test' });
            });
        }
        const actRoot = path.join(opts.srcDir, 'actions');
        if (fs.existsSync(actRoot)) {
            fs.readdirSync(actRoot, { withFileTypes: true }).forEach(function (modEntry) {
                if (!modEntry.isDirectory()) {
                    return;
                }
                const modDir = path.join(actRoot, modEntry.name);
                fs.readdirSync(modDir).filter(function (f) { return f.endsWith('.js'); }).sort().forEach(function (file) {
                    const name = path.basename(file, '.js');
                    const script = fs.readFileSync(path.join(modDir, file), 'utf8');
                    actions.push({
                        name: name,
                        module: modEntry.name,
                        params: parseActionParamsFromSource(script),
                        script: script
                    });
                });
            });
        }
    }

    function writeElementInfo(id, type, name, version) {
        zip.file(
            'elements/' + id + '/info',
            '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n' +
            '<!DOCTYPE properties SYSTEM "http://java.sun.com/dtd/properties.dtd">\n' +
            '<properties>\n' +
            '  <entry key="type">' + escapeXml(type) + '</entry>\n' +
            '  <entry key="id">' + id + '</entry>\n' +
            '  <entry key="name">' + escapeXml(name) + '</entry>\n' +
            '  <entry key="version">' + escapeXml(version || '1.0.0') + '</entry>\n' +
            '</properties>\n'
        );
    }

    function writeCategories(id, parts) {
        const xmlCats = parts.filter(Boolean).map(function (c) {
            return '  <category name="' + escapeXml(c) + '"/>';
        }).join('\n');
        zip.file('elements/' + id + '/categories', '<categories>\n' + xmlCats + '\n</categories>\n');
    }

    workflows.forEach(function (wf) {
        const id = wf.id || deterministicUuid('wf:' + wf.name);
        writeElementInfo(id, 'Workflow', wf.name, wf.version);
        writeCategories(id, (wf.folder || 'vro-dev-and-test').split('/'));
        const safeScript = String(wf.script || '').replace(/\]\]>/g, ']]]]><![CDATA[>');
        zip.file(
            'elements/' + id + '/data',
            '<?xml version="1.0" encoding="UTF-8"?>\n' +
            '<workflow xmlns="http://vmware.com/vco/workflow" root-name="item1" object-name="workflow:name=generic" id="' + id + '" version="' + escapeXml(wf.version || '1.0.0') + '" api-version="6.0.0">\n' +
            '  <display-name><![CDATA[' + wf.name + ']]></display-name>\n' +
            '  <description><![CDATA[' + (wf.description || '') + ']]></description>\n' +
            '  <workflow-item name="item1" out-name="item0" type="task">\n' +
            '    <display-name><![CDATA[Scriptable task]]></display-name>\n' +
            '    <script encoded="false"><![CDATA[' + safeScript + ']]></script>\n' +
            '  </workflow-item>\n' +
            '  <workflow-item name="item0" type="end" end-mode="0"/>\n' +
            '</workflow>\n'
        );
    });

    actions.forEach(function (act) {
        const mod = act.module || 'com.example.common';
        const id = act.id || deterministicUuid('act:' + mod + '.' + act.name);
        writeElementInfo(id, 'ScriptModule', act.name, act.version);
        writeCategories(id, mod.split('.'));
        const paramsXml = (act.params || []).map(function (p) {
            return '  <param n="' + escapeXml(p.name) + '" t="' + escapeXml(p.type) + '"/>';
        }).join('\n');
        const safeScript = String(act.script || '').replace(/\]\]>/g, ']]]]><![CDATA[>');
        zip.file(
            'elements/' + id + '/data',
            '<?xml version="1.0" encoding="UTF-8"?>\n' +
            '<dunes-script-module name="' + escapeXml(act.name) + '" result-type="' + escapeXml(act.resultType || 'Any') + '" api-version="6.0.0" id="' + id + '" version="' + escapeXml(act.version || '1.0.0') + '">\n' +
            (paramsXml ? paramsXml + '\n' : '') +
            '  <script encoded="false"><![CDATA[' + safeScript + ']]></script>\n' +
            '</dunes-script-module>\n'
        );
    });

    configurations.forEach(function (cfg) {
        const id = cfg.id || deterministicUuid('cfg:' + cfg.name);
        writeElementInfo(id, 'ConfigurationElement', cfg.name, cfg.version);
        writeCategories(id, (cfg.folder || 'vro-dev-and-test').split('/'));
        const attsXml = (cfg.attributes || []).map(function (att) {
            return '    <att name="' + escapeXml(att.name) + '" type="' + escapeXml(att.type || 'string') + '"><value encoded="n"><![CDATA[' + String(att.value || '') + ']]></value></att>';
        }).join('\n');
        zip.file(
            'elements/' + id + '/data',
            '<?xml version="1.0" encoding="UTF-8"?>\n<config-element id="' + id + '" version="' + escapeXml(cfg.version || '1.0.0') + '">\n  <display-name><![CDATA[' + cfg.name + ']]></display-name>\n  <atts>\n' + attsXml + '\n  </atts>\n</config-element>\n'
        );
    });

    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    let savedPath = null;
    if (opts.outputPath) {
        savedPath = path.resolve(opts.outputPath);
        fs.mkdirSync(path.dirname(savedPath), { recursive: true });
        fs.writeFileSync(savedPath, buffer);
    }

    return {
        buffer: buffer,
        outputPath: savedPath,
        counts: {
            workflows: workflows.length,
            actions: actions.length,
            configurations: configurations.length
        }
    };
}

module.exports = {
    inspectPackage: inspectPackage,
    unpackPackage: unpackPackage,
    packPackage: packPackage
};
