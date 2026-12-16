import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const app = new App({ name: 'vRO & VCFA Workbench', version: '0.2.0' }, {});

const state = {
  activePath: null,
  activeKind: 'vro-workflow',
  activeLessonId: null,
  canMessage: false
};

const el = {
  fileSelect: document.getElementById('fileSelect'),
  lessonSelect: document.getElementById('lessonSelect'),
  kindPill: document.getElementById('kindPill'),
  editor: document.getElementById('editor'),
  diag: document.getElementById('diag'),
  inputsBox: document.getElementById('inputsBox'),
  routesBox: document.getElementById('routesBox'),
  outputBox: document.getElementById('outputBox'),
  sdkQuery: document.getElementById('sdkQuery'),
  sdkOut: document.getElementById('sdkOut'),
  btnSendChat: document.getElementById('btnSendChat')
};

function applyThemeContext(ctx) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles && ctx.styles.variables) applyHostStyleVariables(ctx.styles.variables);
}

async function callTool(name, args) {
  const res = await app.callServerTool({ name, arguments: args || {} });
  if (res && res.structuredContent !== undefined) return res.structuredContent;
  if (res && res.content && res.content[0] && res.content[0].text) {
    try { return JSON.parse(res.content[0].text); } catch (e) { return res.content[0].text; }
  }
  return res;
}

function setKindDefaults(filePath, kind) {
  state.activeKind = kind;
  el.kindPill.textContent = kind;
  if (filePath === 'src/workflows/sample-rest-workflow.js') {
    el.inputsBox.value = JSON.stringify({ username: 'admin', password: 'secret', resourceName: 'app-vm-01' }, null, 2);
    el.routesBox.value = JSON.stringify({
      'POST /v1/auth/login': { statusCode: 200, headers: { 'x-vro-session': 'tok-123' }, body: { token: 'tok-123' } },
      'GET /v1/resources': { statusCode: 200, body: [{ id: 'res-101', name: 'app-vm-01', status: 'active' }] },
      'DELETE /v1/auth/logout': { statusCode: 204, body: '' }
    }, null, 2);
  } else if (kind === 'abx-node' || kind === 'abx-python') {
    el.inputsBox.value = JSON.stringify({ resourceNames: ['app-vm-01'], customProperties: { environment: 'dev' } }, null, 2);
    el.routesBox.value = JSON.stringify({ 'POST /api/cmdb/tags': { statusCode: 200, body: { tag: 'cmdb-dev-01' } } }, null, 2);
  } else if (kind === 'blueprint') {
    el.inputsBox.value = JSON.stringify({ vmName: 'web-01', environment: 'staging', cpuCount: 4 }, null, 2);
  } else if (kind === 'subscription') {
    el.inputsBox.value = JSON.stringify({ resourceNames: ['dev-vm-01'], customProperties: { environment: 'dev' } }, null, 2);
  }
}

function populateFiles(groups, selectedPath) {
  el.fileSelect.innerHTML = '';
  (groups || []).forEach((g) => {
    const optGroup = document.createElement('optgroup');
    optGroup.label = g.label;
    (g.files || []).forEach((f) => {
      const opt = document.createElement('option');
      opt.value = f.path;
      opt.textContent = f.path;
      if (f.path === selectedPath) opt.selected = true;
      optGroup.appendChild(opt);
    });
    el.fileSelect.appendChild(optGroup);
  });
}

async function openFile(relPath) {
  const file = await callTool('wb_read_file', { filePath: relPath });
  state.activePath = file.path;
  el.editor.value = file.content || '';
  setKindDefaults(file.path, file.kind);
  await validateCurrent();
}

async function validateCurrent() {
  if (state.activeKind === 'blueprint') {
    const res = await callTool('blueprint_validate', { yaml: el.editor.value });
    renderDiag(res);
    return res;
  }
  if (state.activeKind === 'vro-workflow' || state.activeKind === 'vro-action') {
    const res = await callTool('vro_local_validate', {
      code: el.editor.value,
      allowTopLevelReturn: state.activeKind === 'vro-action',
      offline: true
    });
    renderDiag(res);
    return res;
  }
  el.diag.textContent = 'Ready (' + state.activeKind + ')';
  el.diag.className = 'diag ok';
  return { valid: true };
}

