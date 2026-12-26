'use strict';

const { app, BrowserWindow, ipcMain, shell, dialog, Tray, Menu } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const agentsLib = require('./agents.js');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (process.platform === 'win32') app.setAppUserModelId('QQ2005StudyGroup');

const MODEL = {
  provider: 'opencode-go',
  id: 'deepseek-v4.1-flash',
  label: 'opencode-go │ deepseek-v4.1-flash',
  baseUrl: 'https://opencode.ai/inference/go/openai/v1',
};

let win = null;
let tray = null;
let isQuitting = false;
const privateWins = new Map();
let projectWin = null;
let spaceWin = null;
let sessionId = null;

function userDataFile(name) {
  return path.join(app.getPath('userData'), name);
}

/* ---------- 凭据 ---------- */

function loadApiKey() {
  if (process.env.OPENCODE_API_KEY) return process.env.OPENCODE_API_KEY;
  try {
    const authPath = path.join(os.homedir(), '.pi', 'agent', 'auth.json');
    const auth = JSON.parse(fs.readFileSync(authPath, 'utf8'));
    const entry = auth['opencode-go'];
    if (entry && entry.key) return entry.key;
  } catch (e) { /* ignore */ }
  try {
    const local = path.join(__dirname, 'config.json');
    if (fs.existsSync(local)) {
      const c = JSON.parse(fs.readFileSync(local, 'utf8'));
      if (c.apiKey) return c.apiKey;
    }
  } catch (e) { /* ignore */ }
  return null;
}

function getSessionId() {
  if (sessionId) return sessionId;
  const p = userDataFile('session.json');
  try {
    if (fs.existsSync(p)) {
      const id = JSON.parse(fs.readFileSync(p, 'utf8')).id;
      if (id) { sessionId = id; return id; }
    }
  } catch (e) { /* ignore */ }
  sessionId = 'qq2005-' + crypto.randomUUID();
  try { fs.writeFileSync(p, JSON.stringify({ id: sessionId })); } catch (e) { /* ignore */ }
  return sessionId;
}

/* ---------- 历史记录 ---------- */

function loadHistory() {
  try {
    const p = userDataFile('history.json');
    if (fs.existsSync(p)) {
      const h = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (Array.isArray(h)) return h;
    }
  } catch (e) { /* ignore */ }
  return [];
}

function saveHistory(h) {
  try {
    fs.writeFileSync(userDataFile('history.json'), JSON.stringify(h));
    return true;
  } catch (e) {
    return false;
  }
}

/* ---------- 私聊记录 ---------- */

function privateFile() {
  return userDataFile('private-chats.json');
}

function loadPrivateAll() {
  try {
    const p = privateFile();
    if (fs.existsSync(p)) {
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (j && typeof j === 'object' && !Array.isArray(j)) return j;
    }
  } catch (e) { /* ignore */ }
  return {};
}

function loadPrivateHistory(agentId) {
  const list = loadPrivateAll()[agentId];
  return Array.isArray(list) ? list : [];
}

function savePrivateHistory(agentId, messages) {
  try {
    const all = loadPrivateAll();
    all[agentId] = Array.isArray(messages) ? messages.slice(-300) : [];
    fs.writeFileSync(privateFile(), JSON.stringify(all));
    return true;
  } catch (e) {
    return false;
  }
}

/* ---------- 模型调用(流式) ---------- */

async function callModel({ system, user, reqId, maxTokens = 800, temperature = 0.9, sender, timeoutMs = 90000 }) {
  const key = loadApiKey();
  if (!key) {
    throw new Error('未找到 API Key(OPENCODE_API_KEY 或 ~/.pi/agent/auth.json 的 opencode-go 授权)');
  }
  const ac = new AbortController();
  const timeout = setTimeout(() => ac.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(MODEL.baseUrl + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + key,
        'x-opencode-session': getSessionId(),
      },
      body: JSON.stringify({
        model: MODEL.id,
        stream: true,
        max_tokens: maxTokens,
        temperature,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
      signal: ac.signal,
    });
  } catch (e) {
    clearTimeout(timeout);
    if (e && e.name === 'AbortError') throw new Error('请求超时(90 秒)');
    throw new Error('网络请求失败: ' + (e && e.message ? e.message : e));
  }
  if (!res.ok) {
    clearTimeout(timeout);
    let detail = '';
    try { detail = (await res.text()).slice(0, 300); } catch (e) { /* ignore */ }
    throw new Error('API ' + res.status + (detail ? ' ' + detail : ''));
  }

  let full = '';
  const decoder = new TextDecoder();
  let buf = '';
  const reader = res.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          const j = JSON.parse(data);
          const delta = j.choices && j.choices[0] && j.choices[0].delta;
          const c = delta && delta.content;
          if (c) {
            full += c;
            if (reqId && sender && !sender.isDestroyed()) {
              sender.send('agent:delta', { reqId, delta: c });
            }
          }
        } catch (e) { /* 忽略不完整/非 JSON 片段 */ }
      }
    }
  } finally {
    clearTimeout(timeout);
  }
  return full.trim();
}

/* ---------- IPC ---------- */

