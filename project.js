'use strict';

/* 项目工作台:千禧 QQ 风格的本地编程项目 + 运行 + 群友 review/计划 */
(function () {
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const escapeHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad2 = (n) => String(n).padStart(2, '0');
  const timeStr = () => { const d = new Date(); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; };

  const TEMPLATE_LABELS = {
    python: 'Python 脚本', node: 'Node.js 脚本', web: '网页 HTML/CSS/JS',
    c: 'C 语言', cpp: 'C++', blank: '空白项目(Python)',
  };
  const EXT_LANG = {
    '.py': 'Python', '.js': 'JavaScript', '.mjs': 'JavaScript', '.html': 'HTML', '.htm': 'HTML',
    '.css': 'CSS', '.c': 'C', '.cpp': 'C++', '.cc': 'C++', '.h': 'C 头文件',
    '.md': 'Markdown', '.json': 'JSON', '.ps1': 'PowerShell', '.bat': '批处理', '.sh': 'Shell', '.txt': '文本',
  };
  const EXT_ICON = { '.py': 'Py', '.js': 'JS', '.mjs': 'JS', '.html': 'HT', '.htm': 'HT', '.css': 'CS', '.c': 'C', '.cpp': 'C+', '.cc': 'C+', '.h': 'H', '.md': 'MD', '.json': '{}', '.ps1': 'PS', '.bat': 'BA', '.sh': 'SH', '.txt': 'TX' };

  const params = new URLSearchParams(location.search);
  let savedName = '小明';
  try { savedName = localStorage.getItem('qq2005-name') || '小明'; } catch (e) { /* ignore */ }
  const meName = (params.get('me') || '').trim() || savedName;

  const state = {
    projects: [],
    currentId: null,
    meta: null,
    files: {},
    activeFile: null,
    dirty: false,
    lastOutput: '',
    plan: '',
    review: '',
    busy: false,
    reqId: null,
    streamKind: '',
    saveTimer: null,
    confirmAction: null,
  };

  const extOf = (name) => {
    const i = String(name || '').lastIndexOf('.');
    return i >= 0 ? String(name).slice(i).toLowerCase() : '';
  };
  const langOf = (name) => EXT_LANG[extOf(name)] || '文本';
  const RUNNABLE = ['.py', '.js', '.mjs', '.html', '.htm', '.c', '.cpp', '.cc', '.ps1', '.bat', '.cmd', '.sh'];

  function runHintFor(name) {
    const ext = extOf(name);
    if (ext === '.py') return 'python ' + name;
    if (ext === '.js' || ext === '.mjs') return 'node ' + name;
    if (ext === '.html' || ext === '.htm') return '在默认浏览器中打开 ' + name;
    if (ext === '.c') return 'gcc ' + name + ' → 编译并运行';
    if (ext === '.cpp' || ext === '.cc') return 'g++ ' + name + ' → 编译并运行';
    if (ext === '.ps1') return 'powershell -File ' + name;
    if (ext === '.bat' || ext === '.cmd') return 'cmd /c ' + name;
    if (ext === '.sh') return 'bash ' + name;
    return '不支持直接运行 ' + name + '(会提示不支持)';
  }

  function setStatus(text) {
    const el = $('#pwStatus');
    if (el) el.textContent = text;
  }
  function updateTitle() {
    const t = state.meta ? `项目工作台 - ${state.meta.name}(${TEMPLATE_LABELS[state.meta.template] || state.meta.template})` : '项目工作台 - 编程学习群';
    $('#pwTitle').textContent = t;
    document.title = t;
  }
  function setActionDisabled(flag) {
    ['#pwRunBtn', '#pwReviewBtn', '#pwPlanBtn'].forEach((sel) => { const b = $(sel); if (b) b.disabled = flag; });
  }

  /* ---------------- 项目列表 / 打开 ---------------- */
  async function refreshProjects(selectId) {
    const list = await window.qq.projectList();
    state.projects = Array.isArray(list) ? list : [];
    const sel = $('#projectSelect');
    sel.innerHTML = '<option value="">' + (state.projects.length ? '— 选择项目 —' : '— 还没有项目 —') + '</option>' +
      state.projects.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}（${escapeHtml(TEMPLATE_LABELS[p.template] || p.template)}）</option>`).join('');
    if (selectId && state.projects.some((p) => p.id === selectId)) sel.value = selectId;
    return state.projects;
  }

  function showEmptyProject() {
    state.currentId = null;
    state.meta = null;
    state.files = {};
    state.activeFile = null;
    state.plan = '';
    state.review = '';
    $('#pwFiles').innerHTML = '<div class="pw-file-empty">还没有项目<br>点上方「＋ 新建项目」</div>';
    $('#pwEditor').value = '';
    $('#pwEditor').placeholder = '先点上方「＋ 新建项目」开始一个项目吧';
    $('#pwEditor').disabled = true;
    $('#pwCurrentFile').textContent = '(还没有文件)';
    $('#pwFileMeta').textContent = '';
    $('#pwPlan').textContent = '还没有计划。新建项目后点「请老周排计划」，让班主任给你排一个项目带做的小任务清单。';
    $('#pwReview').textContent = '还没有 review。写完代码运行一下，再点「请阿默 review」。';
    updateTitle();
    setActionDisabled(true);
  }

  async function openProject(id) {
    if (!id) { showEmptyProject(); return; }
    await saveNow();
    const data = await window.qq.projectLoad(id);
    if (!data || !data.meta) { setStatus('打开项目失败'); return; }
    state.currentId = id;
    state.meta = data.meta;
    state.files = data.files || {};
    state.plan = data.meta.plan || '';
    state.review = data.meta.lastReview || '';
    const names = Object.keys(state.files);
    state.activeFile = (data.meta.mainFile && state.files[data.meta.mainFile] != null) ? data.meta.mainFile : (names[0] || null);
    try { localStorage.setItem('qq2005-last-project', id); } catch (e) { /* ignore */ }
    $('#projectSelect').value = id;
    updateTitle();
    renderFileList();
    openFile(state.activeFile);
    renderPlanReview();
    setActionDisabled(false);
    setStatus(`已打开项目「${data.meta.name}」`);
  }

  function renderFileList() {
    const box = $('#pwFiles');
    const names = Object.keys(state.files);
    if (!names.length) { box.innerHTML = '<div class="pw-file-empty">还没有文件</div>'; return; }
    box.innerHTML = names.map((name) => {
      const ico = EXT_ICON[extOf(name)] || '·';
      return `<div class="pw-file ${name === state.activeFile ? 'active' : ''}" data-file="${escapeHtml(name)}" title="${escapeHtml(name)}">
        <span class="pw-file-ico">${escapeHtml(ico)}</span><span class="pw-file-name">${escapeHtml(name)}</span>
      </div>`;
    }).join('');
    $$('.pw-file', box).forEach((el) => el.addEventListener('click', async () => {
      if (el.dataset.file === state.activeFile) return;
      await saveNow();
      state.activeFile = el.dataset.file;
      renderFileList();
      openFile(state.activeFile);
      setStatus('打开 ' + state.activeFile);
    }));
  }

  function openFile(name) {
    const ed = $('#pwEditor');
    if (!name || state.files[name] == null) {
      ed.value = '';
      ed.disabled = true;
      $('#pwCurrentFile').textContent = '(还没有文件)';
      $('#pwFileMeta').textContent = '';
      $('#pwRunBtn').disabled = true;
      return;
    }
    ed.disabled = false;
    ed.value = state.files[name];
    $('#pwCurrentFile').textContent = name;
    const canRun = RUNNABLE.includes(extOf(name));
    $('#pwFileMeta').textContent = langOf(name) + (canRun ? ' · 可运行' : ' · 仅编辑(不可直接运行)');
    $('#pwRunBtn').disabled = false;
    state.dirty = false;
    setStatus('已保存 ' + timeStr());
  }

  function renderPlanReview() {
    $('#pwPlan').textContent = state.plan || '还没有计划。点下方「请老周排计划」，让班主任给你排一个项目带做的小任务清单。';
    $('#pwReview').textContent = state.review || '还没有 review。写完代码运行一下，再点「请阿默 review」。';
  }

  /* ---------------- 保存 ---------------- */
  function scheduleSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => { saveNow(); }, 700);
  }

  async function saveNow() {
    clearTimeout(state.saveTimer);
    if (!state.currentId || !state.activeFile) return true;
    const content = $('#pwEditor').value;
    const res = await window.qq.projectSaveFile({ id: state.currentId, name: state.activeFile, content });
    if (res && res.ok) {
      state.files[state.activeFile] = content;
      state.dirty = false;
      setStatus('已保存 ' + timeStr());
      return true;
    }
    setStatus('保存失败:' + ((res && res.error) || ''));
    return false;
  }

  /* ---------------- 新建项目弹窗 ---------------- */
  function openNewProjectModal() {
    const root = $('#pwModalRoot');
    root.innerHTML = `<div class="pw-modal-mask">
      <div class="qq-profile pw-newproj">
        <div class="qp-titlebar">
          <div class="qp-title-left"><img class="tb-logo-img" src="assets/avatars/me.webp" alt="" draggable="false"><span class="qp-title">新建项目</span></div>
          <button class="qp-close" id="pwNewClose">✕</button>
        </div>
        <div class="af-body">
          <div class="pw-form-row">
            <label class="pw-form-label">项目名称</label>
            <input id="pwNewName" class="af-input" maxlength="30" placeholder="例如:计算器 / 学生成绩管理 / 我的第一个网页" spellcheck="false">
          </div>
          <div class="pw-form-row">
            <label class="pw-form-label">技术栈</label>
            <select id="pwNewTemplate" class="pw-select">
              <option value="python">Python 脚本(默认)</option>
              <option value="node">Node.js 脚本</option>
              <option value="web">网页 HTML/CSS/JS</option>
              <option value="c">C 语言</option>
              <option value="cpp">C++</option>
              <option value="blank">空白项目(Python)</option>
            </select>
          </div>
          <div class="af-tip">会在本机创建一个项目目录并生成模板文件,之后可以自己加文件、写代码、点「运行」,再请阿默 review、老周排计划。</div>
        </div>
        <div class="qp-foot">
          <button id="pwNewCreate" class="qp-btn primary">创建项目</button>
          <button id="pwNewCancel" class="qp-btn">取消</button>
        </div>
      </div>
    </div>`;
    const close = () => { root.innerHTML = ''; };
    $('#pwNewClose').addEventListener('click', close);
    $('#pwNewCancel').addEventListener('click', close);
    root.querySelector('.pw-modal-mask').addEventListener('mousedown', (e) => { if (e.target.classList.contains('pw-modal-mask')) close(); });
    const create = async () => {
      const name = ($('#pwNewName').value || '').trim() || '未命名项目';
      const template = $('#pwNewTemplate').value || 'python';
      close();
      const res = await window.qq.projectCreate({ name, template });
      if (!res || !res.meta) { setStatus('创建项目失败'); return; }
      await refreshProjects(res.meta.id);
      await openProject(res.meta.id);
      setStatus(`已创建项目「${res.meta.name}」，可以请老周排计划了`);
    };
    $('#pwNewCreate').addEventListener('click', create);
    $('#pwNewName').addEventListener('keydown', (e) => { if (e.key === 'Enter') create(); });
    const inp = $('#pwNewName');
    if (inp) inp.focus();
  }

  /* ---------------- 新建文件 ---------------- */
  async function addFile() {
    if (!state.currentId) { setStatus('先新建或打开一个项目'); return; }
    const input = $('#pwNewFileName');
    const name = (input.value || '').trim();
    if (!name) { input.focus(); return; }
    await saveNow();
    const res = await window.qq.projectAddFile({ id: state.currentId, name });
    if (!res || !res.ok) { setStatus('新建文件失败:' + ((res && res.error) || '')); return; }
    input.value = '';
    state.files[res.name] = '';
    state.activeFile = res.name;
    renderFileList();
    openFile(res.name);
    setStatus('已新建 ' + res.name);
  }

  /* ---------------- 运行 ---------------- */
  function showRunConfirm(text) {
    $('#pwConfirmText').textContent = text;
    $('#pwRunConfirm').classList.remove('hidden');
  }
  function hideRunConfirm() {
    state.confirmAction = null;
    $('#pwRunConfirm').classList.add('hidden');
  }

  async function onRunClick() {
    if (!state.currentId) { setStatus('先新建或打开一个项目'); return; }
    if (!state.activeFile) { setStatus('先选择一个文件'); return; }
    const ok = await saveNow();
    if (!ok) return;
    const ext = extOf(state.activeFile);
    const warn = RUNNABLE.includes(ext) ? '' : '\n(提示:这个文件类型暂不支持直接运行,会返回错误)\n';
    const text = `即将在本机以当前用户权限运行当前文件:\n\n  ${runHintFor(state.activeFile)}\n\n所属项目:${state.meta.name}${warn}\n· 只运行你自己信任的代码;最长运行 20 秒,超时会强制结束。\n· 运行过程不支持键盘输入;网页文件会用默认浏览器打开。`;
    state.confirmAction = () => executeRun();
    showRunConfirm(text);
  }

  async function executeRun() {
    hideRunConfirm();
    if (!state.currentId || !state.activeFile) return;
    await saveNow();
    const consoleEl = $('#pwConsole');
    consoleEl.textContent = `$ ${runHintFor(state.activeFile)}\n(运行中…)\n`;
    setStatus('运行中…');
    const res = await window.qq.projectRun({ id: state.currentId, name: state.activeFile });
    let out = '';
    out += `$ ${(res && res.command) || runHintFor(state.activeFile)}\n`;
    if (res && res.note) out += res.note + '\n';
    if (res && res.stdout) out += res.stdout.replace(/\s+$/, '') + '\n';
    if (res && res.stderr) out += (res.stdout ? '\n' : '') + '[stderr]\n' + res.stderr.replace(/\s+$/, '') + '\n';
    if (res && res.error) out += '[错误] ' + res.error + '\n';
    if (res && !res.preview) out += res.ok ? '\n[完成,退出码 0]' : '\n[结束,退出码 ' + (res.code == null ? '?' : res.code) + ']';
    consoleEl.textContent = out;
    consoleEl.scrollTop = consoleEl.scrollHeight;
    state.lastOutput = out;
    setStatus(res && res.ok ? '运行完成 ✓' : '运行结束(有错误,可以让阿默看看)');
  }

  /* ---------------- 请阿默 review / 请老周排计划 ---------------- */
  async function askAgent(kind) {
    if (state.busy) { setStatus('等群友把话说完再操作~'); return; }
    if (!state.currentId) { setStatus('先新建或打开一个项目'); return; }
    if (kind === 'review' && !state.activeFile) { setStatus('先选择一个文件'); return; }
    await saveNow();
    const reqId = kind + '-' + Date.now();
    state.busy = true;
    state.reqId = reqId;
    state.streamKind = kind;
    setActionDisabled(true);
    if (kind === 'plan') {
      state.plan = '';
      $('#pwPlan').textContent = '老周正在想项目计划…';
    } else {
      state.review = '';
      $('#pwReview').textContent = '阿默正在看代码…';
      if (!state.lastOutput) {
        const consoleText = ($('#pwConsole').textContent || '').trim();
        if (consoleText) state.lastOutput = consoleText;
      }
    }
    let res;
    try {
      if (kind === 'plan') {
        res = await window.qq.agentReply({
          agentId: 'laozhou', mode: 'plan', reqId, meName,
          project: { name: state.meta.name, template: TEMPLATE_LABELS[state.meta.template] || state.meta.template },
          files: Object.keys(state.files),
        });
      } else {
        res = await window.qq.agentReply({
          agentId: 'amo', mode: 'review', reqId, meName,
          file: { project: state.meta.name, name: state.activeFile, lang: langOf(state.activeFile) },
          code: $('#pwEditor').value,
          output: state.lastOutput || '',
        });
      }
    } catch (e) {
      res = { ok: false, error: String(e && e.message ? e.message : e) };
    }
    state.busy = false;
    state.reqId = null;
    state.streamKind = '';
    setActionDisabled(false);
    const panel = kind === 'plan' ? $('#pwPlan') : $('#pwReview');
    if (!res || !res.ok) {
      const who = kind === 'plan' ? '老周' : '阿默';
      panel.textContent = `(${who} 暂时没连上:${(res && res.error) || '未知错误'})`;
      setStatus(`${who} 没连上`);
      return;
    }
    const text = String(res.text || '').trim();
    if (kind === 'plan') {
      state.plan = text;
      panel.textContent = text;
      await window.qq.projectSaveMeta({ id: state.currentId, plan: text });
      setStatus('老周排好计划了 ✓');
    } else {
      state.review = text;
      panel.textContent = text;
      await window.qq.projectSaveMeta({ id: state.currentId, lastReview: text });
      setStatus('阿默 review 完了 ✓');
    }
  }

  /* ---------------- 绑定 & 启动 ---------------- */
  function bind() {
    $$('[data-win]').forEach((btn) => btn.addEventListener('click', () => {
      if (btn.dataset.win === 'minimize') window.qq.minimize();
      else if (btn.dataset.win === 'close') window.qq.close();
    }));
    $('#projectSelect').addEventListener('change', async (e) => { await openProject(e.target.value); });
    $('#btnNewProject').addEventListener('click', openNewProjectModal);
    $('#btnDelProject').addEventListener('click', async () => {
      if (!state.currentId || !state.meta) { setStatus('先选择一个项目'); return; }
      if (!window.confirm(`确定删除项目「${state.meta.name}」吗?项目目录和里面的文件会一起删掉。`)) return;
      const id = state.currentId;
      await window.qq.projectDelete(id);
      const list = await refreshProjects('');
      setStatus('已删除项目');
      if (list.length) await openProject(list[0].id); else { $('#projectSelect').value = ''; showEmptyProject(); }
    });
    $('#pwBtnAddFile').addEventListener('click', addFile);
    $('#pwNewFileName').addEventListener('keydown', (e) => { if (e.key === 'Enter') addFile(); });
    $('#pwRunBtn').addEventListener('click', onRunClick);
    $('#pwReviewBtn').addEventListener('click', () => askAgent('review'));
    $('#pwPlanBtn').addEventListener('click', () => askAgent('plan'));
    $('#pwClearConsole').addEventListener('click', () => { $('#pwConsole').textContent = ''; state.lastOutput = ''; });
    $('#pwConfirmOk').addEventListener('click', () => { if (state.confirmAction) state.confirmAction(); else hideRunConfirm(); });
    $('#pwConfirmCancel').addEventListener('click', hideRunConfirm);

    const editor = $('#pwEditor');
    editor.addEventListener('input', () => {
      if (!state.activeFile || !state.currentId) return;
      state.files[state.activeFile] = editor.value;
      state.dirty = true;
      setStatus('未保存…');
      scheduleSave();
    });
    editor.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = editor.selectionStart;
        const end = editor.selectionEnd;
        editor.value = editor.value.slice(0, start) + '    ' + editor.value.slice(end);
        editor.selectionStart = editor.selectionEnd = start + 4;
        if (state.activeFile && state.currentId) { state.files[state.activeFile] = editor.value; state.dirty = true; scheduleSave(); }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); saveNow(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); onRunClick(); }
    });

    window.qq.onDelta(({ reqId, delta }) => {
      if (!state.reqId || reqId !== state.reqId) return;
      if (state.streamKind === 'plan') {
        state.plan += delta;
        const p = $('#pwPlan');
        if (p) { p.textContent = state.plan; p.scrollTop = p.scrollHeight; }
      } else if (state.streamKind === 'review') {
        state.review += delta;
        const p = $('#pwReview');
        if (p) { p.textContent = state.review; p.scrollTop = p.scrollHeight; }
      }
    });
  }

  async function init() {
    bind();
    $('#pwEditor').disabled = true;
    setActionDisabled(true);
    const list = await refreshProjects('');
    let last = '';
    try { last = localStorage.getItem('qq2005-last-project') || ''; } catch (e) { /* ignore */ }
    if (list.length) {
      if (last && list.some((p) => p.id === last)) await openProject(last);
      else await openProject(list[0].id);
    } else {
      showEmptyProject();
    }
  }

  /* 调试用:自动创建一个 Python 演示项目并写好示例代码 */
  window.__debugProjectDemo = async function () {
    const created = await window.qq.projectCreate({ name: 'Demo: 1 到 100 求和', template: 'python' });
    await refreshProjects(created.meta.id);
    await openProject(created.meta.id);
    const demo = 'total = 0\nfor i in range(1, 101):\n    total += i\nprint("1 + 2 + ... + 100 =", total)\n';
    await window.qq.projectSaveFile({ id: created.meta.id, name: 'main.py', content: demo });
    state.files['main.py'] = demo;
    state.activeFile = 'main.py';
    renderFileList();
    openFile('main.py');
    setStatus('示例项目已就绪');
    return created.meta.id;
  };

  init();
})();
