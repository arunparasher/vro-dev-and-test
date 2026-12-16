(function () {
  'use strict';

  var state = {
    activePath: null,
    activeKind: 'text',
    topics: {},
    activeLesson: null
  };

  var el = {
    fileTree: document.getElementById('fileTree'),
    activePath: document.getElementById('activePath'),
    activeKind: document.getElementById('activeKind'),
    codeEditor: document.getElementById('codeEditor'),
    lineGutter: document.getElementById('lineGutter'),
    cursorPos: document.getElementById('cursorPos'),
    diagnosticsList: document.getElementById('diagnosticsList'),
    inputsJson: document.getElementById('inputsJson'),
    routesJson: document.getElementById('routesJson'),
    runOutput: document.getElementById('runOutput'),
    abxRuntimeGroup: document.getElementById('abxRuntimeGroup'),
    abxRuntime: document.getElementById('abxRuntime'),
    topicGroup: document.getElementById('topicGroup'),
    eventTopicSelect: document.getElementById('eventTopicSelect'),
    routesGroup: document.getElementById('routesGroup'),
    inputsLabel: document.getElementById('inputsLabel'),
    sdkSearchInput: document.getElementById('sdkSearchInput'),
    sdkResults: document.getElementById('sdkResults'),
    pkgUpload: document.getElementById('pkgUpload'),
    pkgSummary: document.getElementById('pkgSummary'),
    mcpServersList: document.getElementById('mcpServersList'),
    mcpServerName: document.getElementById('mcpServerName'),
    mcpToolName: document.getElementById('mcpToolName'),
    mcpArgsJson: document.getElementById('mcpArgsJson'),
    mcpOutput: document.getElementById('mcpOutput'),
    lessonSelect: document.getElementById('lessonSelect'),
    lessonCard: document.getElementById('lessonCard'),
    lessonCheckResult: document.getElementById('lessonCheckResult'),
    explainResult: document.getElementById('explainResult')
  };

  async function api(url, opts) {
    var res = await fetch(url, opts);
    var data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || ('HTTP ' + res.status));
    }
    return data;
  }

  function updateGutter() {
    var lines = el.codeEditor.value.split('\n').length;
    var nums = [];
    for (var i = 1; i <= lines; i++) nums.push(i);
    el.lineGutter.textContent = nums.join('\n');
    el.lineGutter.scrollTop = el.codeEditor.scrollTop;
  }

  function updateCursor() {
    var pos = el.codeEditor.selectionStart || 0;
    var slice = el.codeEditor.value.slice(0, pos).split('\n');
    el.cursorPos.textContent = 'Ln ' + slice.length + ', Col ' + (slice[slice.length - 1].length + 1);
  }

  function setActivePanelMode(kind) {
    el.abxRuntimeGroup.hidden = !(kind === 'abx-node' || kind === 'abx-python');
    el.topicGroup.hidden = kind !== 'subscription';
    el.routesGroup.hidden = kind === 'blueprint';
    if (kind === 'abx-python') el.abxRuntime.value = 'python';
    if (kind === 'abx-node') el.abxRuntime.value = 'nodejs';
    el.inputsLabel.textContent = kind === 'subscription' ? 'Event Data Overrides JSON' : 'Inputs JSON';
  }

  function applyDefaultInputsFor(path, kind) {
    if (path === 'src/workflows/sample-rest-workflow.js') {
      el.inputsJson.value = JSON.stringify({ username: 'admin', password: 'secret', resourceName: 'app-vm-01' }, null, 2);
      el.routesJson.value = JSON.stringify({
        'POST /v1/auth/login': { statusCode: 200, headers: { 'x-vro-session': 'tok-123' }, body: { token: 'tok-123' } },
        'GET /v1/resources': { statusCode: 200, body: [{ id: 'res-101', name: 'app-vm-01', status: 'active' }] },
        'DELETE /v1/auth/logout': { statusCode: 204, body: '' }
      }, null, 2);
    } else if (kind === 'abx-node' || kind === 'abx-python') {
      el.inputsJson.value = JSON.stringify({
        resourceNames: ['app-vm-01'],
        customProperties: { environment: 'dev' }
      }, null, 2);
      el.routesJson.value = JSON.stringify({
        'POST /api/cmdb/tags': { statusCode: 200, body: { tag: 'cmdb-dev-01' } }
      }, null, 2);
    } else if (kind === 'blueprint') {
      el.inputsJson.value = JSON.stringify({ vmName: 'web-01', environment: 'staging', cpuCount: 4 }, null, 2);
    } else if (kind === 'subscription') {
      el.inputsJson.value = JSON.stringify({ resourceNames: ['dev-vm-01'], customProperties: { environment: 'dev' } }, null, 2);
    }
  }

  function renderDiagnostics(res) {
    el.diagnosticsList.innerHTML = '';
    var issues = res.issues || [];
    var warnings = res.warnings || [];
    if (issues.length === 0 && warnings.length === 0) {
      var li = document.createElement('li');
      li.className = 'diag-ok';
      li.textContent = 'PASS — No validation issues found.';
      el.diagnosticsList.appendChild(li);
      return;
    }
    issues.forEach(function (iss) {
      var li = document.createElement('li');
      li.className = 'diag-err';
      li.textContent = '[ERROR ' + (iss.line ? 'Line ' + iss.line : iss.path || '') + '] ' + iss.message;
      li.onclick = function () { jumpToLine(iss.line || 1); };
      el.diagnosticsList.appendChild(li);
    });
    warnings.forEach(function (w) {
      var li = document.createElement('li');
      li.className = 'diag-warn';
      li.textContent = '[WARN Line ' + (w.line || 1) + '] ' + w.message;
      li.onclick = function () { jumpToLine(w.line || 1); };
      el.diagnosticsList.appendChild(li);
    });
  }

  function jumpToLine(lineNum) {
    var lines = el.codeEditor.value.split('\n');
    var offset = 0;
    for (var i = 0; i < Math.min(lineNum - 1, lines.length); i++) {
      offset += lines[i].length + 1;
    }
    el.codeEditor.focus();
    el.codeEditor.setSelectionRange(offset, offset);
    updateCursor();
  }

  async function loadWorkspace() {
    var data = await api('/api/workspace');
    el.fileTree.innerHTML = '';
    data.groups.forEach(function (group) {
      var title = document.createElement('div');
      title.className = 'tree-group-title';
      title.textContent = group.label;
      el.fileTree.appendChild(title);

      group.files.forEach(function (f) {
        var btn = document.createElement('button');
        btn.className = 'tree-item' + (state.activePath === f.path ? ' active' : '');
        btn.textContent = f.path.replace(/^src\/[^/]+\//, '');
        btn.title = f.path;
        btn.onclick = function () { openFile(f.path); };
        el.fileTree.appendChild(btn);
      });
    });

    if (!state.activePath) {
      openFile('src/workflows/sample-rest-workflow.js').catch(function () {});
    }
  }

  async function openFile(relPath) {
    var file = await api('/api/file?path=' + encodeURIComponent(relPath));
    state.activePath = file.path;
    state.activeKind = file.kind;
    el.activePath.textContent = file.path;
    el.activeKind.textContent = file.kind;
    el.codeEditor.value = file.content;
    updateGutter();
    updateCursor();
    setActivePanelMode(file.kind);
    applyDefaultInputsFor(file.path, file.kind);
    await loadWorkspaceTreeHighlight();
    await runValidate();
  }

  async function loadWorkspaceTreeHighlight() {
    var btns = el.fileTree.querySelectorAll('.tree-item');
    btns.forEach(function (b) {
      b.classList.toggle('active', b.title === state.activePath);
    });
  }

  async function runValidate() {
    var res = await api('/api/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: state.activePath, kind: state.activeKind, content: el.codeEditor.value })
    });
    renderDiagnostics(res);
  }

  async function saveCurrentFile() {
    if (!state.activePath) return;
    await api('/api/file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: state.activePath, content: el.codeEditor.value })
    });
    el.runOutput.textContent = 'Saved ' + state.activePath;
    await runValidate();
  }

  async function executeActive() {
    switchTab('runner');
    var inputs = JSON.parse(el.inputsJson.value || '{}');
    var routes = JSON.parse(el.routesJson.value || '{}');

    if (state.activeKind === 'blueprint') {
      var bpRes = await api('/api/blueprint/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ yaml: el.codeEditor.value, inputs: inputs })
      });
      el.runOutput.textContent = JSON.stringify(bpRes, null, 2);
      return;
    }

    if (state.activeKind === 'abx-node' || state.activeKind === 'abx-python') {
      var abxRes = await api('/api/run/abx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: el.codeEditor.value,
          runtime: el.abxRuntime.value,
          inputs: inputs,
          routes: routes
        })
      });
      el.runOutput.textContent = JSON.stringify(abxRes, null, 2);
      return;
    }

    if (state.activeKind === 'subscription') {
      var subs = JSON.parse(el.codeEditor.value || '[]');
      var simRes = await api('/api/event-broker/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topicId: el.eventTopicSelect.value || 'compute.provision.pre',
          data: inputs,
          subscriptions: Array.isArray(subs) ? subs : [subs],
          restRoutes: routes
        })
      });
      el.runOutput.textContent = JSON.stringify(simRes, null, 2);
      return;
    }

    var vroRes = await api('/api/run/vro', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: state.activeKind,
        code: el.codeEditor.value,
        inputs: inputs,
        restRoutes: routes
      })
    });
    el.runOutput.textContent = JSON.stringify(vroRes, null, 2);
  }

  async function runAllTests() {
    switchTab('runner');
    el.runOutput.textContent = 'Running npm test suite...';
    var res = await api('/api/tests/run', { method: 'POST' });
    el.runOutput.textContent = (res.passed ? 'TESTS PASSED' : 'TESTS FAILED (exit ' + res.exitCode + ')') + '\n\n' + res.output;
  }

  async function loadTopics() {
    var data = await api('/api/event-broker/topics');
    state.topics = data.topics || {};
    el.eventTopicSelect.innerHTML = '';
    Object.keys(state.topics).forEach(function (id) {
      var opt = document.createElement('option');
      opt.value = id;
      opt.textContent = id;
      el.eventTopicSelect.appendChild(opt);
    });
  }

  async function searchSdk() {
    var q = el.sdkSearchInput.value.trim();
    var data = await api('/api/sdk/search?q=' + encodeURIComponent(q));
    el.sdkResults.innerHTML = '';
    data.classes.forEach(function (item) {
      var card = document.createElement('div');
      card.className = 'card';

      var titleRow = document.createElement('div');
      titleRow.className = 'card-title';
      var nameSpan = document.createElement('span');
      nameSpan.textContent = item.name;
      var pluginSpan = document.createElement('span');
      pluginSpan.className = 'pill muted';
      pluginSpan.textContent = (item.plugins || []).join(', ');
      titleRow.appendChild(nameSpan);
      titleRow.appendChild(pluginSpan);
      card.appendChild(titleRow);

      var inspectBtn = document.createElement('button');
      inspectBtn.className = 'mini-btn';
      inspectBtn.textContent = 'Inspect Methods';
      inspectBtn.onclick = function () { showSdkClass(item.name, card); };
      card.appendChild(inspectBtn);
      el.sdkResults.appendChild(card);
    });
  }

  async function showSdkClass(name, container) {
    var existing = container.querySelector('.methods-list');
    if (existing) {
      existing.remove();
      return;
    }
    var data = await api('/api/sdk/class?name=' + encodeURIComponent(name));
    if (!data.found) return;
    var cls = data.classDefinition;
    var methodsDiv = document.createElement('div');
    methodsDiv.className = 'methods-list';
    (cls.methods || []).slice(0, 15).forEach(function (m) {
      var row = document.createElement('div');
      row.className = 'method-row';
      var sigSpan = document.createElement('span');
      sigSpan.textContent = name + '.' + m.name + '(' + (m.parameters || '') + ') : ' + (m.returnType || 'void');
      row.appendChild(sigSpan);
      var insertBtn = document.createElement('button');
      insertBtn.className = 'mini-btn';
      insertBtn.textContent = 'Insert';
      insertBtn.onclick = function () { insertAtCursor(name + '.' + m.name + '()'); };
      row.appendChild(insertBtn);
      methodsDiv.appendChild(row);
    });
    container.appendChild(methodsDiv);
  }

  function insertAtCursor(text) {
    var start = el.codeEditor.selectionStart || 0;
    var end = el.codeEditor.selectionEnd || 0;
    el.codeEditor.value = el.codeEditor.value.slice(0, start) + text + el.codeEditor.value.slice(end);
    el.codeEditor.focus();
    el.codeEditor.setSelectionRange(start + text.length, start + text.length);
    updateGutter();
    updateCursor();
  }

  async function exportPackage() {
    var res = await api('/api/package/pack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'com.example.vro-dev-and-test', version: '1.0.0' })
    });
    var bin = atob(res.base64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var blob = new Blob([bytes], { type: 'application/zip' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = res.filename;
    a.click();
    el.pkgSummary.textContent = 'Exported ' + res.filename + ' (' + JSON.stringify(res.counts) + ')';
  }

  async function inspectUploadedPackage(file) {
    var buf = await file.arrayBuffer();
    var bytes = new Uint8Array(buf);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    var res = await api('/api/package/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: btoa(bin) })
    });
    el.pkgSummary.innerHTML = '';
    var summaryCard = document.createElement('div');
    summaryCard.className = 'card';
    var cardTitle = document.createElement('div');
    cardTitle.className = 'card-title';
    cardTitle.textContent = res.metadata.name;
    var countsRow = document.createElement('div');
    countsRow.textContent = 'Workflows: ' + res.counts.workflows + ' | Actions: ' + res.counts.actions +
      ' | Configs: ' + res.counts.configurations + ' | Resources: ' + res.counts.resources;
    summaryCard.appendChild(cardTitle);
    summaryCard.appendChild(countsRow);

    var pre = document.createElement('pre');
    pre.className = 'console-box';
    pre.textContent = JSON.stringify(res, null, 2);
    el.pkgSummary.appendChild(summaryCard);
    el.pkgSummary.appendChild(pre);
  }

  async function loadMcpServers() {
    var data = await api('/api/mcp/servers');
    el.mcpServersList.innerHTML = '';
    data.servers.forEach(function (srv) {
      var card = document.createElement('div');
      card.className = 'card';

      var titleRow = document.createElement('div');
      titleRow.className = 'card-title';
      var nameSpan = document.createElement('span');
      nameSpan.textContent = srv.name + ' (' + srv.transport + ')';
      var statusSpan = document.createElement('span');
      statusSpan.className = 'pill ' + (srv.status === 'connected' ? '' : 'muted');
      statusSpan.textContent = srv.status + ' · ' + srv.toolCount + ' tools';
      titleRow.appendChild(nameSpan);
      titleRow.appendChild(statusSpan);
      card.appendChild(titleRow);

      var targetDiv = document.createElement('div');
      targetDiv.className = 'muted';
      targetDiv.style.fontSize = '11px';
      targetDiv.style.marginBottom = '6px';
      targetDiv.textContent = srv.target;
      card.appendChild(targetDiv);

      var btn = document.createElement('button');
      btn.className = 'mini-btn';
      btn.textContent = srv.status === 'connected' ? 'Refresh Tools' : 'Connect';
      btn.onclick = async function () {
        el.mcpOutput.textContent = 'Connecting to ' + srv.name + '...';
        try {
          await api('/api/mcp/connect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: srv.name })
          });
          await loadMcpServers();
          el.mcpServerName.value = srv.name;
          el.mcpOutput.textContent = 'Connected to ' + srv.name;
        } catch (err) {
          el.mcpOutput.textContent = 'Error: ' + err.message;
        }
      };
      card.appendChild(btn);
      el.mcpServersList.appendChild(card);
    });
  }

  async function invokeMcpTool() {
    var args = JSON.parse(el.mcpArgsJson.value || '{}');
    var res = await api('/api/mcp/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serverName: el.mcpServerName.value.trim(),
        toolName: el.mcpToolName.value.trim(),
        arguments: args
      })
    });
    el.mcpOutput.textContent = JSON.stringify(res, null, 2);
  }

  function renderLearnList(parent, heading, items) {
    if (!items || items.length === 0) return;
    var label = document.createElement('div');
    label.style.fontWeight = '700';
    label.style.marginTop = '6px';
    label.textContent = heading;
    parent.appendChild(label);
    var ul = document.createElement('ul');
    ul.className = 'learn-list';
    items.forEach(function (item) {
      var li = document.createElement('li');
      li.textContent = item;
      ul.appendChild(li);
    });
    parent.appendChild(ul);
  }

  async function loadLessons() {
    var data = await api('/api/learn/lessons');
    el.lessonSelect.innerHTML = '';
    (data.lessons || []).forEach(function (l) {
      var opt = document.createElement('option');
      opt.value = l.id;
      opt.textContent = '[' + l.category + '] ' + l.title;
      el.lessonSelect.appendChild(opt);
    });
    if (data.lessons && data.lessons.length > 0) {
      await selectLesson(data.lessons[0].id);
    }
  }

  async function selectLesson(id) {
    var data = await api('/api/learn/lesson?id=' + encodeURIComponent(id));
    state.activeLesson = data.lesson;
    var lesson = data.lesson;
    el.lessonCard.innerHTML = '';

    var titleRow = document.createElement('div');
    titleRow.className = 'card-title';
    var titleSpan = document.createElement('span');
    titleSpan.textContent = lesson.title;
    var diffSpan = document.createElement('span');
    diffSpan.className = 'pill';
    diffSpan.textContent = lesson.difficulty;
    titleRow.appendChild(titleSpan);
    titleRow.appendChild(diffSpan);
    el.lessonCard.appendChild(titleRow);

    var summaryDiv = document.createElement('div');
    summaryDiv.textContent = lesson.summary;
    el.lessonCard.appendChild(summaryDiv);

    renderLearnList(el.lessonCard, 'Key Concepts', lesson.concepts);
    renderLearnList(el.lessonCard, 'Common Pitfalls', lesson.pitfalls);
  }

  function applyLessonToEditor(useSolution) {
    var lesson = state.activeLesson;
    if (!lesson) return;
    state.activePath = null;
    state.activeKind = lesson.kind;
    el.activePath.textContent = 'Lesson: ' + lesson.id;
    el.activeKind.textContent = lesson.kind;
    el.codeEditor.value = useSolution ? lesson.solutionCode : lesson.starterCode;
    updateGutter();
    updateCursor();
    setActivePanelMode(lesson.kind);
    el.inputsJson.value = JSON.stringify(lesson.inputs || {}, null, 2);
    el.routesJson.value = JSON.stringify(lesson.restRoutes || {}, null, 2);
    if (lesson.topicId) {
      el.eventTopicSelect.value = lesson.topicId;
    }
    runValidate().catch(function () {});
  }

  async function checkActiveLesson() {
    if (!state.activeLesson) return;
    var res = await api('/api/learn/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lessonId: state.activeLesson.id, code: el.codeEditor.value })
    });
    el.lessonCheckResult.innerHTML = '';
    el.lessonCheckResult.className = 'card';

    var hdr = document.createElement('div');
    hdr.className = 'card-title';
    hdr.textContent = res.passed ? 'PASSED — Great job!' : 'NOT PASSED YET — Review checks below';
    hdr.classList.add(res.passed ? 'diag-ok' : 'diag-err');
    el.lessonCheckResult.appendChild(hdr);

    (res.checks || []).forEach(function (chk) {
      var row = document.createElement('div');
      row.className = 'check-row';
      var badge = document.createElement('span');
      badge.className = chk.passed ? 'check-pass' : 'check-fail';
      badge.textContent = (chk.passed ? '[PASS] ' : '[FAIL] ') + chk.label + ' — ';
      var det = document.createElement('span');
      det.textContent = chk.detail || '';
      row.appendChild(badge);
      row.appendChild(det);
      el.lessonCheckResult.appendChild(row);
    });

    if (!res.passed && res.hint) {
      var hintDiv = document.createElement('div');
      hintDiv.className = 'muted';
      hintDiv.style.marginTop = '6px';
      hintDiv.textContent = 'Hint: ' + res.hint;
      el.lessonCheckResult.appendChild(hintDiv);
    }
  }

  async function explainCurrentEditor() {
    switchTab('learn');
    var res = await api('/api/learn/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: state.activePath, kind: state.activeKind, code: el.codeEditor.value })
    });
    el.explainResult.innerHTML = '';
    el.explainResult.className = 'card';

    var hdr = document.createElement('div');
    hdr.className = 'card-title';
    hdr.textContent = res.summary || 'Explanation';
    el.explainResult.appendChild(hdr);

    if (res.parameters && res.parameters.length > 0) {
      renderLearnList(el.explainResult, 'Parameters / Inputs', res.parameters.map(function (p) {
        return p.name + ' (' + p.type + ')' + (p.description ? ' — ' + p.description : '');
      }));
    }
    if (res.apiCalls && res.apiCalls.length > 0) {
      renderLearnList(el.explainResult, 'vRO SDK Calls Detected', res.apiCalls.map(function (c) {
        return 'Line ' + c.line + ': ' + (c.signature || c.call) + (c.description ? ' — ' + c.description : '');
      }));
    }
    renderLearnList(el.explainResult, 'Patterns Detected', res.patterns);
    renderLearnList(el.explainResult, 'Learning Tips', res.tips);
  }

  function switchTab(name) {
    document.querySelectorAll('.tab').forEach(function (t) {
      t.classList.toggle('active', t.dataset.tab === name);
    });
    document.querySelectorAll('.tab-panel').forEach(function (p) {
      p.classList.toggle('active', p.id === 'panel-' + name);
    });
  }

  // Event bindings
  document.querySelectorAll('.tab').forEach(function (t) {
    t.onclick = function () { switchTab(t.dataset.tab); };
  });

  el.codeEditor.addEventListener('input', function () { updateGutter(); updateCursor(); });
  el.codeEditor.addEventListener('scroll', function () { el.lineGutter.scrollTop = el.codeEditor.scrollTop; });
  el.codeEditor.addEventListener('click', updateCursor);
  el.codeEditor.addEventListener('keyup', updateCursor);
  el.codeEditor.addEventListener('keydown', function (e) {
    if (e.key === 'Tab') {
      e.preventDefault();
      insertAtCursor('    ');
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveCurrentFile().catch(function (err) { el.runOutput.textContent = err.message; });
    } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      executeActive().catch(function (err) { el.runOutput.textContent = err.message; });
    }
  });

  document.getElementById('btnValidate').onclick = function () { runValidate().catch(function (e) { el.runOutput.textContent = e.message; }); };
  document.getElementById('btnExplain').onclick = function () { explainCurrentEditor().catch(function (e) { el.explainResult.textContent = e.message; }); };
  document.getElementById('btnExplainPanel').onclick = function () { explainCurrentEditor().catch(function (e) { el.explainResult.textContent = e.message; }); };
  el.lessonSelect.onchange = function () { selectLesson(el.lessonSelect.value).catch(function (e) { el.lessonCard.textContent = e.message; }); };
  document.getElementById('btnLoadExercise').onclick = function () { applyLessonToEditor(false); };
  document.getElementById('btnLoadSolution').onclick = function () { applyLessonToEditor(true); };
  document.getElementById('btnShowHint').onclick = function () {
    if (state.activeLesson) {
      el.lessonCheckResult.className = 'card';
      el.lessonCheckResult.textContent = 'Hint: ' + state.activeLesson.hint;
    }
  };
  document.getElementById('btnCheckLesson').onclick = function () { checkActiveLesson().catch(function (e) { el.lessonCheckResult.textContent = e.message; }); };
  document.getElementById('btnSave').onclick = function () { saveCurrentFile().catch(function (e) { el.runOutput.textContent = e.message; }); };
  document.getElementById('btnRun').onclick = function () { executeActive().catch(function (e) { el.runOutput.textContent = e.message; }); };
  document.getElementById('btnTestSuite').onclick = function () { runAllTests().catch(function (e) { el.runOutput.textContent = e.message; }); };
  document.getElementById('btnPackExport').onclick = function () { exportPackage().catch(function (e) { el.pkgSummary.textContent = e.message; }); };
  document.getElementById('btnPackWorkspace').onclick = function () { exportPackage().catch(function (e) { el.pkgSummary.textContent = e.message; }); };
  document.getElementById('btnRefreshTree').onclick = function () { loadWorkspace(); };
  document.getElementById('btnSdkSearch').onclick = function () { searchSdk().catch(function (e) { el.sdkResults.textContent = e.message; }); };
  document.getElementById('btnMcpRefresh').onclick = function () { loadMcpServers(); };
  document.getElementById('btnMcpCall').onclick = function () { invokeMcpTool().catch(function (e) { el.mcpOutput.textContent = e.message; }); };

  document.getElementById('btnNewFile').onclick = async function () {
    var rel = document.getElementById('newFilePath').value.trim();
    if (!rel) return;
    await api('/api/file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: rel, content: '// ' + rel + '\n' })
    });
    document.getElementById('newFilePath').value = '';
    await loadWorkspace();
    await openFile(rel);
  };

  document.getElementById('btnTheme').onclick = function () {
    var html = document.documentElement;
    html.setAttribute('data-theme', html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  };

  el.pkgUpload.onchange = function () {
    if (el.pkgUpload.files && el.pkgUpload.files[0]) {
      inspectUploadedPackage(el.pkgUpload.files[0]).catch(function (e) { el.pkgSummary.textContent = e.message; });
    }
  };

  function connectPresenceStream() {
    if (typeof EventSource === 'undefined') return;
    var es = new EventSource('/api/events');
    es.onerror = function () {
      // Browser EventSource retries automatically; if server stopped cleanly, UI stays responsive offline
    };
  }

  // Boot
  connectPresenceStream();
  loadWorkspace();
  loadTopics();
  loadLessons();
  searchSdk();
  loadMcpServers();
})();