function renderDiag(res) {
  const issues = (res && res.issues) || [];
  const warnings = (res && res.warnings) || [];
  if (issues.length === 0 && warnings.length === 0) {
    el.diag.textContent = 'PASS — No validation issues';
    el.diag.className = 'diag ok';
  } else {
    const msgs = issues.map((i) => 'ERR ' + (i.line ? 'L' + i.line : i.path || '') + ': ' + i.message)
      .concat(warnings.map((w) => 'WARN L' + (w.line || 1) + ': ' + w.message));
    el.diag.textContent = msgs.join(' | ');
    el.diag.className = issues.length > 0 ? 'diag err' : 'diag warn';
  }
}

async function runCurrent() {
  el.outputBox.textContent = 'Running...';
  const inputs = JSON.parse(el.inputsBox.value || '{}');
  const routes = JSON.parse(el.routesBox.value || '{}');
  let res;

  if (state.activeKind === 'blueprint') {
    res = await callTool('blueprint_validate', { yaml: el.editor.value, inputs });
  } else if (state.activeKind === 'abx-node' || state.activeKind === 'abx-python') {
    res = await callTool('abx_local_run', {
      code: el.editor.value,
      runtime: state.activeKind === 'abx-python' ? 'python' : 'nodejs',
      inputs,
      routes
    });
  } else if (state.activeKind === 'subscription') {
    const subs = JSON.parse(el.editor.value || '[]');
    res = await callTool('event_broker_simulate', {
      topicId: 'compute.provision.pre',
      data: inputs,
      subscriptions: Array.isArray(subs) ? subs : [subs]
    });
  } else {
    res = await callTool('vro_local_run_workflow', {
      code: el.editor.value,
      inputs,
      restRoutes: routes
    });
  }
  el.outputBox.textContent = JSON.stringify(res, null, 2);
}

async function saveCurrent() {
  if (!state.activePath) return;
  const res = await callTool('wb_save_file', { filePath: state.activePath, content: el.editor.value });
  el.outputBox.textContent = JSON.stringify(res, null, 2);
  await validateCurrent();
}

async function runSuite() {
  el.outputBox.textContent = 'Running full test suite...';
  const res = await callTool('wb_run_tests', {});
  el.outputBox.textContent = (res.passed ? 'TESTS PASSED' : 'TESTS FAILED') + '\n\n' + (res.output || '');
}

async function lookupSdk() {
  const q = el.sdkQuery.value.trim();
  const res = q.includes('.')
    ? await callTool('vro_sdk_lookup', { className: q.split('.')[0], methodName: q.split('.')[1] })
    : await callTool('vro_sdk_lookup', q ? { className: q } : { query: '' });
  el.sdkOut.textContent = JSON.stringify(res, null, 2);
}

async function explainCurrent() {
  el.outputBox.textContent = 'Analyzing code...';
  const res = await callTool('learn_explain_code', {
    code: el.editor.value,
    kind: state.activeKind === 'text' || state.activeKind === 'test' ? 'vro-workflow' : state.activeKind,
    offline: true
  });
  el.outputBox.textContent = JSON.stringify(res, null, 2);
}

async function loadLessonExercise() {
  const id = el.lessonSelect.value;
  if (!id) return;
  const data = await callTool('learn_get_lesson', { lessonId: id });
  const lesson = data.lesson;
  state.activeLessonId = lesson.id;
  state.activePath = null;
  el.editor.value = lesson.starterCode;
  setKindDefaults('lesson', lesson.kind);
  el.inputsBox.value = JSON.stringify(lesson.inputs || {}, null, 2);
  el.routesBox.value = JSON.stringify(lesson.restRoutes || {}, null, 2);
  el.outputBox.textContent = lesson.title + '\n\nConcepts:\n- ' + lesson.concepts.join('\n- ') + '\n\nHint: ' + lesson.hint;
  await validateCurrent();
}