function setupIpc() {
  ipcMain.handle('win:minimize', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w) w.minimize();
  });
  ipcMain.handle('win:close', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w) w.close();
  });
  ipcMain.handle('win:quit', () => {
    isQuitting = true;
    app.quit();
  });
  ipcMain.handle('win:panel', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender) || win;
    if (!w) return;
    w.setResizable(true);
    w.setMinimumSize(380, 540);
    w.setSize(420, 660);
    w.center();
  });
  ipcMain.handle('win:chat', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender) || win;
    if (!w) return;
    w.setResizable(true);
    w.setMinimumSize(760, 520);
    w.setSize(920, 640);
    w.center();
  });

  ipcMain.handle('app:info', () => ({
    model: { provider: MODEL.provider, id: MODEL.id, label: MODEL.label },
    keyOk: !!loadApiKey(),
    history: loadHistory(),
  }));

  ipcMain.handle('history:save', (e, h) => saveHistory(h));
  ipcMain.handle('history:clear', () => saveHistory([]));

  ipcMain.handle('agent:reply', async (e, payload) => {
    const { agentId, mode, history, userText, meName, extraContext } = payload || {};
    try {
      const system = agentsLib.systemPrompt(agentId, meName, mode === 'private' ? 'private' : undefined);
      let user;
      if (mode === 'private') user = agentsLib.privatePrompt(agentId, history, meName);
      else if (mode === 'review') user = agentsLib.reviewPrompt(agentId, payload.file || {}, payload.code || '', payload.output || '', meName);
      else if (mode === 'plan') user = agentsLib.planPrompt(agentId, payload.project || {}, payload.files || [], meName);
      else user = agentsLib.replyPrompt(agentId, history, userText, meName);
      if (extraContext && (!mode || mode === 'reply')) user += '\n\n' + String(extraContext).slice(0, 3600);
      if (agentId === 'laozhou' && mode !== 'plan') {
        const summary = learningSummaryText();
        if (summary) user += '\n\n' + summary;
      }
      const text = await callModel({
        system, user, reqId: payload && payload.reqId, sender: e.sender,
        maxTokens: 900,
      });
      if (!text) return { ok: false, error: '模型没有返回内容' };
      return { ok: true, text };
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err) };
    }
  });

  ipcMain.handle('private:open', (e, payload) => {
    const { agentId, meName } = payload || {};
    if (!agentsLib.getAgent(agentId)) return { ok: false, error: '未知成员' };
    const existing = privateWins.get(agentId);
    if (existing && !existing.isDestroyed()) { existing.focus(); return { ok: true, focused: true }; }
    const w = createPrivateWindow(agentId, meName);
    return { ok: !!w };
  });

  ipcMain.handle('private:history', (e, agentId) => loadPrivateHistory(agentId));

  ipcMain.handle('private:save', (e, payload) => {
    const { agentId, messages } = payload || {};
    if (!agentId) return false;
    return savePrivateHistory(agentId, messages || []);
  });

  ipcMain.handle('private:clear', (e, agentId) => {
    if (agentId) savePrivateHistory(agentId, []);
    return true;
  });
}

/* ---------- 项目工作台 ---------- */

const PROJECT_TEMPLATES = {
  python: 'main.py',
  node: 'main.js',
  web: 'index.html',
  c: 'main.c',
  cpp: 'main.cpp',
  blank: 'main.py',
};

const PROJECT_STARTERS = {
  python: {
    'main.py': '# 我的第一个 Python 项目\nprint("Hello, 编程学习群!")\n\n# 小任务:改一改,让它计算 1 + 2 + ... + 100 的和\n',
  },
  node: {
    'main.js': '// 我的第一个 Node.js 项目\nconsole.log("Hello, 编程学习群!");\n\n// 小任务:改一改,让它计算 1 + 2 + ... + 100 的和\n',
  },
  web: {
    'index.html': '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n  <meta charset="UTF-8">\n  <title>我的网页</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <h1>Hello, 编程学习群!</h1>\n  <p>点一下按钮试试:</p>\n  <button id="btn">点我</button>\n  <div id="out"></div>\n  <script src="app.js"></script>\n</body>\n</html>\n',
    'style.css': 'body { font-family: "Microsoft YaHei", sans-serif; margin: 40px; background: #eaf4fd; }\nh1 { color: #1b4f8a; }\nbutton { padding: 6px 16px; cursor: pointer; }\n',
    'app.js': 'let n = 0;\ndocument.querySelector("#btn").addEventListener("click", () => {\n  n += 1;\n  document.querySelector("#out").textContent = "点了 " + n + " 次";\n});\n',
  },
  c: {
    'main.c': '#include <stdio.h>\n\nint main() {\n    printf("Hello, 编程学习群!\\n");\n    return 0;\n}\n',
  },
  cpp: {
    'main.cpp': '#include <iostream>\n\nint main() {\n    std::cout << "Hello, 编程学习群!" << std::endl;\n    return 0;\n}\n',
  },
  blank: {
    'main.py': '# 空白项目:想写什么就写什么\nprint("Hello!")\n',
  },
};

function projectsRoot() {
  return path.join(app.getPath('userData'), 'projects');
}

function projectDir(id) {
  if (!/^[a-z0-9-]+$/.test(String(id || ''))) return null;
  return path.join(projectsRoot(), id);
}

function projectMetaPath(id) {
  const dir = projectDir(id);
  return dir ? path.join(dir, 'project.json') : null;
}

function listProjects() {
  const root = projectsRoot();
  if (!fs.existsSync(root)) return [];
  const out = [];
  for (const name of fs.readdirSync(root)) {
    const mp = path.join(root, name, 'project.json');
    try {
      if (fs.existsSync(mp)) {
        const m = JSON.parse(fs.readFileSync(mp, 'utf8'));
        if (m && m.id === name) out.push(m);
      }
    } catch (e) { /* ignore */ }
  }
  out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return out.map((m) => ({ id: m.id, name: m.name, template: m.template, createdAt: m.createdAt, updatedAt: m.updatedAt }));
}

function readProjectMeta(id) {
  const mp = projectMetaPath(id);
  if (!mp || !fs.existsSync(mp)) return null;
  try { return JSON.parse(fs.readFileSync(mp, 'utf8')); } catch (e) { return null; }
}

function writeProjectMeta(id, meta) {
  const mp = projectMetaPath(id);
  if (!mp) return null;
  meta.updatedAt = Date.now();
  fs.writeFileSync(mp, JSON.stringify(meta, null, 2));
  return meta;
}

function sanitizeFileName(name) {
  const base = path.basename(String(name || '').trim());
  if (!base || base.length > 64) return null;
  if (!/^[A-Za-z0-9_\-\u4e00-\u9fa5]+\.[A-Za-z0-9]{1,10}$/.test(base)) return null;
  return base;
}

function loadProject(id) {
  const meta = readProjectMeta(id);
  if (!meta) return null;
  const dir = projectDir(id);
  const files = {};
  for (const fname of meta.files || []) {
    try {
      const p = path.join(dir, fname);
      if (fs.existsSync(p)) files[fname] = fs.readFileSync(p, 'utf8');
    } catch (e) { files[fname] = ''; }
  }
  return { meta, files };
}

