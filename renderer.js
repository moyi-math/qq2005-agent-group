'use strict';

(function () {
  /* ================= 工具 ================= */
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const escapeHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad2 = (n) => String(n).padStart(2, '0');
  const rand = (n) => Math.floor(Math.random() * n);

  function fmtFull(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  function fmtClock(ts) {
    const d = new Date(ts);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function formatText(text) {
    let s = escapeHtml(text);
    s = s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    s = s.replace(/`([^`\n]+)`/g, '<span class="code">$1</span>');
    return s;
  }

  /* ================= 头像(千禧年 QQ 经典系统头像) ================= */
  function avatarAgentSvg(agent) {
    const file = (agent && typeof agent.avatar === 'string') ? agent.avatar : 'me.webp';
    return `<img class="avatar-img" src="assets/avatars/${encodeURIComponent(file)}" alt="" draggable="false">`;
  }

  function avatarUserSvg() {
    return `<img class="avatar-img" src="assets/avatars/me.webp" alt="" draggable="false">`;
  }

  /* ================= 状态 ================= */
  const state = {
    me: { name: '爱学习的小明', qq: '10001', invisible: false },
    messages: [],
    busy: false,
    awaiting: null,
    soundOn: true,
    memberQuery: '',
    friends: [],
    saveTimer: null,
    lastActivity: Date.now(),
    keyOk: true,
    model: null,
    streamEls: {},
    started: false,
    debug: false,
  };

  const RANK = { xiaoai: 1, amo: 2, lin: 3, aze: 4, xiaochao: 5, laozhou: 6 };

  /* ================= 经典 QQ 音效 ================= */
  const SOUND_FILES = {
    msg: 'assets/sounds/msg.wav',
    system: 'assets/sounds/system.wav',
    global: 'assets/sounds/global.wav',
    folder: 'assets/sounds/folder.wav',
    call: 'assets/sounds/call.wav',
    ring: 'assets/sounds/ring.wav',
  };
  const soundPools = {};
  let audioCtx = null;

  function playSound(name, volume, force) {
    if (!state.soundOn && !force) return;
    const src = SOUND_FILES[name];
    if (!src) return;
    try {
      const pool = soundPools[name] || (soundPools[name] = []);
      let a = pool.find((x) => x.paused);
      if (!a) {
        if (pool.length < 4) { a = new Audio(src); a.preload = 'auto'; pool.push(a); }
        else a = pool[0];
      }
      try { a.currentTime = 0; } catch (e) { /* ignore */ }
      a.volume = volume == null ? 0.85 : volume;
      const p = a.play();
      if (p && typeof p.catch === 'function') p.catch(() => { /* 忽略自动播放限制 */ });
    } catch (e) { /* 忽略音频错误 */ }
  }

  /* 「窗口抖动」用 Web Audio 合成一个低沉三连“咚”(没有单独的原版 wav) */
  function playShakeSound(force) {
    if (!state.soundOn && !force) return;
    try {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return;
      if (!audioCtx) audioCtx = new Ctor();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const t0 = audioCtx.currentTime + 0.01;
      [0, 0.1, 0.2].forEach((off, i) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(150 - i * 14, t0 + off);
        osc.frequency.exponentialRampToValueAtTime(68, t0 + off + 0.16);
        gain.gain.setValueAtTime(0.0001, t0 + off);
        gain.gain.exponentialRampToValueAtTime(0.28, t0 + off + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.18);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(t0 + off);
        osc.stop(t0 + off + 0.22);
      });
    } catch (e) { /* ignore */ }
  }

  /* ================= 消息渲染 ================= */
  let paintScheduled = false;
  function renderMessages() {
    if (paintScheduled) return;
    paintScheduled = true;
    requestAnimationFrame(() => {
      paintScheduled = false;
      paintMessages();
    });
  }

  function paintMessages() {
    const list = $('#msgList');
    if (!list) return;
    const html = [];
    let lastTs = 0;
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
          <div class="msg-avatar">${avatarUserSvg(34)}</div>
          <div class="msg-body">
            <div class="msg-meta"><span class="msg-name" style="color:#1b6fb5">${escapeHtml(state.me.name)}</span><span class="msg-inline-time">${fmtClock(m.ts)}</span></div>
            <div class="msg-bubble">${m.streaming ? escapeHtml(m.text) : formatText(m.text)}</div>
          </div>
        </div>`);
        continue;
      }
      const a = getAgent(m.from);
      if (!a) {
        html.push(`<div class="msg-system">${escapeHtml(m.text)}</div>`);
        continue;
      }
      const badge = a.badge && a.badge !== '成员' ? `<span class="msg-badge">${escapeHtml(a.badge)}</span>` : '';
      html.push(`<div class="msg ${m.streaming ? 'typing' : ''}" data-mid="${escapeHtml(m.id)}">
        <div class="msg-avatar">${avatarAgentSvg(a, 34)}</div>
        <div class="msg-body">
          <div class="msg-meta"><span class="msg-name clickable" data-agent="${a.id}" title="点击查看资料 / 发私聊" style="color:${a.color}">${escapeHtml(a.name)}</span>${badge}<span class="msg-title">${escapeHtml(a.title)}</span><span class="msg-level">${a.level || ''}</span><span class="msg-inline-time">${fmtClock(m.ts)}</span></div>
          <div class="msg-bubble">${m.streaming ? escapeHtml(m.text) + '<span class="cursor">▍</span>' : formatText(m.text)}</div>
        </div>
      </div>`);
    }
    list.innerHTML = html.join('');
    $$('.msg-name.clickable', list).forEach((el) => el.addEventListener('click', () => openProfile(el.dataset.agent)));
    list.scrollTop = list.scrollHeight;
  }

  function renderTyping() {
    const el = $('#typingLine');
    if (!el) return;
    if (state.awaiting) {
      const a = getAgent(state.awaiting);
      el.innerHTML = `<span>${escapeHtml(a ? a.name : '群友')} 正在输入<b class="dots"><i>.</i><i>.</i><i>.</i></b></span>`;
      el.classList.add('active');
    } else if (state.busy) {
      el.innerHTML = `<span>群友们正在组织语言<b class="dots"><i>.</i><i>.</i><i>.</i></b></span>`;
      el.classList.add('active');
    } else {
      el.textContent = '';
      el.classList.remove('active');
    }
  }

  function renderMe() {
    $('#meName').textContent = state.me.name;
    $('#meAvatar').innerHTML = avatarUserSvg(44);
    $('#noticeText').textContent = GROUP.notice;
    $('#winTitle').textContent = 'QQ2005';
    const st = $('#meStatusText');
    const dot = $('#meDot');
    if (st) st.textContent = state.me.invisible ? '隐身' : '在线';
    if (dot) dot.classList.toggle('offline', !!state.me.invisible);
    const sign = $('#meSign');
    if (sign) sign.textContent = state.me.invisible ? '隐身中,假装不在…' : '每天进步一点点~';
  }

  function renderMembers() {
    const list = $('#memberList');
    const q = (state.memberQuery || '').trim().toLowerCase();
    const shown = AGENTS.filter((a) => !q || a.name.toLowerCase().includes(q) || a.title.toLowerCase().includes(q));
    list.innerHTML = shown.map((a) => `
      <div class="member" data-agent="${a.id}" title="点击查看资料 / 发私聊">
        <span class="member-avatar">${avatarAgentSvg(a, 22)}</span>
        <span class="member-name">${escapeHtml(a.name)}</span>
        <span class="member-dot"></span>
      </div>`).join('') || '<div class="member-empty">没有找到该成员</div>';
    $$('.member', list).forEach((el) => {
      el.addEventListener('click', () => { hideMiniProfile(); openProfile(el.dataset.agent); });
      el.addEventListener('mouseenter', () => { const ag = getAgent(el.dataset.agent); if (ag) showMiniProfile(ag, el); });
      el.addEventListener('mouseleave', hideMiniProfile);
    });
    $('#groupCount').textContent = `(${AGENTS.length}/${AGENTS.length})`;
    $('#memberTitle').textContent = `群成员 (${AGENTS.length}/${AGENTS.length})`;
    const oc = $('#onlineCount');
    if (oc) oc.textContent = `${AGENTS.length}/${AGENTS.length} 在线`;
    renderFriends();
  }

  /* ================= 历史 & 预置开场 ================= */
  function scheduleSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => {
      const data = state.messages
        .filter((m) => !m.streaming && m.text)
        .map((m) => ({ id: m.id, from: m.from, text: m.text, ts: m.ts }));
      window.qq.saveHistory(data);
    }, 400);
  }

  function seedMessages() {
    const now = Date.now();
    const lines = [
      ['system', '你(爱学习的小明)加入了本群。群号:520520'],
      ['laozhou', '同学们好!欢迎小明加入「编程学习群」🎉 咱们群不卷不装,每天敲一点代码,进步一点点就够啦。'],
      ['xiaoai', '欢迎欢迎~ 我是助教小艾,代码报错、看不懂的题都可以丢群里,我帮你一步步拆开讲明白!'],
      ['amo', '来了。刚扫完端口顺手进的群。电脑、网络的事丢这儿,能跑就行,别问违法的事。'],
      ['aze', '等等,楼上这出场也太装了吧?😏 那咋了,群里的气氛和刷题心态这块,我阿泽包了。兄弟你今天想学点啥?'],
      ['xiaochao', '已记笔记:新成员 小明 入群 ✍️ 建议大家养成“每天总结一个知识点”的习惯~'],
      ['lin', '我是启发导师林老师。我不直接给答案,只负责问你几个好问题——答案得你自己想出来,要不要先来一个?'],
    ];
    return lines.map(([from, text], i) => ({
      id: 'seed-' + i,
      from,
      text,
      ts: now - (lines.length - i) * 45000,
    }));
  }

  function historyForApi() {
    return state.messages
      .filter((m) => m.from !== 'system' && m.text && !m.streaming)
      .slice(-30)
      .map((m) => ({ from: m.from, text: m.text }));
  }

  function pushMessage(m) {
    const msg = Object.assign(
      { id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7), ts: Date.now() },
      m
    );
    state.messages.push(msg);
    renderMessages();
    return msg;
  }
  function pushSystem(text) {
    playSound('system', 0.7);
    return pushMessage({ from: 'system', text });
  }

  let toastTimer = null;
  function toast(text) {
    const el = $('#statusMsg');
    if (!el) return;
    el.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.textContent = '群聊已连接'; }, 2200);
  }

  /* ================= 选人 ================= */
  function pickResponders(text) {
    const mentioned = [];
    for (const a of AGENTS) {
      if (text.includes(a.name) || text.includes('@' + a.title)) mentioned.push(a.id);
    }
    if (mentioned.length) {
      const ids = [...new Set(mentioned)];
      if (ids.length === 1 && Math.random() < 0.4) {
        const others = AGENTS.filter((a) => !ids.includes(a.id));
        const extra = others[rand(others.length)];
        if (extra) ids.push(extra.id);
      }
      return ids.slice(0, 3).sort((x, y) => (RANK[x] || 9) - (RANK[y] || 9));
    }
    const lower = text.toLowerCase();
    const scored = AGENTS.map((a) => {
      let score = 0;
      for (const k of a.keywords) if (lower.includes(k)) score += 1;
      return { id: a.id, score };
    }).sort((x, y) => y.score - x.score);
    const primary = scored[0].score > 0 ? scored[0].id : (Math.random() < 0.65 ? 'xiaoai' : 'laozhou');
    const total = Math.random() < 0.6 ? 2 : 3;
    const chosen = [primary];
    const pool = scored.map((s) => s.id).filter((id) => id !== primary);
    while (chosen.length < total && pool.length) {
      const idx = Math.random() < 0.6 ? 0 : rand(pool.length);
      chosen.push(pool.splice(idx, 1)[0]);
    }
    return chosen.sort((x, y) => (RANK[x] || 9) - (RANK[y] || 9));
  }

  /* ================= Agent 回复 ================= */
  function cleanReply(text, agent) {
    let t = String(text || '').trim();
    const pre = [
      agent.name + '(' + agent.title + ')', agent.name + '（' + agent.title + '）',
      '【' + agent.name + '】', agent.name + ':', agent.name + '：',
      '@' + agent.title + ':', '@' + agent.title + '：',
    ];
    for (const p of pre) {
      if (t.startsWith(p)) { t = t.slice(p.length).trim(); break; }
    }
    return t;
  }

  async function runAgent(agentId, opts) {
    opts = opts || {};
    const agent = getAgent(agentId);
    if (!agent) return { ok: false, error: '未知成员' };
    const reqId = 'req-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
    const msg = { id: reqId, from: agentId, text: '', ts: Date.now(), streaming: true };
    state.awaiting = agentId;
    state.messages.push(msg);
    state.streamEls[reqId] = msg;
    renderTyping();
    renderMessages();

    let res;
    try {
      res = await window.qq.agentReply({
        agentId,
        mode: opts.mode || 'reply',
        history: historyForApi(),
        userText: opts.userText || '',
        meName: state.me.name,
        reqId,
        extraContext: opts.extraContext || '',
      });
    } catch (e) {
      res = { ok: false, error: String(e && e.message ? e.message : e) };
    }
    delete state.streamEls[reqId];
    state.awaiting = null;
    renderTyping();

    const idx = state.messages.indexOf(msg);
    if (!res || !res.ok) {
      if (idx >= 0) state.messages.splice(idx, 1);
      pushSystem(`【${agent.name}】暂时没连上:${(res && res.error) || '未知错误'}`);
      scheduleSave();
      return { ok: false, error: res && res.error };
    }
    msg.text = cleanReply(res.text, agent) || '……';
    msg.streaming = false;
    playSound('msg', 0.85);
    renderMessages();
    scheduleSave();
    return { ok: true, text: msg.text };
  }

  /* ================= @ 提及候选(敲 @ 后按昵称/拼音/职位过滤, ↑↓ 选, 回车/Tab/点击上屏) ================= */
  const AGENT_PINYIN = {
    laozhou: 'laozhou lz zhuren zr',
    xiaoai: 'xiaoai xa zhujiao zj',
    amo: 'amo',
    aze: 'aze',
    xiaochao: 'xiaochao xc weiyuan wy',
    lin: 'lin linlaoshi lls laoshi ls qifa qfdaoshi qfds',
  };
  let mentionOpen = false;
  let mentionItems = [];
  let mentionIndex = 0;
  let mentionQuery = null;
  let mentionDismissedValue = null;

  function closeMention() {
    mentionOpen = false;
    mentionItems = [];
    mentionIndex = 0;
    mentionQuery = null;
    const menu = $('#mentionMenu');
    if (menu) { menu.classList.add('hidden'); menu.innerHTML = ''; }
  }


  /* ================= 斜杠命令补全(/c → /clear) ================= */
  const SLASH_COMMANDS = [{ cmd: '/clear', desc: '清空聊天记录' }];
  let slashOpen = false;
  let slashDismissedValue = null;

  function closeSlash() {
    slashOpen = false;
    const menu = $('#slashMenu');
    if (menu) { menu.classList.add('hidden'); menu.innerHTML = ''; }
  }

  function applySlash(cmd) {
    const box = $('#inputBox');
    if (!box) return;
    box.value = cmd || '/clear';
    const len = box.value.length;
    box.setSelectionRange(len, len);
    box.focus();
    slashDismissedValue = null;
    closeSlash();
  }

  function updateSlash() {
    const box = $('#inputBox');
    const menu = $('#slashMenu');
    if (!box || !menu) return;
    const value = box.value;
    if (!/^\/\S*$/.test(value) || value.length > 20) { slashDismissedValue = null; closeSlash(); return; }
    const lower = value.toLowerCase();
    const full = '/clear';
    // 输入 /c、/cl… 立即补全成 /clear,并选中没打完的部分;继续打字或直接回车都行
    if (lower.length >= 2 && lower !== full && full.startsWith(lower)) {
      if (slashDismissedValue === value) return;
      const pos = box.selectionStart == null ? value.length : box.selectionStart;
      const selEnd = box.selectionEnd == null ? value.length : box.selectionEnd;
      if (pos !== value.length || selEnd !== value.length) return;
      box.value = full;
      try { box.setSelectionRange(value.length, full.length); } catch (e) { /* ignore */ }
      slashDismissedValue = null;
      closeSlash();
      return;
    }
    if (lower === full) { slashDismissedValue = null; closeSlash(); return; }
    if (slashDismissedValue === value) { closeSlash(); return; }
    const matches = SLASH_COMMANDS.filter((c) => c.cmd.startsWith(lower));
    if (!matches.length) { closeSlash(); return; }
    slashOpen = true;
    menu.innerHTML = matches.map((c, i) => `<div class="mention-item${i === 0 ? ' active' : ''}" data-cmd="${c.cmd}"><span class="slash-cmd">${c.cmd}</span><span class="slash-desc">${escapeHtml(c.desc)}</span></div>`).join('');
    menu.classList.remove('hidden');
  }

  function mentionContext(box) {
    const pos = box.selectionStart == null ? box.value.length : box.selectionStart;
    const before = box.value.slice(0, pos);
    const at = before.lastIndexOf('@');
    if (at < 0) return null;
    const prev = at > 0 ? before[at - 1] : '';
    if (prev && !/\s/.test(prev)) return null;
    const query = before.slice(at + 1);
    if (/\s/.test(query) || query.length > 12) return null;
    return { at, query, pos };
  }

  function renderMentionMenu() {
    const menu = $('#mentionMenu');
    if (!menu) return;
    menu.innerHTML = mentionItems.map((a, i) => `
      <div class="mention-item${i === mentionIndex ? ' active' : ''}" data-id="${a.id}">
        <img class="mention-avatar" src="assets/avatars/${encodeURIComponent(a.avatar)}" alt="">
        <span class="mention-name">${escapeHtml(a.name)}</span>
        <span class="mention-title">${escapeHtml(a.title)}</span>
      </div>`).join('');
    const active = menu.querySelector('.mention-item.active');
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
  }

  function updateMention() {
    const box = $('#inputBox');
    const menu = $('#mentionMenu');
    if (!box || !menu) return;
    const ctx = mentionContext(box);
    if (!ctx) { mentionDismissedValue = null; closeMention(); return; }
    if (mentionDismissedValue === box.value) { closeMention(); return; }
    mentionDismissedValue = null;
    if (ctx.query !== mentionQuery) { mentionQuery = ctx.query; mentionIndex = 0; }
    const q = ctx.query.toLowerCase();
    const items = AGENTS.filter((a) => {
      const hay = (a.name + ' ' + a.title + ' ' + (AGENT_PINYIN[a.id] || '')).toLowerCase();
      return !q || hay.includes(q);
    }).slice(0, 8);
    if (!items.length) { closeMention(); return; }
    mentionOpen = true;
    mentionItems = items;
    if (mentionIndex >= items.length) mentionIndex = 0;
    renderMentionMenu();
    menu.classList.remove('hidden');
  }

  function selectMention(agent) {
    const box = $('#inputBox');
    if (!box || !agent) { closeMention(); return; }
    const ctx = mentionContext(box);
    if (!ctx) { closeMention(); return; }
    const before = box.value.slice(0, ctx.at);
    const after = box.value.slice(ctx.pos);
    const insert = '@' + agent.name + ' ';
    box.value = before + insert + after;
    const caret = before.length + insert.length;
    box.setSelectionRange(caret, caret);
    box.focus();
    closeMention();
  }

  async function dispatchQuestion(text, extraContext) {
    const clean = String(text || '').trim();
    if (!clean) return;
    if (state.busy) { toast('等群友们把话说完再问嘛~'); return; }
    state.lastActivity = Date.now();
    pushMessage({ from: 'me', text: clean });
    state.busy = true;
    renderTyping();
    try {
      if (!state.keyOk) {
        pushSystem('未找到 API Key,群友暂时没法回复。请设置环境变量 OPENCODE_API_KEY,或在 ~/.pi/agent/auth.json 里配置 opencode-go 授权后重启客户端。');
        return;
      }
      const ids = pickResponders(clean);
      for (let i = 0; i < ids.length; i++) {
        await runAgent(ids[i], { userText: clean, mode: 'reply', extraContext: extraContext || '' });
        if (i < ids.length - 1) await sleep(450 + Math.random() * 650);
      }
    } finally {
      state.busy = false;
      state.awaiting = null;
      state.lastActivity = Date.now();
      renderTyping();
      scheduleSave();
      const input = $('#inputBox');
      if (input) input.focus();
    }
  }

  async function sendMessage() {
    const input = $('#inputBox');
    const text = input.value.trim();
    if (!text) return;
    if (/^\/clear$/i.test(text)) {
      if (state.busy || state.awaiting) { toast('等群友把话说完再清屏~'); return; }
      input.value = '';
      closeMention();
      clearChat();
      input.focus();
      return;
    }
    if (state.busy) { toast('等群友们把话说完再发嘛~'); return; }
    input.value = '';
    closeMention();
    await dispatchQuestion(text, '');
  }

  function askFromSpace(p) {
    if (!p || typeof p !== 'object') return;
    const selected = String(p.selectionText || '').trim();
    if (selected) {
      const no0 = Number(p.lessonIndex);
      const no = Number.isFinite(no0) ? (no0 + 1) + '' : '?';
      const oneLine = selected.replace(/\s+/g, ' ');
      const short = oneLine.length > 46 ? oneLine.slice(0, 46) + '…' : oneLine;
      const visible = `@小艾 @阿默 讲义里这段我没看懂:「${short}」能帮我讲讲吗?`;
      const extra = [
        '【来自群空间讲义的提问 · 选中的片段】',
        `课程:《${p.topicTitle || ''}》 第 ${no} 课「${p.lessonTitle || ''}」${p.sectionHeading ? ' · 小节:' + p.sectionHeading : ''}`,
        '用户选中的内容:\n' + selected.slice(0, 1600),
        p.sectionText ? '所在小节的讲义原文(供参考):\n' + String(p.sectionText).slice(0, 900) : '',
        p.sectionCode ? `该节代码示例(${p.sectionLang || 'code'}):\n` + String(p.sectionCode).slice(0, 600) : '',
        '用户选中了讲义里的这段内容,表示没看懂。请只针对选中的内容解释清楚(可以换比喻、分步或举例),不要大段复述整篇讲义,也不要反问“你哪里不懂”;保持群聊风格、简短自然。',
      ].filter((x) => x !== '').join('\n');
      dispatchQuestion(visible, extra);
      return;
    }
    if (!p || typeof p !== 'object') return;
    if (state.busy) { toast('等群友们把话说完再问嘛~'); return; }
    const no = Number(p.lessonIndex);
    const lessonNo = Number.isFinite(no) ? (no + 1) + '' : '?';
    const heading = p.sectionHeading || '这一节';
    const visible = `@小艾 @阿默 第 ${lessonNo} 课「${p.lessonTitle || ''}」的「${heading}」这一节我没太看懂,能换个方式再讲讲吗?`;
    const extra = [
      '【来自群空间讲义的提问】',
      `课程:《${p.topicTitle || ''}》 第 ${lessonNo} 课「${p.lessonTitle || ''}」`,
      `小节:${heading}`,
      p.sectionText ? '讲义原文:\n' + String(p.sectionText).slice(0, 1400) : '',
      p.sectionCode ? `代码示例(${p.sectionLang || 'code'}):\n` + String(p.sectionCode).slice(0, 900) : '',
      p.sectionNote ? '提醒:' + String(p.sectionNote).slice(0, 300) : '',
      '用户刚看完这一节,点了“这节没懂”。请结合上面这一节的内容,用更简单的话换个方式再讲一遍(可以换比喻、分步或举例子),不要重复整篇讲义,也不要反问“你哪里不懂”,直接讲最关键的地方;保持群聊风格、简短自然。',
    ].filter((x) => x !== '').join('\n');
    dispatchQuestion(visible, extra);
  }


  /* ================= 模态框 ================= */
  let modalActive = null;
  function openModal(bodyHtml, opts) {
    opts = opts || {};
    closeModal();
    const root = $('#modalRoot');
    const wrap = document.createElement('div');
    wrap.className = 'modal-mask';
    wrap.innerHTML = `<div class="modal" style="${opts.width ? 'width:' + opts.width + 'px' : ''}">
      <div class="modal-title"><span>${escapeHtml(opts.title || '提示')}</span><button class="modal-close">✕</button></div>
      <div class="modal-body">${bodyHtml}</div>
      ${opts.buttons && opts.buttons.length ? '<div class="modal-foot"></div>' : ''}
    </div>`;
    wrap.querySelector('.modal-close').addEventListener('click', closeModal);
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) closeModal(); });
    root.appendChild(wrap);
    modalActive = wrap;
    if (opts.buttons && opts.buttons.length) {
      const foot = wrap.querySelector('.modal-foot');
      opts.buttons.forEach((b) => {
        const el = document.createElement('button');
        el.className = b.cls || 'xp-btn';
        el.textContent = b.text;
        el.addEventListener('click', b.onClick);
        foot.appendChild(el);
      });
    }
    return wrap;
  }
  function closeModal() {
    if (modalActive) { modalActive.remove(); modalActive = null; }
  }

  let miniProfileEl = null;
  function hideMiniProfile() {
    if (miniProfileEl) { miniProfileEl.remove(); miniProfileEl = null; }
  }
  function showMiniProfile(agent, el) {
    if (!agent) return;
    hideMiniProfile();
    const p = agent.profile || {};
    const parts = [];
    if (p.qq) parts.push('QQ:' + p.qq);
    if (p.sex) parts.push(p.sex + (p.age ? ' ' + p.age + '岁' : ''));
    if (p.city) parts.push(p.city);
    const tip = document.createElement('div');
    tip.className = 'qq-mini-profile';
    tip.innerHTML = `
      <div class="qmp-avatar">${avatarAgentSvg(agent, 48)}</div>
      <div class="qmp-body">
        <div class="qmp-name" style="color:${agent.color || '#1b4f8a'}">${escapeHtml(agent.name)}${agent.badge && agent.badge !== '成员' ? `<span class="msg-badge">${escapeHtml(agent.badge)}</span>` : ''}</div>
        <div class="qmp-meta">${escapeHtml(parts.join(' · '))}</div>
        <div class="qmp-sign">${escapeHtml(p.sign || '')}</div>
        <div class="qmp-foot">点击查看详细资料 · 可发私聊</div>
      </div>`;
    document.body.appendChild(tip);
    const r = el.getBoundingClientRect();
    let left = r.right + 8;
    if (left + tip.offsetWidth > window.innerWidth - 4) left = r.left - tip.offsetWidth - 8;
    let top = r.top - 4;
    if (top + tip.offsetHeight > window.innerHeight - 6) top = window.innerHeight - tip.offsetHeight - 6;
    if (top < 4) top = 4;
    tip.style.left = Math.max(4, left) + 'px';
    tip.style.top = top + 'px';
    miniProfileEl = tip;
  }

  function openProfile(agentId) {
    const a = getAgent(agentId);
    if (!a) return;
    hideMiniProfile();
    const p = a.profile || {};
    closeModal();
    const root = $('#modalRoot');
    const wrap = document.createElement('div');
    wrap.className = 'modal-mask profile-mask';
    const badge = a.badge && a.badge !== '成员' ? `<span class="msg-badge">${escapeHtml(a.badge)}</span>` : '';
    wrap.innerHTML = `
      <div class="qq-profile" role="dialog" aria-label="${escapeHtml(a.name)} 的资料">
        <div class="qp-titlebar">
          <div class="qp-title-left"><img class="tb-logo-img" src="assets/avatars/me.webp" alt="" draggable="false"><span class="qp-title">查看资料 - ${escapeHtml(a.name)}</span></div>
          <button class="qp-close" title="关闭">✕</button>
        </div>
        <div class="qp-body">
          <div class="qp-header">
            <div class="qp-avatar">${avatarAgentSvg(a, 64)}</div>
            <div class="qp-headinfo">
              <div class="qp-name-line">
                <span class="qp-name" style="color:${a.color}">${escapeHtml(a.name)}</span>${badge}
                <span class="qp-level">${a.level || ''}</span>
              </div>
              <div class="qp-title-line">${escapeHtml(a.title)}</div>
              <div class="qp-sign">${escapeHtml(p.sign || '')}</div>
              <div class="qp-status"><span class="dot"></span>在线 · QQ ${escapeHtml(p.qq || '')}</div>
            </div>
            <div class="qp-side">
              <div class="qp-side-item" data-side="QQ空间">QQ 空间</div>
              <div class="qp-side-item" data-side="QQ秀">QQ 秀</div>
              <div class="qp-side-item" data-side="QQ音乐">QQ 音乐</div>
            </div>
          </div>
          <div class="qp-section"><span class="qp-sec-title">基本资料</span><span class="qp-sec-icon">▣</span></div>
          <table class="qp-grid">
            <tr><th>QQ 号码</th><td>${escapeHtml(p.qq || '')}</td><th>QQ 等级</th><td class="qp-gold">${a.level || ''}</td></tr>
            <tr><th>昵称</th><td>${escapeHtml(a.name)}</td><th>性别</th><td>${escapeHtml(p.sex || '保密')}</td></tr>
            <tr><th>年龄</th><td>${p.age != null ? p.age + ' 岁' : '保密'}</td><th>星座</th><td>${escapeHtml(p.zodiac || '未知')}</td></tr>
            <tr><th>所在地</th><td>${escapeHtml(p.city || '未知')}</td><th>血型</th><td>${escapeHtml(p.blood || '未知')}</td></tr>
            <tr><th>群内身份</th><td>${escapeHtml(a.title)}</td><th>擅长</th><td>${escapeHtml(p.tag || '')}</td></tr>
          </table>
          <div class="qp-section"><span class="qp-sec-title">个人说明</span><span class="qp-sec-icon">✎</span></div>
          <div class="qp-intro">${escapeHtml(a.intro)}</div>
          <div class="qp-tags">${(p.tags || []).map((t) => `<span class="qp-tag">${escapeHtml(t)}</span>`).join('')}</div>
        </div>
        <div class="qp-foot">
          <button class="qp-btn primary" data-act="msg">发消息</button>
          ${isFriend(a.id) ? '<button class="qp-btn" data-act="remove">删除好友</button>' : '<button class="qp-btn" data-act="add">加为好友</button>'}
          <button class="qp-btn" data-act="gift">送礼物</button>
          <button class="qp-btn" data-act="close">关闭</button>
        </div>
      </div>`;
    root.appendChild(wrap);
    modalActive = wrap;
    const close = () => closeModal();
    wrap.querySelector('.qp-close').addEventListener('click', close);
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
    wrap.querySelector('.qp-foot').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'close') close();
      else if (act === 'msg') { close(); openPrivate(a); }
      else if (act === 'add') { addFriend(a.id); close(); toast(`已添加「${a.name}」为好友,在左侧「我的好友」里可以找到 TA~`); }
      else if (act === 'remove') { removeFriend(a.id); close(); toast(`已把「${a.name}」从好友列表移除`); }
      else if (act === 'gift') { close(); toast(`给 ${a.name} 送了一颗小星星 ✨`); }
    });
    wrap.querySelectorAll('.qp-side-item').forEach((el) => el.addEventListener('click', () => {
      close();
      toast(`「${el.dataset.side}」是怀旧装饰,当年点开就要加载半天~`);
    }));
  }

  function mention(a) {
    const box = $('#inputBox');
    const cur = box.value;
    const prefix = cur && !/\s$/.test(cur) ? ' ' : '';
    box.value = cur + prefix + '@' + a.name + ' ';
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }

  async function openPrivate(agent) {
    if (!agent) return;
    try {
      const r = await window.qq.openPrivate(agent.id, state.me.name);
      if (r && r.ok === false) toast('打不开私聊窗口:' + (r.error || ''));
    } catch (e) { toast('打不开私聊窗口'); }
  }

  /* ================= 我的好友 ================= */
  function isFriend(id) {
    return state.friends.includes(id);
  }
  function saveFriends() {
    try { localStorage.setItem('qq2005-friends', JSON.stringify(state.friends)); } catch (e) { /* ignore */ }
  }
  function addFriend(id) {
    if (!getAgent(id) || isFriend(id)) return false;
    state.friends.push(id);
    saveFriends();
    renderFriends();
    return true;
  }
  function removeFriend(id) {
    const i = state.friends.indexOf(id);
    if (i < 0) return false;
    state.friends.splice(i, 1);
    saveFriends();
    renderFriends();
    return true;
  }

  function renderFriends() {
    const list = $('#friendList');
    if (!list) return;
    const q = (state.memberQuery || '').trim().toLowerCase();
    const all = state.friends.map(getAgent).filter(Boolean);
    const shown = all.filter((a) => {
      if (!q) return true;
      const p = a.profile || {};
      return a.name.toLowerCase().includes(q) || a.title.toLowerCase().includes(q) || String(p.qq || '').includes(q);
    });
    if (!all.length) {
      list.innerHTML = '<div class="friend-empty">还没有好友<br>点上方 ＋ 查找/添加好友</div>';
    } else if (!shown.length) {
      list.innerHTML = '<div class="friend-empty">没有找到该好友</div>';
    } else {
      list.innerHTML = shown.map((a) => {
        const p = a.profile || {};
        return `<div class="friend" data-agent="${a.id}" title="点击查看资料 / 发消息">
          <span class="friend-avatar">${avatarAgentSvg(a, 26)}</span>
          <span class="friend-info">
            <span class="friend-name" style="color:${a.color}">${escapeHtml(a.name)}<span class="friend-dot"></span></span>
            <span class="friend-sign">${escapeHtml(p.sign || a.title)}</span>
          </span>
        </div>`;
      }).join('');
      $$('.friend', list).forEach((el) => {
        el.addEventListener('click', () => { hideMiniProfile(); openProfile(el.dataset.agent); });
        el.addEventListener('mouseenter', () => { const ag = getAgent(el.dataset.agent); if (ag) showMiniProfile(ag, el); });
        el.addEventListener('mouseleave', hideMiniProfile);
      });
    }
    const fc = $('#friendCount');
    if (fc) fc.textContent = `${state.friends.length}/${AGENTS.length}`;
  }

  function openAddFriend() {
    hideMiniProfile();
    closeModal();
    const root = $('#modalRoot');
    const wrap = document.createElement('div');
    wrap.className = 'modal-mask';
    wrap.innerHTML = `
      <div class="qq-profile qq-addfriend" role="dialog">
        <div class="qp-titlebar">
          <div class="qp-title-left"><img class="tb-logo-img" src="assets/avatars/me.webp" alt="" draggable="false"><span class="qp-title">查找/添加好友</span></div>
          <button class="qp-close" title="关闭">✕</button>
        </div>
        <div class="af-body">
          <div class="af-search-row">
            <span class="af-label">QQ 号码/昵称</span>
            <input id="afQuery" class="af-input" placeholder="输入 QQ 号或昵称,如 5205003 / 阿默" spellcheck="false">
            <button id="afSearchBtn" class="qp-btn primary">查找</button>
          </div>
          <div class="qp-section"><span class="qp-sec-title">可能认识的人(群里的同学)</span><span class="qp-sec-icon">✚</span></div>
          <div id="afResults" class="af-results"></div>
          <div class="af-tip" id="afTip">加为好友后,可以在左侧「我的好友」里看到 TA、查看资料和发私聊。</div>
        </div>
        <div class="qp-foot"><button class="qp-btn" data-act="close">关闭</button></div>
      </div>`;
    root.appendChild(wrap);
    modalActive = wrap;
    const close = () => closeModal();
    wrap.querySelector('.qp-close').addEventListener('click', close);
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
    wrap.querySelector('[data-act="close"]').addEventListener('click', close);

    function paintResults() {
      const q = ($('#afQuery', wrap).value || '').trim().toLowerCase();
      const results = AGENTS.filter((a) => {
        if (!q) return true;
        const p = a.profile || {};
        return a.name.toLowerCase().includes(q) || a.title.toLowerCase().includes(q) || String(p.qq || '').includes(q);
      });
      const box = $('#afResults', wrap);
      if (!results.length) {
        box.innerHTML = '<div class="af-empty">没有找到符合条件的用户<br>试试群成员的昵称或 QQ 号(5205001 ~ 5205007)</div>';
        return;
      }
      box.innerHTML = results.map((a) => {
        const p = a.profile || {};
        const added = isFriend(a.id);
        return `<div class="af-row" data-agent="${a.id}">
          <span class="af-avatar">${avatarAgentSvg(a, 36)}</span>
          <span class="af-info">
            <span class="af-name"><b style="color:${a.color}">${escapeHtml(a.name)}</b><span class="friend-dot"></span><span class="af-qq">QQ:${escapeHtml(p.qq || '')}</span></span>
            <span class="af-sign">${escapeHtml(p.sign || a.title)}</span>
          </span>
          <button class="qp-btn ${added ? '' : 'primary'} af-add" data-agent="${a.id}" ${added ? 'disabled' : ''}>${added ? '已添加' : '加为好友'}</button>
        </div>`;
      }).join('');
      $$('.af-add', box).forEach((b) => b.addEventListener('click', () => {
        const id = b.dataset.agent;
        const a = getAgent(id);
        if (addFriend(id) && a) {
          b.textContent = '已添加';
          b.disabled = true;
          b.classList.remove('primary');
          const tip = $('#afTip', wrap);
          if (tip) tip.textContent = `已添加好友「${a.name}」,可在左侧「我的好友」里查看 TA 的资料或发私聊。`;
        }
      }));
    }

    $('#afSearchBtn', wrap).addEventListener('click', paintResults);
    $('#afQuery', wrap).addEventListener('input', paintResults);
    $('#afQuery', wrap).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); paintResults(); } });
    paintResults();
    const inp = $('#afQuery', wrap);
    if (inp) inp.focus();
  }

  function openMembersModal() {
    const html = AGENTS.map((a) => `
      <div class="field-row" style="cursor:pointer; padding:3px 0; border-bottom:1px dotted #c9c9b8;" data-agent="${a.id}">
        <span class="member-avatar">${avatarAgentSvg(a, 26)}</span>
        <span style="flex:1"><b style="color:${a.color}">${escapeHtml(a.name)}</b> · ${escapeHtml(a.title)} <span class="msg-badge">${escapeHtml(a.badge)}</span></span>
      </div>`).join('');
    const wrap = openModal(html, {
      title: `群成员 (${AGENTS.length}/${AGENTS.length}) - ${GROUP.name}`,
      buttons: [{ text: '关闭', onClick: closeModal }],
    });
    $$('[data-agent]', wrap).forEach((el) => el.addEventListener('click', () => { closeModal(); openProfile(el.dataset.agent); }));
  }

  function openSettings() {
    const modelLabel = state.model ? state.model.label : 'opencode-go │ deepseek-v4.1-flash';
    const html = `
      <div class="field-row"><b>当前模型：</b><span>${escapeHtml(modelLabel)}</span></div>
      <div class="field-row"><b>API Key：</b><span style="color:${state.keyOk ? '#1e8a3c' : '#c0392b'}">${state.keyOk ? '已检测到' : '未找到'}</span></div>
      <div class="field-row"><label><input type="checkbox" id="setSound" ${state.soundOn ? 'checked' : ''}> 开启提示音效(经典 QQ 音效)</label></div>
      <div class="field-row sfx-row"><span style="color:#666">试听:</span>
        <button class="xp-btn mini" data-sfx="msg">滴滴</button>
        <button class="xp-btn mini" data-sfx="system">系统</button>
        <button class="xp-btn mini" data-sfx="global">敲门</button>
        <button class="xp-btn mini" data-sfx="folder">切组</button>
        <button class="xp-btn mini" data-sfx="shake">抖动</button>
      </div>`;
    const wrap = openModal(html, {
      title: '群设置 - ' + GROUP.name,
      width: 330,
      buttons: [
        { text: '清空聊天记录', onClick: () => { closeModal(); clearChat(); } },
        { text: '关闭', onClick: closeModal },
      ],
    });
    const chkSound = $('#setSound', wrap);
    chkSound.addEventListener('change', () => {
      state.soundOn = chkSound.checked;
      try { localStorage.setItem('qq2005-sound', chkSound.checked ? '1' : '0'); } catch (e) { /* ignore */ }
      if (state.soundOn) playSound('msg', 0.85);
      toast(state.soundOn ? '已开启提示音效' : '已关闭提示音效');
    });
    $$('[data-sfx]', wrap).forEach((b) => b.addEventListener('click', () => {
      const n = b.dataset.sfx;
      if (n === 'shake') playShakeSound(true);
      else playSound(n, 0.85, true);
    }));
  }

  function openNotice() {
    playSound('system', 0.7);
    openModal(`
      <div style="font-weight:bold; color:#1b4f8a; margin-bottom:6px;">【群公告】</div>
      <div style="line-height:1.8; background:#fff; border:1px solid #C3C9D4; padding:8px 10px;">
        ${escapeHtml(GROUP.notice)}<br>
        群号:${GROUP.number} · 编程学习群,由 6 位学习型 Agent 组成<br>
        · 直接在下面输入问题,群友会按各自的擅长的领域来回答<br>
        · 输入 @ 会弹出成员候选,继续打字(如 @老)自动筛选,↑↓ 选、回车/Tab/点击上屏<br>
        · 群空间:点左下「空间」,让老周排课表,一课一课看讲义、记要点、做练习<br>
        · 点击右侧成员头像可以查看资料<br>
      </div>`, { title: '群公告 - ' + GROUP.name, width: 320, buttons: [{ text: '关闭', onClick: closeModal }] });
  }

  function clearChat() {
    if (state.busy || state.awaiting) { toast('等群友说完再清屏~'); return; }
    state.messages = [{ id: 'sys-' + Date.now(), from: 'system', text: '聊天记录已清空。', ts: Date.now() }];
    renderMessages();
    window.qq.clearHistory();
    scheduleSave();
  }

  /* ================= 表情 / 抖动 / 总结 ================= */
  const EMOJIS = ['😄', '😂', '😭', '😡', '😱', '🤔', '😏', '😴', '👍', '❤️', '🎉', '✨', '🙏', '💪', '📚', '🔥'];

  function initEmojiPanel() {
    const panel = $('#emojiPanel');
    panel.innerHTML = EMOJIS.map((e) => `<span>${e}</span>`).join('');
    $$('span', panel).forEach((s) => s.addEventListener('click', () => {
      insertAtCursor(s.textContent);
      panel.classList.add('hidden');
    }));
  }

  function insertAtCursor(text) {
    const box = $('#inputBox');
    const start = box.selectionStart != null ? box.selectionStart : box.value.length;
    const end = box.selectionEnd != null ? box.selectionEnd : box.value.length;
    box.value = box.value.slice(0, start) + text + box.value.slice(end);
    const pos = start + text.length;
    box.setSelectionRange(pos, pos);
    box.focus();
  }

  function shakeWindow() {
    const el = $('#mainPage');
    el.classList.remove('shaking');
    void el.offsetWidth;
    el.classList.add('shaking');
    playShakeSound();
    setTimeout(() => el.classList.remove('shaking'), 450);
  }

  function askSummary() {
    if (state.busy) { toast('等群友把话说完再总结~'); return; }
    const box = $('#inputBox');
    box.value = '@小抄 帮大家总结一下刚才聊的重点';
    sendMessage();
  }

  function toggleSoftKeyboard() {
    const panel = $('#softKeyboard');
    if (!panel) return;
    if (panel.classList.contains('hidden')) {
      const digits = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].sort(() => Math.random() - 0.5);
      panel.innerHTML = digits.map((d) => `<button class="sk-key" data-d="${d}">${d}</button>`).join('') +
        '<button class="sk-key wide" data-act="clear">清空</button><button class="sk-key wide" data-act="close">收起</button>';
      $$('.sk-key', panel).forEach((b) => b.addEventListener('click', () => {
        if (b.dataset.act === 'clear') { $('#loginPass').value = ''; return; }
        if (b.dataset.act === 'close') { panel.classList.add('hidden'); return; }
        const inp = $('#loginPass');
        if ((inp.value || '').length < 16) inp.value = (inp.value || '') + b.dataset.d;
      }));
      panel.classList.remove('hidden');
    } else {
      panel.classList.add('hidden');
    }
  }

  function showLoginTip(text) {
    openModal(`<div style="line-height:1.7">${escapeHtml(text)}</div>`, {
      title: 'QQ2005', width: 280,
      buttons: [{ text: '确定', onClick: closeModal }],
    });
  }

  let menuPopup = null;
  function closeChatMenu() {
    if (menuPopup) { menuPopup.remove(); menuPopup = null; }
  }

  function openChatMenu(btn) {
    const kind = btn.dataset.menu;
    const menus = {
      file: [
        { label: '清空聊天记录', fn: () => clearChat() },
        { label: '退出 QQ', fn: () => window.qq.quitApp() },
      ],
      edit: [
        { label: '清空输入框', fn: () => { const b = $('#inputBox'); b.value = ''; b.focus(); } },
        { label: '让小抄总结一下', fn: () => askSummary() },
      ],
      view: [
        { label: '显示/隐藏群成员栏', fn: () => { $('#rightPanel').classList.toggle('hidden'); } },
        { label: '群公告', fn: () => openNotice() },
      ],
      tools: [
        { label: '窗口抖动', fn: () => shakeWindow() },
        { label: '群设置', fn: () => openSettings() },
        { label: '项目工作台', fn: () => window.qq.openProject(state.me.name) },
        { label: '音效开关', fn: () => {
          state.soundOn = !state.soundOn;
          try { localStorage.setItem('qq2005-sound', state.soundOn ? '1' : '0'); } catch (e) { /* ignore */ }
          toast(state.soundOn ? '已开启提示音效' : '已关闭提示音效');
        } },
      ],
      help: [
        { label: '关于 QQ2005', fn: () => openAbout() },
      ],
    };
    const items = menus[kind] || [];
    closeChatMenu();
    const pop = document.createElement('div');
    pop.className = 'menu-popup';
    pop.innerHTML = items.map((it, i) => `<button class="menu-item" data-i="${i}">${escapeHtml(it.label)}</button>`).join('');
    document.body.appendChild(pop);
    const r = btn.getBoundingClientRect();
    pop.style.left = r.left + 'px';
    pop.style.top = (r.bottom + 2) + 'px';
    pop.addEventListener('mousedown', (e) => e.stopPropagation());
    $$('.menu-item', pop).forEach((el) => el.addEventListener('click', () => {
      const it = items[Number(el.dataset.i)];
      closeChatMenu();
      if (it && it.fn) it.fn();
    }));
    menuPopup = pop;
  }

  function openAbout() {
    openModal(`
      <div style="font-weight:bold;color:#1b4f8a;font-size:13px;margin-bottom:6px;">QQ2005</div>
      <div style="line-height:1.8">
        一个千禧年 QQ 风格的 AI 编程学习群客户端<br>
        模型:opencode-go │ deepseek-v4.1-flash<br>
        群友:老周、小艾、阿默、阿泽、小抄、林老师(6 位)<br>
        支持群聊 / 点击成员资料卡「发消息」进入私聊<br>
        项目工作台:写代码 + 本机运行(每次确认)+ 阿默 review / 老周排计划<br>
        群空间:老周排课表 + 小艾写讲义 + 小抄要点卡 + 小测 + 学习进度<br>
        经典头像与 QQ 原版提示音仅作怀旧/非商业演示,版权归腾讯所有。
      </div>`, { title: '关于 QQ2005', width: 330, buttons: [{ text: '确定', onClick: closeModal }] });
  }

  /* ================= 消息主面板(不在群里时的 QQ 主界面) ================= */
  let panelRenderSeq = 0;

  function fmtConvTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    if (sameDay) return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    if (d.getFullYear() === now.getFullYear()) return (d.getMonth() + 1) + '/' + d.getDate();
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
  }

  function updatePanelHeader() {
    const av = $('#panelAvatar');
    if (av) av.innerHTML = avatarUserSvg(48);
    const nm = $('#panelName');
    if (nm) nm.textContent = state.me.name;
    const sg = $('#panelSign');
    if (sg) sg.textContent = state.me.invisible ? '隐身中,假装不在…' : '每天进步一点点~';
    const st = $('#panelStatus');
    if (st) st.textContent = state.me.invisible ? '隐身' : '在线';
    const ib = $('#panelInvisibleBtn');
    if (ib) ib.textContent = state.me.invisible ? '上线' : '隐身';
  }

  async function renderPanel() {
    const list = $('#panelConvs');
    if (!list) return;
    updatePanelHeader();
    const seq = ++panelRenderSeq;
    const q = (($('#panelSearch') && $('#panelSearch').value) || '').trim().toLowerCase();
    const convs = [];

    const msgs = state.messages.filter((m) => m && m.text && m.from !== 'system' && !m.streaming);
    const lastGroup = msgs.length ? msgs[msgs.length - 1] : null;
    let groupPreview = '还没有消息,点这里进群';
    if (lastGroup) {
      const sender = lastGroup.from === 'me' ? '我' : ((getAgent(lastGroup.from) || {}).name || '群友');
      groupPreview = sender + ': ' + String(lastGroup.text).replace(/\s+/g, ' ').slice(0, 42);
    }
    convs.push({
      kind: 'group', id: 'group', name: GROUP.name,
      avatar: 'assets/avatars/group.webp', preview: groupPreview,
      ts: lastGroup ? (lastGroup.ts || 0) : 0,
      search: GROUP.name + ' 群聊 编程学习群 ' + groupPreview,
    });

    let allHist = [];
    try {
      allHist = await Promise.all(AGENTS.map((a) => window.qq.privateHistory(a.id).catch(() => [])));
    } catch (e) { allHist = []; }
    if (seq !== panelRenderSeq) return;
    AGENTS.forEach((a, i) => {
      const hist = Array.isArray(allHist[i]) ? allHist[i].filter((m) => m && m.text) : [];
      const last = hist.length ? hist[hist.length - 1] : null;
      let prev = '还没有聊过,点这里开始私聊';
      if (last) {
        const who = last.from === 'me' ? '我' : a.name;
        prev = who + ': ' + String(last.text).replace(/\s+/g, ' ').slice(0, 38);
      }
      convs.push({
        kind: 'private', id: a.id, name: a.name + ' · ' + a.title,
        avatar: 'assets/avatars/' + encodeURIComponent(a.avatar), preview: prev,
        ts: last && last.ts ? last.ts : 0,
        search: a.name + ' ' + a.title + ' ' + ((a.profile && a.profile.qq) || '') + ' ' + prev,
      });
    });
    convs.sort((a, b) => (b.ts || 0) - (a.ts || 0));

    const apps = [
      { kind: 'space', id: 'space', name: 'QQ空间 · 学习空间', icon: '🌟', preview: '老周排课表 · 小艾写讲义 · 小抄记要点', ts: 0, search: '空间 群空间 学习 课程 讲义 复习' },
      { kind: 'project', id: 'project', name: '项目工作台', icon: '🛠', preview: '写代码 · 本机运行 · 阿默 review', ts: 0, search: '项目 工作台 代码 运行 review' },
    ];

    const all = convs.concat(apps).filter((c) => !q || (c.search || (c.name + ' ' + c.preview)).toLowerCase().includes(q));
    const countEl = $('#panelConvCount');
    if (countEl) countEl.textContent = '(' + all.length + ')';
    if (!all.length) {
      list.innerHTML = '<div class="conv-empty">没有找到相关的会话<br>试试别的关键词,或者点下面「查找」加好友</div>';
      return;
    }
    list.innerHTML = all.map((c) => {
      const ico = c.avatar
        ? `<img src="${c.avatar}" alt="" draggable="false">`
        : `<span class="conv-ico-emoji">${c.icon || '💬'}</span>`;
      const time = c.ts ? fmtConvTime(c.ts) : '';
      const badge = c.badge ? `<span class="conv-badge">${c.badge}</span>` : '';
      return `<div class="conv-row" data-kind="${c.kind}" data-id="${escapeHtml(c.id)}" title="${escapeHtml(c.name)}">
        <div class="conv-avatar">${ico}</div>
        <div class="conv-main">
          <div class="conv-top"><span class="conv-name">${escapeHtml(c.name)}</span><span class="conv-time">${time}</span></div>
          <div class="conv-bottom"><span class="conv-preview">${escapeHtml(c.preview)}</span>${badge}</div>
        </div>
      </div>`;
    }).join('');
  }

  async function enterChat() {
    const panel = $('#panelPage');
    const main = $('#mainPage');
    if (!panel || !main) return;
    panel.classList.add('hidden');
    main.classList.remove('hidden');
    try { await window.qq.chatSize(); } catch (e) { /* ignore */ }
    renderMe();
    renderMembers();
    renderMessages();
    renderTyping();
    playSound('folder', 0.7);
    setTimeout(() => { const inp = $('#inputBox'); if (inp) inp.focus(); }, 60);
  }

  async function backToPanel() {
    const panel = $('#panelPage');
    const main = $('#mainPage');
    if (!panel || !main) return;
    main.classList.add('hidden');
    panel.classList.remove('hidden');
    try { await window.qq.panelSize(); } catch (e) { /* ignore */ }
    await renderPanel();
  }

  function toggleInvisibleFromPanel() {
    state.me.invisible = !state.me.invisible;
    try { localStorage.setItem('qq2005-invisible', state.me.invisible ? '1' : '0'); } catch (e) { /* ignore */ }
    renderMe();
    updatePanelHeader();
    renderPanel();
    toast(state.me.invisible ? '已切换为隐身' : '已切换为在线');
  }

  /* ================= 登录 & 初始化 ================= */
  async function doLogin() {
    if (state.started) return;
    const nameInput = $('#loginName');
    const name = (nameInput.value || '').trim() || '爱学习的小明';
    const invisible = !!($('#optInvisible') && $('#optInvisible').checked);
    const btn = $('#loginBtn');
    const prog = $('#loginProgress');
    const status = $('#loginStatus');
    btn.disabled = true;
    if (prog) prog.classList.remove('hidden');
    const labels = ['正在连接服务器…', '正在验证密码…', '正在登录…'];
    for (let i = 0; i < labels.length; i++) {
      if (status) status.textContent = labels[i];
      await sleep(280);
    }
    state.me.name = name;
    state.me.invisible = invisible;
    try {
      localStorage.setItem('qq2005-name', name);
      localStorage.setItem('qq2005-invisible', invisible ? '1' : '0');
    } catch (e) { /* ignore */ }
    try { await window.qq.panelSize(); } catch (e) { /* ignore */ }
    $('#loginPage').classList.add('hidden');
    $('#mainPage').classList.add('hidden');
    $('#panelPage').classList.remove('hidden');
    renderMe();
    await initMain();
    await renderPanel();
    if (prog) prog.classList.add('hidden');
    btn.disabled = false;
    playSound('global', 0.85);
  }

  async function initMain() {
    let info = { model: null, keyOk: false, history: [] };
    try { info = await window.qq.info(); } catch (e) { console.error(e); }
    state.keyOk = !!info.keyOk;
    state.model = info.model;
    if (info.model) {
      $('#modelTip').textContent = info.model.label;
      $('#statusModel').textContent = '模型:' + info.model.label;
    }
    const keyEl = $('#statusKey');
    keyEl.textContent = state.keyOk ? 'API Key:已就绪' : 'API Key:未找到';
    keyEl.className = state.keyOk ? 'ok' : 'bad';
    renderMe();
    renderMembers();
    state.messages = (Array.isArray(info.history) ? info.history : [])
      .filter((m) => m && typeof m.text === 'string' && m.from)
      .map((m) => ({ id: m.id || ('h-' + Math.random().toString(36).slice(2)), from: m.from, text: m.text, ts: m.ts || Date.now() }));
    if (!state.messages.length) {
      state.messages = seedMessages();
      scheduleSave();
    }
    state.started = true;
    renderMessages();
  }

  /* ================= 事件绑定 ================= */
  function bindEvents() {
    $$('[data-win]').forEach((btn) => btn.addEventListener('click', () => {
      if (btn.dataset.win === 'minimize') window.qq.minimize();
      else if (btn.dataset.win === 'close') window.qq.close();
    }));

    $('#loginBtn').addEventListener('click', doLogin);
    ['#loginName', '#loginPass'].forEach((sel) => {
      $(sel).addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
    });
    const btnKeypad = $('#btnKeypad');
    if (btnKeypad) btnKeypad.addEventListener('click', toggleSoftKeyboard);
    const linkApply = $('#linkApply');
    if (linkApply) linkApply.addEventListener('click', () => showLoginTip('申请 QQ 号码?这里是 QQ2005,QQ 号 10001 已经给你准备好啦,直接登录就行~'));
    const linkForget = $('#linkForget');
    if (linkForget) linkForget.addEventListener('click', () => showLoginTip('找回密码?放心,这个客户端的密码随便填,点「登录」就能进群~'));

    $('#sendBtn').addEventListener('click', sendMessage);
    $('#inputBox').addEventListener('keydown', (e) => {
      if (mentionOpen && !e.isComposing) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          mentionIndex = (mentionIndex + 1) % mentionItems.length;
          renderMentionMenu();
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          mentionIndex = (mentionIndex - 1 + mentionItems.length) % mentionItems.length;
          renderMentionMenu();
          return;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault();
          selectMention(mentionItems[mentionIndex]);
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          mentionDismissedValue = $('#inputBox').value;
          closeMention();
          return;
        }
      }
      if (slashOpen && !e.isComposing) {
        if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault();
          applySlash('/clear');
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          slashDismissedValue = $('#inputBox').value;
          closeSlash();
          return;
        }
      }
      if (e.key === 'Tab' && !e.isComposing) {
        const boxT = $('#inputBox');
        if (boxT && boxT.value.toLowerCase() === '/clear' && boxT.selectionStart !== boxT.selectionEnd) {
          e.preventDefault();
          boxT.setSelectionRange(boxT.value.length, boxT.value.length);
          return;
        }
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        sendMessage();
      }
    });
    const mentionMenuEl = $('#mentionMenu');
    if (mentionMenuEl) {
      mentionMenuEl.addEventListener('mousedown', (e) => {
        const item = e.target.closest('.mention-item');
        if (!item) return;
        e.preventDefault();
        const agent = mentionItems.find((a) => a.id === item.dataset.id);
        if (agent) selectMention(agent);
      });
    }
    const slashMenuEl = $('#slashMenu');
    if (slashMenuEl) {
      slashMenuEl.addEventListener('mousedown', (e) => {
        const item = e.target.closest('.mention-item');
        if (!item) return;
        e.preventDefault();
        applySlash(item.dataset.cmd);
      });
    }
    const inputBoxEl = $('#inputBox');
    inputBoxEl.addEventListener('input', () => { updateMention(); updateSlash(); });
    inputBoxEl.addEventListener('compositionend', () => setTimeout(() => { updateMention(); updateSlash(); }, 0));

    $('#btnEmoji').addEventListener('click', (e) => {
      e.stopPropagation();
      $('#emojiPanel').classList.toggle('hidden');
    });
    document.addEventListener('mousedown', (e) => {
      const p = $('#emojiPanel');
      if (!p || p.classList.contains('hidden')) return;
      if (!p.contains(e.target) && !e.target.closest('#btnEmoji')) p.classList.add('hidden');
    });

    $('#btnShake').addEventListener('click', shakeWindow);
    $('#btnSummary').addEventListener('click', askSummary);
    $('#btnClear').addEventListener('click', clearChat);
    $('#btnSettings').addEventListener('click', openSettings);
    $('#btnSettings2').addEventListener('click', openSettings);
    $('#btnNotice').addEventListener('click', openNotice);
    $('#btnMembers').addEventListener('click', openMembersModal);
    $('#rightPanel').addEventListener('dblclick', openMembersModal);
    $('#groupItem').addEventListener('click', () => { playSound('folder', 0.8); });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
    });
    document.addEventListener('mousedown', closeChatMenu);
    const closeBtn = $('#closeBtn');
    if (closeBtn) closeBtn.addEventListener('click', () => { const b = $('#inputBox'); b.value = ''; b.focus(); });
    const btnHistory = $('#btnHistory');
    if (btnHistory) btnHistory.addEventListener('click', clearChat);
    const btnMagic = $('#btnMagic');
    if (btnMagic) btnMagic.addEventListener('click', () => toast('✨ 魔法表情是怀旧装饰,先用普通表情吧~'));
    const btnFind = $('#btnFind');
    if (btnFind) btnFind.addEventListener('click', openAddFriend);
    const searchBox = $('#searchMember');
    if (searchBox) searchBox.addEventListener('input', () => { state.memberQuery = searchBox.value; renderMembers(); });
    const btnAddFriend = $('#btnAddFriend');
    if (btnAddFriend) btnAddFriend.addEventListener('click', openAddFriend);
    const btnProject = $('#btnProject');
    if (btnProject) btnProject.addEventListener('click', () => window.qq.openProject(state.me.name));
    const meCard = $('.me-card');
    if (meCard) {
      meCard.addEventListener('mouseenter', () => showMiniProfile({
        name: state.me.name, avatar: 'me.webp', color: '#1b6fb5', title: '群友', badge: '', level: '☀☾☾',
        profile: { qq: '10001', sex: '', age: '', city: '地球村', sign: state.me.invisible ? '隐身中,假装不在…' : '每天进步一点点~' },
      }, meCard));
      meCard.addEventListener('mouseleave', hideMiniProfile);
    }
    $$('.qq-app').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.app === '空间') { window.qq.openSpace(state.me.name); return; }
      toast(`「${b.dataset.app}」是怀旧装饰,当年点开就是一片新世界~`);
    }));
    $$('.menu-btn').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); openChatMenu(b); }));
    const btnBackPanel = $('#btnBackPanel');
    if (btnBackPanel) btnBackPanel.addEventListener('click', backToPanel);
    const panelConvs = $('#panelConvs');
    if (panelConvs) {
      panelConvs.addEventListener('click', (e) => {
        const row = e.target.closest('.conv-row');
        if (!row) return;
        const kind = row.dataset.kind;
        const id = row.dataset.id;
        if (kind === 'group') enterChat();
        else if (kind === 'private') { const a = getAgent(id); if (a) openPrivate(a); }
        else if (kind === 'space') window.qq.openSpace(state.me.name);
        else if (kind === 'project') window.qq.openProject(state.me.name);
      });
    }
    const panelSearch = $('#panelSearch');
    if (panelSearch) panelSearch.addEventListener('input', () => renderPanel());
    $$('.pi-btn').forEach((b) => b.addEventListener('click', () => {
      const app = b.dataset.panelapp;
      if (app === '消息') renderPanel();
      else if (app === '好友') openAddFriend();
      else if (app === '空间') window.qq.openSpace(state.me.name);
      else if (app === '项目') window.qq.openProject(state.me.name);
      else if (app === '邮箱') toast('「邮箱」是怀旧装饰,当年点开就是一片新世界~');
    }));
    const pInvisible = $('#panelInvisibleBtn');
    if (pInvisible) pInvisible.addEventListener('click', toggleInvisibleFromPanel);
    const pFind = $('#btnPanelFind');
    if (pFind) pFind.addEventListener('click', openAddFriend);
    const pSettings = $('#btnPanelSettings');
    if (pSettings) pSettings.addEventListener('click', openSettings);
    const pMembers = $('#btnPanelMembers');
    if (pMembers) pMembers.addEventListener('click', openMembersModal);
    window.addEventListener('focus', () => {
      const panel = $('#panelPage');
      if (panel && !panel.classList.contains('hidden')) renderPanel();
    });
  }

  window.qq.onDelta(({ reqId, delta }) => {
    const msg = state.streamEls[reqId];
    if (!msg) return;
    msg.text += delta;
    renderMessages();
  });

  window.qq.onSpaceAsk((p) => askFromSpace(p));

  /* 调试钩子(仅 QQ_AUTOSHOT 调试时使用) */
  window.__debugLogin = async function () { await doLogin(); await enterChat(); };
  window.__debugPanelLogin = async function () { await doLogin(); };
  window.__debugModal = function () { openProfile('xiaoai'); };
  window.__debugSettings = function () { openSettings(); };
  window.__debugPrivate = function () { openPrivate(getAgent('xiaoai')); };

  /* 启动 */
  $('#meAvatar').innerHTML = avatarUserSvg(44);
  try {
    const saved = localStorage.getItem('qq2005-name');
    if (saved) $('#loginName').value = saved;
  } catch (e) { /* ignore */ }
  try { state.soundOn = localStorage.getItem('qq2005-sound') !== '0'; } catch (e) { /* ignore */ }
  try { if (localStorage.getItem('qq2005-invisible') === '1') { state.me.invisible = true; const oi = $('#optInvisible'); if (oi) oi.checked = true; } } catch (e) { /* ignore */ }
  try { const f = JSON.parse(localStorage.getItem('qq2005-friends') || '[]'); state.friends = Array.isArray(f) ? f.filter((id) => AGENTS.some((a) => a.id === id)) : []; } catch (e) { /* ignore */ }
  initEmojiPanel();
  bindEvents();
})();