async function checkActiveLesson() {
  if (!state.activeLessonId) {
    el.outputBox.textContent = 'Load a lesson first from the Lesson dropdown.';
    return;
  }
  const res = await callTool('learn_check_lesson', { lessonId: state.activeLessonId, code: el.editor.value });
  el.outputBox.textContent = JSON.stringify(res, null, 2);
}

// Register handlers BEFORE connect()
app.ontoolinput = () => {
  el.outputBox.textContent = 'Loading workbench...';
};

app.ontoolresult = (result) => {
  const sc = result && result.structuredContent;
  if (sc && sc.groups) {
    populateFiles(sc.groups, sc.activeFile && sc.activeFile.path);
    if (sc.activeFile) {
      state.activePath = sc.activeFile.path;
      el.editor.value = sc.activeFile.content || '';
      setKindDefaults(sc.activeFile.path, sc.activeFile.kind);
      validateCurrent().catch(() => {});
    }
    el.outputBox.textContent = 'Workbench loaded (' + (sc.activeFile ? sc.activeFile.path : 'ready') + ').';
  } else if (sc) {
    el.outputBox.textContent = JSON.stringify(sc, null, 2);
  }
};

app.onhostcontextchanged = (ctx) => applyThemeContext(ctx);

async function boot() {
  await app.connect();
  applyThemeContext(app.getHostContext());
  const caps = app.getHostCapabilities();
  state.canMessage = Boolean(caps && caps.message);
  if (el.btnSendChat) el.btnSendChat.hidden = !state.canMessage;

  if (!state.activePath) {
    try {
      const ws = await callTool('wb_list_files', {});
      const firstPath = 'src/workflows/sample-rest-workflow.js';
      populateFiles(ws.groups, firstPath);
      await openFile(firstPath);
    } catch (e) {
      el.outputBox.textContent = 'Ready. Select a file or run a tool. (' + e.message + ')';
    }
  }

  try {
    const lData = await callTool('learn_list_lessons', {});
    el.lessonSelect.innerHTML = '';
    (lData.lessons || []).forEach((l) => {
      const opt = document.createElement('option');
      opt.value = l.id;
      opt.textContent = '[' + l.category + '] ' + l.title;
      el.lessonSelect.appendChild(opt);
    });
  } catch (e) {
    // Optional if connected to older server
  }
}

el.fileSelect.onchange = () => openFile(el.fileSelect.value).catch((e) => { el.outputBox.textContent = e.message; });
document.getElementById('btnValidate').onclick = () => validateCurrent().catch((e) => { el.outputBox.textContent = e.message; });
document.getElementById('btnExplain').onclick = () => explainCurrent().catch((e) => { el.outputBox.textContent = e.message; });
document.getElementById('btnLoadLesson').onclick = () => loadLessonExercise().catch((e) => { el.outputBox.textContent = e.message; });
document.getElementById('btnCheckLesson').onclick = () => checkActiveLesson().catch((e) => { el.outputBox.textContent = e.message; });
document.getElementById('btnSave').onclick = () => saveCurrent().catch((e) => { el.outputBox.textContent = e.message; });
document.getElementById('btnRun').onclick = () => runCurrent().catch((e) => { el.outputBox.textContent = e.message; });
document.getElementById('btnTests').onclick = () => runSuite().catch((e) => { el.outputBox.textContent = e.message; });
document.getElementById('btnSdk').onclick = () => lookupSdk().catch((e) => { el.sdkOut.textContent = e.message; });

if (el.btnSendChat) {
  el.btnSendChat.onclick = async () => {
    await app.sendMessage({
      role: 'user',
      content: [{
        type: 'text',
        text: 'Review my active file `' + (state.activePath || '') + '` and latest output:\n```json\n' + el.outputBox.textContent.slice(0, 4000) + '\n```'
      }]
    });
  };
}

boot().catch((e) => {
  el.outputBox.textContent = 'MCP App init error: ' + e.message;
});