function createProject(payload) {
  const { name, template } = payload || {};
  const tpl = PROJECT_TEMPLATES[template] ? template : 'blank';
  const cleanName = String(name || '').trim().slice(0, 30) || '未命名项目';
  const id = 'p-' + Date.now().toString(36) + '-' + crypto.randomBytes(2).toString('hex');
  const dir = projectDir(id);
  fs.mkdirSync(dir, { recursive: true });
  const starters = PROJECT_STARTERS[tpl] || PROJECT_STARTERS.blank;
  const fileNames = Object.keys(starters);
  for (const fname of fileNames) fs.writeFileSync(path.join(dir, fname), starters[fname]);
  const meta = {
    id, name: cleanName, template: tpl, mainFile: PROJECT_TEMPLATES[tpl] || fileNames[0],
    files: fileNames, plan: '', lastReview: '', createdAt: Date.now(), updatedAt: Date.now(),
  };
  writeProjectMeta(id, meta);
  return { meta, files: Object.assign({}, starters) };
}

function saveProjectFile(id, name, content) {
  const meta = readProjectMeta(id);
  if (!meta) return { ok: false, error: '项目不存在' };
  const safe = sanitizeFileName(name);
  if (!safe || !(meta.files || []).includes(safe)) return { ok: false, error: '文件名不合法或不在项目内' };
  fs.writeFileSync(path.join(projectDir(id), safe), String(content == null ? '' : content));
  writeProjectMeta(id, meta);
  return { ok: true };
}

function addProjectFile(id, name) {
  const meta = readProjectMeta(id);
  if (!meta) return { ok: false, error: '项目不存在' };
  const safe = sanitizeFileName(name);
  if (!safe) return { ok: false, error: '文件名不合法:需要类似 utils.py / note.md 的名字' };
  if ((meta.files || []).includes(safe)) return { ok: false, error: '文件已存在' };
  meta.files.push(safe);
  fs.writeFileSync(path.join(projectDir(id), safe), '');
  writeProjectMeta(id, meta);
  return { ok: true, name: safe, meta };
}

function runProcess(cmd, args, cwd, timeoutMs) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let done = false;
    let timedOut = false;
    let timer = null;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(result);
    };
    let child;
    try {
      child = spawn(cmd, args, {
        cwd, windowsHide: true, shell: false,
        env: Object.assign({}, process.env, { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }),
      });
    } catch (e) {
      return resolve({ ok: false, error: '无法启动命令 ' + cmd + ':' + (e && e.message ? e.message : e) });
    }
    timer = setTimeout(() => {
      timedOut = true;
      try { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch (e) { /* ignore */ }
      try { child.kill(); } catch (e) { /* ignore */ }
    }, timeoutMs || 20000);
    child.stdout.on('data', (d) => { if (stdout.length < 30000) stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { if (stderr.length < 30000) stderr += d.toString('utf8'); });
    child.on('error', (e) => {
      finish({ ok: false, error: '找不到命令 ' + cmd + '(请确认已安装并在 PATH 中):' + (e && e.message ? e.message : e) });
    });
    child.on('close', (code) => {
      finish({
        ok: !timedOut && code === 0,
        code: code == null ? -1 : code,
        stdout: stdout.slice(0, 30000),
        stderr: stderr.slice(0, 30000),
        timedOut: !!timedOut,
        error: timedOut ? '运行超时(20 秒),已被强制结束' : '',
      });
    });
  });
}

