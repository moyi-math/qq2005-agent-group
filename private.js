'use strict';

/* QQ 2005 风格私聊窗口(独立 Electron 窗口,每人与一个 Agent 一对一) */
(function () {
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const escapeHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad2 = (n) => String(n).padStart(2, '0');
  function fmtFull(ts) { const d = new Date(ts); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }
  function fmtClock(ts) { const d = new Date(ts); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; }
  function formatText(text) {
    let s = escapeHtml(text);
    s = s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    s = s.replace(/`([^`\n]+)`/g, '<span class="code">$1</span>');
    return s;
  }
  function avatarImg(file) {
    return `<img class="avatar-img" src="assets/avatars/${encodeURIComponent(file || 'me.webp')}" alt="" draggable="false">`;
  }

  const params = new URLSearchParams(location.search);
  const agentId = params.get('agent') || 'xiaoai';
  const agent = getAgent(agentId) || getAgent('xiaoai');
  let savedName = '爱学习的小明';
  try { savedName = localStorage.getItem('qq2005-name') || '爱学习的小明'; } catch (e) { /* ignore */ }
  const me = { name: (params.get('me') || '').trim() || savedName };

  const state = {
    messages: [],
    busy: false,
    awaiting: false,
    streamEls: {},
    soundOn: true,
    saveTimer: null,
  };
  try { state.soundOn = localStorage.getItem('qq2005-sound') !== '0'; } catch (e) { /* ignore */ }

  /* ---------- 音效 ---------- */
  const soundPools = {};
  function playSound(name, volume, force) {
    if (!state.soundOn && !force) return;
    const src = { msg: 'assets/sounds/msg.wav', system: 'assets/sounds/system.wav' }[name];
    if (!src) return;
    try {
      const pool = soundPools[name] || (soundPools[name] = []);
      let a = pool.find((x) => x.paused);
      if (!a) {
        if (pool.length < 3) { a = new Audio(src); a.preload = 'auto'; pool.push(a); }
        else a = pool[0];
      }
      try { a.currentTime = 0; } catch (e) { /* ignore */ }
      a.volume = volume == null ? 0.85 : volume;
      const p = a.play();
      if (p && typeof p.catch === 'function') p.catch(() => { /* ignore */ });
    } catch (e) { /* ignore */ }
  }

  /* ---------- 渲染 ---------- */
  let paintScheduled = false;
  function render() {
    if (paintScheduled) return;
    paintScheduled = true;
    requestAnimationFrame(() => { paintScheduled = false; paint(); });
  }

  function paint() {
    const list = $('#pmMsgList');
    const html = [];
    let lastTs = 0;
    if (!state.messages.length) {
      html.push(`<div class="msg-system">你与 ${escapeHtml(agent.name)} 的私聊已建立,说点什么吧~</div>`);
    }
    for (const m of state.messages) {
      if (m.from === 'system') {
        html.push(`<div class="msg-system">${escapeHtml(m.text)}</div>`);
        continue;
      }
      if (m.ts && (!lastTs || m.ts - lastTs > 5 * 60 * 1000)) {
        html.push(`<div class="msg-time">${fmtFull(m.ts)}</div>`);
        lastTs = m.ts;
      }
      if (m.from === 'me') {
        html.push(`<div class="msg me" data-mid="${escapeHtml(m.id)}">
          <div class="msg-avatar">${avatarImg('me.webp')}</div>
          <div class="msg-body">
            <div class="msg-meta"><span class="msg-name" style="color:#1b6fb5">${escapeHtml(me.name)}</span><span class="msg-inline-time">${fmtClock(m.ts)}</span></div>
            <div class="msg-bubble">${m.streaming ? escapeHtml(m.text) : formatText(m.text)}</div>
          </div>
        </div>`);
        continue;
      }
      const a = getAgent(m.from) || agent;
      const badge = a.badge && a.badge !== '成员' ? `<span class="msg-badge">${escapeHtml(a.badge)}</span>` : '';
      html.push(`<div class="msg ${m.streaming ? 'typing' : ''}" data-mid="${escapeHtml(m.id)}">
        <div class="msg-avatar">${avatarImg(a.avatar)}</div>
        <div class="msg-body">
          <div class="msg-meta"><span class="msg-name" style="color:${a.color}">${escapeHtml(a.name)}</span>${badge}<span class="msg-title">${escapeHtml(a.title)}</span><span class="msg-level">${a.level || ''}</span><span class="msg-inline-time">${fmtClock(m.ts)}</span></div>
          <div class="msg-bubble">${m.streaming ? escapeHtml(m.text) + '<span class="cursor">▍</span>' : formatText(m.text)}</div>
        </div>
      </div>`);
    }
    list.innerHTML = html.join('');
    list.scrollTop = list.scrollHeight;
  }

  function renderTyping() {
    const el = $('#pmTyping');
    if (state.awaiting) {
      el.innerHTML = `<span>${escapeHtml(agent.name)} 正在输入<b class="dots"><i>.</i><i>.</i><i>.</i></b></span>`;
      el.classList.add('active');
    } else {
      el.textContent = '';
      el.classList.remove('active');
    }
  }

  function scheduleSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => {
      const data = state.messages
        .filter((m) => m.from !== 'system' && !m.streaming && m.text)
        .map((m) => ({ id: m.id, from: m.from, text: m.text, ts: m.ts }));
      window.qq.privateSave(agentId, data);
    }, 350);
  }

  function historyForApi() {
    return state.messages
      .filter((m) => m.from !== 'system' && m.text && !m.streaming)
      .slice(-30)
      .map((m) => ({ from: m.from, text: m.text }));
  }

  function cleanReply(text) {
    let t = String(text || '').trim();
    const pre = [
      agent.name + '(' + agent.title + ')', agent.name + '（' + agent.title + '）',
      '【' + agent.name + '】', agent.name + ':', agent.name + '：',
    ];
    for (const p of pre) {
      if (t.startsWith(p)) { t = t.slice(p.length).trim(); break; }
    }
    return t;
  }

  /* ---------- 发送 ---------- */
  /* ---------- 斜杠命令补全(/c → /clear) ---------- */
  const PM_SLASH = [{ cmd: '/clear', desc: '清空私聊记录' }];
  let pmSlashOpen = false;
  let pmSlashDismissed = null;
  function closePmSlash() {
    pmSlashOpen = false;
    const menu = $('#pmCmdMenu');
    if (menu) { menu.classList.add('hidden'); menu.innerHTML = ''; }
  }
  function applyPmSlash(cmd) {
    const box = $('#pmInput');
    if (!box) return;
    box.value = cmd || '/clear';
    const len = box.value.length;
    box.setSelectionRange(len, len);
    box.focus();
    pmSlashDismissed = null;
    closePmSlash();
  }
  function updatePmSlash() {
    const box = $('#pmInput');
    const menu = $('#pmCmdMenu');
    if (!box || !menu) return;
    const value = box.value;
    if (!/^\/\S*$/.test(value) || value.length > 20) { pmSlashDismissed = null; closePmSlash(); return; }
    const lower = value.toLowerCase();
    const full = '/clear';
    if (lower.length >= 2 && lower !== full && full.startsWith(lower)) {
      if (pmSlashDismissed === value) return;
      const pos = box.selectionStart == null ? value.length : box.selectionStart;
      const selEnd = box.selectionEnd == null ? value.length : box.selectionEnd;
      if (pos !== value.length || selEnd !== value.length) return;
      box.value = full;
      try { box.setSelectionRange(value.length, full.length); } catch (e) { /* ignore */ }
      pmSlashDismissed = null;
      closePmSlash();
      return;
    }
    if (lower === full) { pmSlashDismissed = null; closePmSlash(); return; }
    if (pmSlashDismissed === value) { closePmSlash(); return; }
    const matches = PM_SLASH.filter((c) => c.cmd.startsWith(lower));
    if (!matches.length) { closePmSlash(); return; }
    pmSlashOpen = true;
    menu.innerHTML = matches.map((c, i) => `<div class="mention-item${i === 0 ? ' active' : ''}" data-cmd="${c.cmd}"><span class="slash-cmd">${c.cmd}</span><span class="slash-desc">${escapeHtml(c.desc)}</span></div>`).join('');
    menu.classList.remove('hidden');
  }

  async function send() {
    const input = $('#pmInput');
    const text = input.value.trim();
    if (!text || state.busy) return;
    if (/^\/clear$/i.test(text)) {
      input.value = '';
      state.messages = [];
      window.qq.privateClear(agentId);
      render();
      input.focus();
      return;
    }
    input.value = '';
    state.messages.push({ id: 'pm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6), from: 'me', text, ts: Date.now() });
    render();

    state.busy = true;
    state.awaiting = true;
    renderTyping();

    const reqId = 'preq-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
    const msg = { id: reqId, from: agentId, text: '', ts: Date.now(), streaming: true };
    state.messages.push(msg);
    state.streamEls[reqId] = msg;
    render();

    let res;
    try {
      res = await window.qq.agentReply({
        agentId,
        mode: 'private',
        history: historyForApi(),
        meName: me.name,
        reqId,
      });
    } catch (e) {
      res = { ok: false, error: String(e && e.message ? e.message : e) };
    }
    delete state.streamEls[reqId];
    state.awaiting = false;
    renderTyping();

    const idx = state.messages.indexOf(msg);
    if (!res || !res.ok) {
      if (idx >= 0) state.messages.splice(idx, 1);
      state.messages.push({ id: 'pms-' + Date.now(), from: 'system', text: `【${agent.name}】暂时没连上:${(res && res.error) || '未知错误'}`, ts: Date.now() });
      playSound('system', 0.7);
    } else {
      msg.text = cleanReply(res.text) || '……';
      msg.streaming = false;
      playSound('msg', 0.85);
    }
    state.busy = false;
    render();
    scheduleSave();
    input.focus();
  }

  /* ---------- 表情 / 抖动 ---------- */
  const EMOJIS = ['😄', '😂', '😭', '😡', '😱', '🤔', '😏', '😴', '👍', '❤️', '🎉', '✨', '🙏', '💪', '📚', '🔥'];
  function initEmoji() {
    const panel = $('#pmEmojiPanel');
    panel.innerHTML = EMOJIS.map((e) => `<span>${e}</span>`).join('');
    $$('span', panel).forEach((s) => s.addEventListener('click', () => {
      insertAtCursor(s.textContent);
      panel.classList.add('hidden');
    }));
  }
  function insertAtCursor(text) {
    const box = $('#pmInput');
    const start = box.selectionStart != null ? box.selectionStart : box.value.length;
    const end = box.selectionEnd != null ? box.selectionEnd : box.value.length;
    box.value = box.value.slice(0, start) + text + box.value.slice(end);
    const pos = start + text.length;
    box.setSelectionRange(pos, pos);
    box.focus();
  }
  function shakeIt() {
    const el = $('#privateApp');
    el.classList.remove('shaking');
    void el.offsetWidth;
    el.classList.add('shaking');
    setTimeout(() => el.classList.remove('shaking'), 450);
  }

  /* ---------- 初始化 ---------- */
  function initHeader() {
    $('#tbTitle').textContent = '与 ' + agent.name + ' 聊天中';
    document.title = '与 ' + agent.name + ' 聊天中';
    $('#pmAvatar').src = 'assets/avatars/' + encodeURIComponent(agent.avatar || 'me.webp');
    $('#pmName').textContent = agent.name;
    $('#pmName').style.color = agent.color;
    $('#pmTitle').textContent = agent.title;
    $('#pmLevel').textContent = agent.level || '';
    const badge = $('#pmBadge');
    if (agent.badge && agent.badge !== '成员') {
      badge.textContent = agent.badge;
      badge.classList.remove('hidden');
    }
    $('#pmSub').textContent = '私聊中 · 群友 ' + agent.name + '（' + agent.title + '）';
    $('#pmTip').textContent = '私聊 · 只有你与 ' + agent.name + ' 能看到';
    document.title = '与 ' + agent.name + ' 聊天中';
  }

  function bind() {
    $$('[data-win]').forEach((btn) => btn.addEventListener('click', () => {
      if (btn.dataset.win === 'minimize') window.qq.minimize();
      else if (btn.dataset.win === 'close') window.qq.close();
    }));
    $('#pmSendBtn').addEventListener('click', send);
    $('#pmCloseBtn').addEventListener('click', () => { $('#pmInput').value = ''; $('#pmInput').focus(); });
    const pmCmdMenu = $('#pmCmdMenu');
    if (pmCmdMenu) {
      pmCmdMenu.addEventListener('mousedown', (e) => {
        const item = e.target.closest('.mention-item');
        if (!item) return;
        e.preventDefault();
        applyPmSlash(item.dataset.cmd);
      });
    }
    $('#pmInput').addEventListener('input', updatePmSlash);
    $('#pmInput').addEventListener('compositionend', () => setTimeout(updatePmSlash, 0));
    $('#pmInput').addEventListener('keydown', (e) => {
      if (pmSlashOpen && !e.isComposing) {
        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyPmSlash('/clear'); return; }
        if (e.key === 'Escape') { e.preventDefault(); pmSlashDismissed = $('#pmInput').value; closePmSlash(); return; }
      }
      if (e.key === 'Tab' && !e.isComposing) {
        const box = $('#pmInput');
        if (box && box.value.toLowerCase() === '/clear' && box.selectionStart !== box.selectionEnd) {
          e.preventDefault();
          box.setSelectionRange(box.value.length, box.value.length);
          return;
        }
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
    });
    $('#pmEmojiBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      $('#pmEmojiPanel').classList.toggle('hidden');
    });
    document.addEventListener('mousedown', (e) => {
      const p = $('#pmEmojiPanel');
      if (!p || p.classList.contains('hidden')) return;
      if (!p.contains(e.target) && !e.target.closest('#pmEmojiBtn')) p.classList.add('hidden');
    });
    $('#pmShakeBtn').addEventListener('click', shakeIt);
    const soundBtn = $('#pmBtnSound');
    const syncSoundBtn = () => { soundBtn.textContent = '音效:' + (state.soundOn ? '开' : '关'); };
    syncSoundBtn();
    soundBtn.addEventListener('click', () => {
      state.soundOn = !state.soundOn;
      try { localStorage.setItem('qq2005-sound', state.soundOn ? '1' : '0'); } catch (e) { /* ignore */ }
      syncSoundBtn();
      if (state.soundOn) playSound('msg', 0.85, true);
    });
    $('#pmBtnClear').addEventListener('click', () => {
      if (state.busy) return;
      if (!window.confirm('确定清空与 ' + agent.name + ' 的私聊记录吗?')) return;
      state.messages = [];
      window.qq.privateClear(agentId);
      render();
    });
  }

  window.qq.onDelta(({ reqId, delta }) => {
    const msg = state.streamEls[reqId];
    if (!msg) return;
    msg.text += delta;
    render();
  });

  async function init() {
    initHeader();
    bind();
    initEmoji();
    let history = [];
    try { history = await window.qq.privateHistory(agentId); } catch (e) { history = []; }
    state.messages = (Array.isArray(history) ? history : [])
      .filter((m) => m && typeof m.text === 'string' && (m.from === 'me' || m.from === agentId))
      .map((m) => ({ id: m.id || ('ph-' + Math.random().toString(36).slice(2)), from: m.from, text: m.text, ts: m.ts || Date.now() }));
    render();
    $('#pmInput').focus();
  }

  init();
})();