async function runProjectFile(id, name) {
  const meta = readProjectMeta(id);
  if (!meta) return { ok: false, error: '项目不存在' };
  const safe = sanitizeFileName(name);
  if (!safe || !(meta.files || []).includes(safe)) return { ok: false, error: '文件不合法' };
  const dir = projectDir(id);
  const abs = path.join(dir, safe);
  if (!fs.existsSync(abs)) return { ok: false, error: '文件不存在' };
  const ext = path.extname(safe).toLowerCase();

  if (ext === '.html' || ext === '.htm') {
    try { await shell.openPath(abs); } catch (e) { /* ignore */ }
    return { ok: true, preview: true, command: '(浏览器打开)', note: '已在默认浏览器中打开这个网页;改完代码保存后再点一次运行刷新即可。' };
  }
  let cmd;
  let args;
  let label;
  if (ext === '.py') { cmd = 'python'; args = ['-u', safe]; label = 'python ' + safe; }
  else if (ext === '.js' || ext === '.mjs') { cmd = 'node'; args = [safe]; label = 'node ' + safe; }
  else if (ext === '.ps1') { cmd = 'powershell'; args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', safe]; label = 'powershell -File ' + safe; }
  else if (ext === '.bat' || ext === '.cmd') { cmd = 'cmd'; args = ['/d', '/s', '/c', safe]; label = 'cmd /c ' + safe; }
  else if (ext === '.sh') { cmd = 'bash'; args = [safe]; label = 'bash ' + safe; }
  else if (ext === '.c' || ext === '.cpp' || ext === '.cc') {
    const compiler = ext === '.c' ? 'gcc' : 'g++';
    const buildDir = path.join(dir, '.build');
    try { fs.mkdirSync(buildDir, { recursive: true }); } catch (e) { /* ignore */ }
    const exeRel = '.build/' + path.basename(safe, ext) + '.exe';
    const comp = await runProcess(compiler, [safe, '-o', exeRel], dir, 30000);
    if (!comp.ok) {
      return {
        ok: false, code: comp.code, stdout: comp.stdout || '', stderr: comp.stderr || '',
        error: comp.error || ('编译失败,退出码 ' + comp.code),
        command: `${compiler} ${safe} -o ${exeRel}`,
      };
    }
    const res = await runProcess(path.join(dir, exeRel), [], dir, 20000);
    return Object.assign({}, res, { command: `${compiler} ${safe} → ${exeRel}` });
  } else {
    return { ok: false, error: '这个文件类型还不支持直接运行(支持 .py .js .html .c .cpp .ps1 .bat .sh)' };
  }
  const res = await runProcess(cmd, args, dir, 20000);
  return Object.assign({}, res, { command: label });
}

function createProjectWindow(meName) {
  const w = new BrowserWindow({
    width: 1060,
    height: 730,
    minWidth: 860,
    minHeight: 580,
    frame: false,
    backgroundColor: '#D6E7F5',
    title: '项目工作台 - 编程学习群',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  w.loadFile(path.join(__dirname, 'project.html'), { query: { me: meName || '' } });
  w.on('closed', () => { if (projectWin === w) projectWin = null; });
  projectWin = w;
  return w;
}

function setupProjectIpc() {
  ipcMain.handle('project:open', (e, payload) => {
    const meName = (payload && payload.meName) || '';
    if (projectWin && !projectWin.isDestroyed()) { projectWin.focus(); return { ok: true, focused: true }; }
    projectWin = createProjectWindow(meName);
    return { ok: !!projectWin };
  });
  ipcMain.handle('project:list', () => listProjects());
  ipcMain.handle('project:create', (e, payload) => createProject(payload || {}));
  ipcMain.handle('project:load', (e, id) => loadProject(id));
  ipcMain.handle('project:saveFile', (e, payload) => saveProjectFile(payload && payload.id, payload && payload.name, payload && payload.content));
  ipcMain.handle('project:addFile', (e, payload) => addProjectFile(payload && payload.id, payload && payload.name));
  ipcMain.handle('project:saveMeta', (e, payload) => {
    const meta = readProjectMeta(payload && payload.id);
    if (!meta) return { ok: false, error: '项目不存在' };
    if (typeof payload.plan === 'string') meta.plan = payload.plan;
    if (typeof payload.lastReview === 'string') meta.lastReview = payload.lastReview;
    writeProjectMeta(meta.id, meta);
    return { ok: true };
  });
  ipcMain.handle('project:delete', (e, id) => {
    const dir = projectDir(id);
    if (!dir) return { ok: false, error: '项目不存在' };
    try { fs.rmSync(dir, { recursive: true, force: true }); return { ok: true }; }
    catch (err) { return { ok: false, error: String(err && err.message ? err.message : err) }; }
  });
  ipcMain.handle('project:run', (e, payload) => runProjectFile(payload && payload.id, payload && payload.name));
}

/* ---------- 窗口 ---------- */

/* ---------- 群空间(学习空间) ---------- */

function learningFile() {
  return userDataFile('learning.json');
}

function loadLearning() {
  try {
    const p = learningFile();
    if (fs.existsSync(p)) {
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (j && Array.isArray(j.topics)) return { topics: j.topics, activeTopicId: j.activeTopicId || (j.topics[0] && j.topics[0].id) || null };
    }
  } catch (e) { /* ignore */ }
  return { topics: [], activeTopicId: null };
}

function saveLearning(store) {
  try {
    fs.writeFileSync(learningFile(), JSON.stringify(store));
    return true;
  } catch (e) {
    return false;
  }
}

function learningSummaryText() {
  const store = loadLearning();
  if (!store.topics.length) return '';
  const topic = store.topics.find((t) => t.id === store.activeTopicId) || store.topics[0];
  if (!topic || !Array.isArray(topic.lessons) || !topic.lessons.length) return '';
  const curIdx = Math.max(0, Math.min(topic.currentLesson || 0, topic.lessons.length - 1));
  const cur = topic.lessons[curIdx];
  const done = topic.lessons.filter((l) => l.done).length;
  const next = topic.lessons[curIdx + 1];
  let line = `【学习档案】${'对方'}正在群空间的课表里学「${topic.title}」:共 ${topic.lessons.length} 课,已完成 ${done} 课,当前是第 ${curIdx + 1} 课「${cur.title}」(目标:${cur.goal || '—'})`;
  if (cur.done && next) line += `,下一课是「${next.title}」`;
  else if (cur.done && !next) line += ',课表已经全部学完';
  line += '。聊到学习安排时自然顺着这个进度说,不要从零重新排课。';
  return line;
}

function extractJson(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try { return JSON.parse(t); } catch (e) { /* try slice */ }
  const i = t.indexOf('{');
  const j = t.lastIndexOf('}');
  if (i >= 0 && j > i) {
    try { return JSON.parse(t.slice(i, j + 1)); } catch (e) { /* ignore */ }
  }
  throw new Error('模型返回的内容不是有效 JSON,请重试');
}

function normalizeSyllabus(obj) {
  if (!obj || !Array.isArray(obj.lessons)) throw new Error('课表格式不对,请重试');
  const lessons = obj.lessons
    .filter((l) => l && typeof l === 'object' && l.title)
    .map((l) => ({
      title: String(l.title).slice(0, 40),
      goal: String(l.goal || '').slice(0, 160),
      duration: String(l.duration || '20 分钟').slice(0, 20),
      practice: String(l.practice || '').slice(0, 200),
      done: false,
      lesson: null,
    }))
    .slice(0, 12);
  if (!lessons.length) throw new Error('课表是空的,请重试');
  return {
    title: String(obj.title || '未命名课程').slice(0, 30),
    overview: String(obj.overview || '').slice(0, 120),
    lessons,
  };
}

function normalizeLesson(obj) {
  if (!obj || !Array.isArray(obj.sections)) throw new Error('讲义格式不对,请重试');
  const sections = obj.sections
    .filter((s) => s && typeof s === 'object' && (s.heading || s.text || s.code))
    .map((s) => ({
      heading: String(s.heading || '').slice(0, 60),
      text: String(s.text || ''),
      code: String(s.code || ''),
      lang: String(s.lang || '').slice(0, 20),
      note: String(s.note || '').slice(0, 300),
    }));
  if (!sections.length) throw new Error('讲义内容为空,请重试');
  const keyPoints = Array.isArray(obj.keyPoints) ? obj.keyPoints.map((x) => String(x)).filter(Boolean).slice(0, 6) : [];
  const quiz = Array.isArray(obj.quiz)
    ? obj.quiz.filter((q) => q && typeof q === 'object').map((q) => ({ q: String(q.q || ''), a: String(q.a || '') })).filter((q) => q.q).slice(0, 5)
    : [];
  return { author: '小艾', sections, keyPoints, quiz };
}

function createSpaceWindow(meName) {
  const w = new BrowserWindow({
    width: 1040,
    height: 740,
    minWidth: 900,
    minHeight: 600,
    frame: false,
    backgroundColor: '#D6E7F5',
    title: 'QQ空间 - 编程学习群',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  w.loadFile(path.join(__dirname, 'space.html'), { query: { me: meName || '' } });
  w.on('closed', () => { if (spaceWin === w) spaceWin = null; });
  spaceWin = w;
  return w;
}

function setupSpaceIpc() {
  ipcMain.handle('space:ask', (e, payload) => {
    if (!win || win.isDestroyed()) return { ok: false, error: '聊天窗口没有打开' };
    try {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    } catch (err) { /* ignore */ }
    win.webContents.send('space:ask', payload || {});
    return { ok: true };
  });
  ipcMain.handle('space:open', (e, payload) => {
    const meName = (payload && payload.meName) || '';
    if (spaceWin && !spaceWin.isDestroyed()) { spaceWin.focus(); return { ok: true, focused: true }; }
    spaceWin = createSpaceWindow(meName);
    return { ok: !!spaceWin };
  });
  ipcMain.handle('space:load', () => loadLearning());
  ipcMain.handle('space:setActive', (e, topicId) => {
    const store = loadLearning();
    if (store.topics.some((t) => t.id === topicId)) {
      store.activeTopicId = topicId;
      saveLearning(store);
    }
    return store;
  });
  ipcMain.handle('space:createTopic', async (e, payload) => {
    const { goal, level, meName } = payload || {};
    if (!goal || !String(goal).trim()) return { ok: false, error: '先说要学什么' };
    try {
      const system = agentsLib.systemPrompt('laozhou', meName) + '\n【排课模式】这次只输出严格 JSON,不要聊天语气、不要名字前缀。';
      const text = await callModel({
        system,
        user: agentsLib.curriculumPrompt(String(goal).trim(), String(level || '').trim(), meName),
        maxTokens: 1400,
        temperature: 0.6,
        timeoutMs: 120000,
      });
      const parsed = normalizeSyllabus(extractJson(text));
      const store = loadLearning();
      const topic = {
        id: 'topic-' + Date.now().toString(36) + '-' + crypto.randomBytes(2).toString('hex'),
        title: parsed.title,
        overview: parsed.overview,
        lessons: parsed.lessons,
        currentLesson: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      store.topics.push(topic);
      store.activeTopicId = topic.id;
      saveLearning(store);
      return { ok: true, store, topicId: topic.id };
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err) };
    }
  });
  ipcMain.handle('space:generateLesson', async (e, payload) => {
    const { topicId, index, meName } = payload || {};
    const store = loadLearning();
    const topic = store.topics.find((t) => t.id === topicId);
    if (!topic) return { ok: false, error: '课程不存在' };
    const lesson = topic.lessons[index];
    if (!lesson) return { ok: false, error: '没有这一课' };
    try {
      const system = agentsLib.systemPrompt('xiaoai', meName) + '\n【写讲义模式】这次不是群聊发言,不受“1~3 句话、100 字以内”的限制,可以写完整的讲义;严格按用户要求只输出 JSON。';
      const text = await callModel({
        system,
        user: agentsLib.lessonPrompt(topic, lesson, index),
        maxTokens: 3400,
        temperature: 0.65,
        timeoutMs: 180000,
      });
      const body = normalizeLesson(extractJson(text));
      body.generatedAt = Date.now();
      lesson.lesson = body;
      topic.updatedAt = Date.now();
      saveLearning(store);
      return { ok: true, store, index };
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err) };
    }
  });
  ipcMain.handle('space:completeLesson', (e, payload) => {
    const { topicId, index, done } = payload || {};
    const store = loadLearning();
    const topic = store.topics.find((t) => t.id === topicId);
    if (!topic) return { ok: false, error: '课程不存在' };
    const lesson = topic.lessons[index];
    if (!lesson) return { ok: false, error: '没有这一课' };
    if (done && !lesson.lesson) return { ok: false, error: '先生成本课讲义再标记完成' };
    lesson.done = !!done;
    const firstUndone = topic.lessons.findIndex((l) => !l.done);
    topic.currentLesson = firstUndone >= 0 ? firstUndone : topic.lessons.length - 1;
    topic.updatedAt = Date.now();
    saveLearning(store);
    return { ok: true, store };
  });
  ipcMain.handle('space:deleteTopic', (e, topicId) => {
    const store = loadLearning();
    const idx = store.topics.findIndex((t) => t.id === topicId);
    if (idx < 0) return { ok: false, error: '课程不存在' };
    store.topics.splice(idx, 1);
    if (store.activeTopicId === topicId) store.activeTopicId = store.topics[0] ? store.topics[0].id : null;
    saveLearning(store);
    return { ok: true, store };
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 380,
    height: 300,
    frame: false,
    resizable: false,
    maximizable: false,
    backgroundColor: '#D9E9F7',
    title: 'QQ2005',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('close', async (e) => {
    if (isQuitting) return;
    e.preventDefault();
    let choice;
    try {
      choice = await dialog.showMessageBox(win, {
        type: 'question',
        title: 'QQ2005',
        message: '要退出 QQ2005,还是最小化到系统托盘?',
        detail: '最小化托盘后程序继续在后台运行,点击右下角托盘里的企鹅图标可以重新打开。',
        buttons: ['最小化到托盘', '退出应用', '取消'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      });
    } catch (err) {
      return;
    }
    if (!win || win.isDestroyed()) return;
    if (choice.response === 1) {
      isQuitting = true;
      app.quit();
    } else if (choice.response === 0) {
      if (tray) {
        win.hide();
        try {
          tray.displayBalloon({ title: 'QQ2005 学习版', content: '已最小化到系统托盘,点企鹅图标可以重新打开。' });
        } catch (err) { /* ignore */ }
      }
    }
  });
  win.on('closed', () => { win = null; });
  if (process.env.QQ_AUTOSHOT) setupAutoShot();
}

function createPrivateWindow(agentId, meName) {
  const agent = agentsLib.getAgent(agentId);
  if (!agent) return null;
  const w = new BrowserWindow({
    width: 570,
    height: 490,
    minWidth: 430,
    minHeight: 360,
    frame: false,
    backgroundColor: '#DCEBFA',
    title: '与 ' + agent.name + ' 聊天中',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  privateWins.set(agentId, w);
  w.loadFile(path.join(__dirname, 'private.html'), { query: { agent: agentId, me: meName || '' } });
  w.on('closed', () => {
    if (privateWins.get(agentId) === w) privateWins.delete(agentId);
  });
  return w;
}

/* 调试用:QQ_AUTOSHOT=login,main 自动截图到项目目录(不设该变量则不生效) */
/* ---------- 系统托盘 & 关闭确认 ---------- */

function showMainWindow() {
  if (!win || win.isDestroyed()) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function setupTray() {
  if (tray) return;
  try {
    tray = new Tray(path.join(__dirname, 'assets', 'icon.ico'));
    tray.setToolTip('QQ2005 学习版');
    const menu = Menu.buildFromTemplate([
      { label: '显示 QQ2005', click: showMainWindow },
      { type: 'separator' },
      { label: '退出 QQ2005', click: () => { isQuitting = true; app.quit(); } },
    ]);
    tray.setContextMenu(menu);
    tray.on('click', showMainWindow);
    tray.on('double-click', showMainWindow);
  } catch (e) {
    console.error('TRAY INIT FAIL', e);
    tray = null;
  }
}

function setupAutoShot() {
  const steps = (process.env.QQ_AUTOSHOT || '').split(',');
  win.webContents.once('did-finish-load', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await wait(900);
    const shoot = async (name) => {
      try {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(__dirname, name), img.toPNG());
        console.log('SHOT', name);
      } catch (e) { console.error('SHOT FAIL', name, e.message); }
    };
    if (steps.includes('login')) await shoot('shot-login.png');
    if (steps.includes('main')) {
      try { await win.webContents.executeJavaScript('window.__debugLogin && window.__debugLogin()'); } catch (e) { console.error(e); }
      await wait(2400);
      await shoot('shot-main.png');
      if (steps.includes('panelback')) {
        try { await win.webContents.executeJavaScript(`(() => { const b = document.querySelector('#btnBackPanel'); if (b) b.click(); })()`); } catch (e) { console.error(e); }
        await wait(700);
        await shoot('shot-panel-back.png');
      }
    }
    if (steps.includes('panel')) {
      try { await win.webContents.executeJavaScript('window.__debugPanelLogin && window.__debugPanelLogin()'); } catch (e) { console.error(e); }
      await wait(2600);
      await shoot('shot-panel.png');
    }
    if (steps.includes('slash')) {
      try {
        const r1 = await win.webContents.executeJavaScript(`(() => { const i = document.querySelector('#inputBox'); if (!i) return null; i.focus(); i.value = '/'; i.setSelectionRange(1, 1); i.dispatchEvent(new Event('input', { bubbles: true })); const m = document.querySelector('#slashMenu'); return { menu: !!(m && !m.classList.contains('hidden')), text: m ? m.textContent : '' }; })()`);
        await wait(300);
        await shoot('shot-slash-menu.png');
        const r2 = await win.webContents.executeJavaScript(`(() => { const i = document.querySelector('#inputBox'); i.value = '/c'; i.setSelectionRange(2, 2); i.dispatchEvent(new Event('input', { bubbles: true })); const m = document.querySelector('#slashMenu'); return { value: i.value, start: i.selectionStart, end: i.selectionEnd, menuHidden: !!(m && m.classList.contains('hidden')) }; })()`);
        await wait(300);
        await shoot('shot-slash-complete.png');
        console.log('SLASH TEST:', JSON.stringify(r1), JSON.stringify(r2));
        await win.webContents.executeJavaScript(`(() => { const i = document.querySelector('#inputBox'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      } catch (e) { console.error('SLASH TEST FAIL', e); }
    }
    if (steps.includes('chat')) {
      try {
        await win.webContents.executeJavaScript(`(async () => {
          const inp = document.querySelector('#inputBox');
          inp.value = '等差数列怎么求和?';
          document.querySelector('#sendBtn').click();
        })()`);
      } catch (e) { console.error(e); }
      await wait(Number(process.env.QQ_CHAT_WAIT || 14000));
      await shoot('shot-chat.png');
    }
    if (steps.includes('socratic')) {
      try {
        await win.webContents.executeJavaScript(`(() => { const inp = document.querySelector('#inputBox'); inp.value = '@林老师 递归是什么?为什么要用它?'; document.querySelector('#sendBtn').click(); })()`);
      } catch (e) { console.error(e); }
      await wait(Number(process.env.QQ_CHAT_WAIT || 14000));
      await shoot('shot-lin.png');
      try {
        const last = await win.webContents.executeJavaScript(`(() => { const els = document.querySelectorAll('#msgList .msg-bubble'); return els.length ? els[els.length - 1].textContent : ''; })()`);
        console.log('SOCRATIC REPLY:', String(last).replace(/\s+/g, ' ').slice(0, 200));
      } catch (e) { /* ignore */ }
    }
    if (steps.includes('clear')) {
      await wait(500);
      try {
        const before = await win.webContents.executeJavaScript(`document.querySelectorAll('#msgList .msg').length`);
        const deadline = Date.now() + Number(process.env.QQ_CLEAR_WAIT || 15000);
        while (Date.now() < deadline) {
          const active = await win.webContents.executeJavaScript(`document.querySelector('#typingLine') && document.querySelector('#typingLine').classList.contains('active')`);
          if (!active) break;
          await wait(400);
        }
        await win.webContents.executeJavaScript(`(() => { const inp = document.querySelector('#inputBox'); inp.value = '/clear'; document.querySelector('#sendBtn').click(); })()`);
        await wait(600);
        const after = await win.webContents.executeJavaScript(`document.querySelector('#msgList') ? document.querySelector('#msgList').textContent : ''`);
        console.log('CLEAR TEST before=' + before + ' after=' + String(after).replace(/\s+/g, ' ').slice(0, 120));
        await shoot('shot-clear.png');
      } catch (e) { console.error('CLEAR TEST FAIL', e); }
    }
    if (steps.includes('sound')) {
      try {
        const r = await win.webContents.executeJavaScript(`(async () => {
          const out = [];
          for (const n of ['msg', 'system', 'global', 'folder', 'call', 'ring']) {
            const a = new Audio('assets/sounds/' + n + '.wav');
            a.volume = 0.05;
            try {
              await a.play();
              await new Promise((res) => setTimeout(res, 60));
              out.push(n + ':OK(' + a.duration.toFixed(2) + 's)');
              a.pause();
            } catch (e) {
              out.push(n + ':ERR ' + (e && e.name ? e.name : e));
            }
          }
          const imgs = [...document.querySelectorAll('img.avatar-img')].map((i) => i.complete && i.naturalWidth > 0);
          out.push('avatars:' + imgs.filter(Boolean).length + '/' + imgs.length);
          return out.join(' | ');
        })()`);
        console.log('SOUND TEST:', r);
      } catch (e) { console.error('SOUND TEST FAIL', e); }
    }
    if (steps.includes('mention')) {
      try {
        await win.webContents.executeJavaScript(`(() => { const b = document.querySelector('#inputBox'); b.focus(); b.value = '@老'; b.setSelectionRange(2, 2); b.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      } catch (e) { console.error(e); }
      await wait(350);
      await shoot('shot-mention.png');
      try {
        const r = await win.webContents.executeJavaScript(`(() => { const b = document.querySelector('#inputBox'); const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); b.dispatchEvent(e); return b.value; })()`);
        console.log('MENTION RESULT:', JSON.stringify(r));
        const b2 = await win.webContents.executeJavaScript(`(() => { const b = document.querySelector('#inputBox'); b.value = ''; b.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      } catch (e) { console.error(e); }
      await wait(200);
    }
    if (steps.includes('menu')) {
      try { await win.webContents.executeJavaScript(`document.querySelector('.menu-btn[data-menu="tools"]').click()`); } catch (e) { console.error(e); }
      await wait(400);
      await shoot('shot-menu.png');
      try { await win.webContents.executeJavaScript(`document.dispatchEvent(new MouseEvent('mousedown', {bubbles:true}))`); } catch (e) { console.error(e); }
      await wait(200);
    }
    if (steps.includes('minihover')) {
      try {
        await win.webContents.executeJavaScript(`(() => { const el = document.querySelector('.member[data-agent="amo"]'); if (el) el.dispatchEvent(new MouseEvent('mouseenter')); })()`);
      } catch (e) { console.error(e); }
      await wait(500);
      await shoot('shot-miniprofile.png');
      try { await win.webContents.executeJavaScript(`document.querySelectorAll('.member').forEach((el) => el.dispatchEvent(new MouseEvent('mouseleave')))`); } catch (e) { /* ignore */ }
      await wait(150);
    }
    if (steps.includes('friend')) {
      try {
        await win.webContents.executeJavaScript(`document.querySelector('#btnAddFriend').click()`);
        await wait(500);
        await shoot('shot-addfriend.png');
        await win.webContents.executeJavaScript(`document.querySelectorAll('.af-add')[0].click()`);
        await win.webContents.executeJavaScript(`document.querySelectorAll('.af-add')[1].click()`);
        await wait(300);
        await win.webContents.executeJavaScript(`document.querySelector('.qq-addfriend .qp-close').click()`);
        await wait(300);
        await shoot('shot-friends.png');
        await win.webContents.executeJavaScript(`localStorage.removeItem('qq2005-friends')`);
      } catch (e) { console.error('FRIEND TEST FAIL', e); }
    }
    if (steps.includes('modal')) {
      try { await win.webContents.executeJavaScript(`window.__debugModal && window.__debugModal()`); } catch (e) { console.error(e); }
      await wait(600);
      await shoot('shot-modal.png');
      try { await win.webContents.executeJavaScript('window.__debugSettings && window.__debugSettings()'); } catch (e) { console.error(e); }
      await wait(500);
      await shoot('shot-settings.png');
    }
    if (steps.includes('private')) {
      try { await win.webContents.executeJavaScript('window.__debugPrivate && window.__debugPrivate()'); } catch (e) { console.error(e); }
      await wait(1500);
      const pw = privateWins.get('xiaoai');
      if (pw) {
        try {
          const img = await pw.webContents.capturePage();
          fs.writeFileSync(path.join(__dirname, 'shot-private.png'), img.toPNG());
          console.log('SHOT shot-private.png');
          if (steps.includes('privchat')) {
            await pw.webContents.executeJavaScript(`(() => {
              const i = document.querySelector('#pmInput');
              i.value = '你好呀,在吗?';
              document.querySelector('#pmSendBtn').click();
            })()`);
            await wait(Number(process.env.QQ_PRIVATE_WAIT || 20000));
            const img2 = await pw.webContents.capturePage();
            fs.writeFileSync(path.join(__dirname, 'shot-private-chat.png'), img2.toPNG());
            console.log('SHOT shot-private-chat.png');
          }
        } catch (e) { console.error('PRIVATE SHOT FAIL', e.message); }
      } else {
        console.log('PRIVATE WINDOW MISSING');
      }
    }
    if (steps.includes('project')) {
      try {
        await win.webContents.executeJavaScript(`window.qq.openProject && window.qq.openProject('测试同学')`);
      } catch (e) { console.error(e); }
      await wait(1500);
      if (projectWin && !projectWin.isDestroyed()) {
        const pshoot = async (name) => {
          try {
            const img = await projectWin.webContents.capturePage();
            fs.writeFileSync(path.join(__dirname, name), img.toPNG());
            console.log('SHOT', name);
          } catch (e) { console.error('PSHOT FAIL', e.message); }
        };
        await pshoot('shot-project.png');
        if (steps.includes('projectrun')) {
          try {
            await projectWin.webContents.executeJavaScript(`(async () => {
              if (window.__debugProjectDemo) await window.__debugProjectDemo();
              await new Promise((res) => setTimeout(res, 900));
              return 'demo-ready';
            })()`);
            console.log('PROJECT DEMO READY');
            await wait(500);
            await pshoot('shot-project-edit.png');
            await projectWin.webContents.executeJavaScript(`document.querySelector('#pwRunBtn').click()`);
            await wait(400);
            await pshoot('shot-project-confirm.png');
            await projectWin.webContents.executeJavaScript(`document.querySelector('#pwConfirmOk').click()`);
            await wait(1800);
            const out = await projectWin.webContents.executeJavaScript(`document.querySelector('#pwConsole').textContent`);
            console.log('RUN OUTPUT:', String(out).replace(/\s+/g, ' ').slice(0, 300));
            await pshoot('shot-project-run.png');
            if (steps.includes('projectreview')) {
              await projectWin.webContents.executeJavaScript(`document.querySelector('#pwReviewBtn').click()`);
              await wait(Number(process.env.QQ_PROJECT_WAIT || 20000));
              await pshoot('shot-project-review.png');
              const planClicked = await projectWin.webContents.executeJavaScript(`(() => { const b = document.querySelector('#pwPlanBtn'); if (b && !b.disabled) { b.click(); return true; } return false; })()`);
              if (planClicked) {
                await wait(Number(process.env.QQ_PROJECT_WAIT || 20000));
                await pshoot('shot-project-plan.png');
              }
            }
          } catch (e) { console.error('PROJECT RUN TEST FAIL', e); }
        }
      } else {
        console.log('PROJECT WINDOW MISSING');
      }
    }
    if (steps.includes('space')) {
      try {
        await win.webContents.executeJavaScript(`window.qq.openSpace && window.qq.openSpace('测试同学')`);
      } catch (e) { console.error(e); }
      await wait(1500);
      if (spaceWin && !spaceWin.isDestroyed()) {
        const sshoot = async (name) => {
          try {
            const img = await spaceWin.webContents.capturePage();
            fs.writeFileSync(path.join(__dirname, name), img.toPNG());
            console.log('SHOT', name);
          } catch (e) { console.error('SPACE SHOT FAIL', e.message); }
        };
        await sshoot('shot-space.png');
        if (steps.includes('spacecode')) {
          try {
            await spaceWin.webContents.executeJavaScript(`(() => { const c = document.querySelector('.sp-code-wrap'); if (c) c.scrollIntoView({ block: 'center' }); })()`);
          } catch (e) { console.error(e); }
          await wait(350);
          await sshoot('shot-space-code.png');
          try {
            await spaceWin.webContents.executeJavaScript(`(() => { const a = document.querySelector('#spArticle'); if (a) a.scrollTop = 0; })()`);
          } catch (e) { /* ignore */ }
          await wait(200);
        }
        if (steps.includes('spacesel')) {
          try {
            const selOk = await spaceWin.webContents.executeJavaScript(`(() => {
              const p = document.querySelector('.sp-section-text');
              if (!p) return false;
              const node = p.firstChild;
              if (!node || !node.textContent) return false;
              const range = document.createRange();
              range.setStart(node, 0);
              range.setEnd(node, Math.min(24, node.textContent.length));
              const s = window.getSelection();
              s.removeAllRanges();
              s.addRange(range);
              p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
              return true;
            })()`);
            await wait(600);
            const visible = await spaceWin.webContents.executeJavaScript(`(() => { const b = document.querySelector('#spSelAsk'); return !!(b && !b.classList.contains('hidden')); })()`);
            console.log('SPACE SEL READY:', selOk, visible);
            await sshoot('shot-space-sel.png');
            await spaceWin.webContents.executeJavaScript(`(() => { const b = document.querySelector('#spSelAsk'); if (b) b.click(); })()`);
          } catch (e) { console.error(e); }
          await wait(Number(process.env.QQ_CHAT_WAIT || 20000));
          try {
            const img = await win.webContents.capturePage();
            fs.writeFileSync(path.join(__dirname, 'shot-space-sel-ask.png'), img.toPNG());
            console.log('SHOT shot-space-sel-ask.png');
          } catch (e) { console.error(e); }
        }
        if (steps.includes('spacedone')) {
          try {
            await spaceWin.webContents.executeJavaScript(`window.__debugSpaceDone && window.__debugSpaceDone()`);
          } catch (e) { console.error(e); }
          await wait(800);
          try {
            const prog = await spaceWin.webContents.executeJavaScript(`document.querySelector('#spProgress') ? document.querySelector('#spProgress').textContent : ''`);
            console.log('SPACE AFTER DONE:', prog);
          } catch (e) { /* ignore */ }
          await sshoot('shot-space-done.png');
        }
        if (steps.includes('spacesummary')) {
          try {
            await win.webContents.executeJavaScript(`(() => { const i = document.querySelector('#inputBox'); i.value = '@老周 我下一步该学什么?'; document.querySelector('#sendBtn').click(); })()`);
          } catch (e) { console.error(e); }
          await wait(Number(process.env.QQ_CHAT_WAIT || 14000));
          try {
            const img = await win.webContents.capturePage();
            fs.writeFileSync(path.join(__dirname, 'shot-space-summary.png'), img.toPNG());
            console.log('SHOT shot-space-summary.png');
          } catch (e) { console.error(e); }
        }
        if (steps.includes('spaceask')) {
          try {
            const clicked = await spaceWin.webContents.executeJavaScript(`(() => { const b = document.querySelector('.sp-ask-btn'); if (b) { b.click(); return true; } return false; })()`);
            console.log('SPACE ASK CLICKED:', clicked);
          } catch (e) { console.error(e); }
          await wait(Number(process.env.QQ_CHAT_WAIT || 16000));
          try {
            const img = await win.webContents.capturePage();
            fs.writeFileSync(path.join(__dirname, 'shot-space-ask.png'), img.toPNG());
            console.log('SHOT shot-space-ask.png');
          } catch (e) { console.error(e); }
        }
        if (steps.includes('spacecreate')) {
          try {
            await spaceWin.webContents.executeJavaScript(`window.__debugSpaceCreate && window.__debugSpaceCreate('Redis 零基础', '零基础')`);
          } catch (e) { console.error(e); }
          let ok = false;
          const deadline1 = Date.now() + Number(process.env.QQ_SPACE_CREATE_WAIT || 60000);
          while (Date.now() < deadline1) {
            await wait(800);
            try {
              ok = await spaceWin.webContents.executeJavaScript(`!!document.querySelector('#spStartLesson') || (document.querySelector('#spFormTip') && document.querySelector('#spFormTip').classList.contains('err'))`);
            } catch (e) { /* ignore */ }
            if (ok) break;
          }
          console.log('SPACE CREATE DONE:', ok);
          await sshoot('shot-space-syllabus.png');
          if (ok) {
            try {
              await spaceWin.webContents.executeJavaScript(`window.__debugSpaceStartLesson && window.__debugSpaceStartLesson()`);
            } catch (e) { console.error(e); }
            let done = false;
            const deadline2 = Date.now() + Number(process.env.QQ_SPACE_LESSON_WAIT || 90000);
            while (Date.now() < deadline2) {
              await wait(1000);
              try {
                done = await spaceWin.webContents.executeJavaScript(`document.querySelectorAll('.sp-section').length > 0`);
              } catch (e) { /* ignore */ }
              if (done) break;
            }
            console.log('SPACE LESSON DONE:', done);
            await wait(400);
            await sshoot('shot-space-lesson.png');
          }
        }
      } else {
        console.log('SPACE WINDOW MISSING');
      }
    }
    app.quit();
  });
}

app.whenReady().then(() => {
  setupIpc();
  setupProjectIpc();
  setupSpaceIpc();
  createWindow();
  setupTray();
});

app.on('before-quit', () => { isQuitting = true; });

app.on('window-all-closed', () => {
  if (isQuitting || !tray) app.quit();
});
