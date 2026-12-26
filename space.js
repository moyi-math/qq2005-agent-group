'use strict';

(function () {
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad2 = (n) => String(n).padStart(2, '0');
  const params = new URLSearchParams(location.search);
  const meName = params.get('me') || localStorage.getItem('qq2005-name') || '小明';

  let store = { topics: [], activeTopicId: null };
  let view = { topicId: null, index: 0 };
  let busy = false;
  let toastTimer = null;
  let currentBody = null;
  let pendingSelection = { text: '', sectionIndex: null };

  function fmtDate(ts) {
    const d = ts ? new Date(ts) : new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function inline(text) {
    let s = esc(text || '');
    s = s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    s = s.replace(/`([^`\n]+)`/g, '<span class="sp-inline-code">$1</span>');
    return s.replace(/\n/g, '<br>');
  }

  function toast(msg) {
    const el = $('#spToast');
    if (!el) return;
    el.textContent = String(msg || '');
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  function activeTopic() {
    if (!store.topics.length) return null;
    return store.topics.find((t) => t.id === store.activeTopicId) || store.topics[0];
  }

  function ensureView() {
    const t = activeTopic();
    if (!t) { view.topicId = null; view.index = 0; return null; }
    if (view.topicId !== t.id) {
      view.topicId = t.id;
      view.index = Math.max(0, Math.min(t.currentLesson || 0, t.lessons.length - 1));
    }
    if (view.index >= t.lessons.length) view.index = Math.max(0, t.lessons.length - 1);
    return t;
  }

  /* ================= 轻量代码高亮(离线,无外部依赖) ================= */
  function langFamily(lang) {
    const l = String(lang || '').trim().toLowerCase();
    if (/^(py|python|python3)$/.test(l)) return 'python';
    if (/^(js|javascript|node|nodejs|ts|typescript)$/.test(l)) return 'js';
    if (/^(bash|sh|shell|zsh|console|terminal)$/.test(l)) return 'bash';
    if (/^(c|cpp|c\+\+|cc|h|hpp|java)$/.test(l)) return 'c';
    if (/^(sql|mysql|postgres|sqlite)$/.test(l)) return 'sql';
    if (/^(json)$/.test(l)) return 'json';
    if (/^(html|htm|xml|vue)$/.test(l)) return 'html';
    if (/^(css|scss|less)$/.test(l)) return 'css';
    return 'plain';
  }

  const HL_KEYWORDS = {
    python: new Set(('and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield self').split(' ')),
    js: new Set(('var let const function return if else for while do switch case break continue new this class extends import export from default async await try catch finally throw typeof instanceof in of delete void null undefined true false').split(' ')),
    bash: new Set(('if then else elif fi for while do done case esac in function return exit export local read source').split(' ')),
    c: new Set(('int char float double void long short unsigned signed const static struct union enum typedef return if else for while do switch case break continue default sizeof class public private protected new delete namespace using template auto bool true false nullptr include define').split(' ')),
    sql: new Set(('select from where insert into values update set delete create table drop alter index primary key foreign references join left right inner outer on group by order having limit offset distinct as and or not null is in like between case when then else end asc desc').split(' ')),
    json: new Set(['true', 'false', 'null']),
  };

  function highlightHtml(src) {
    let out = esc(src);
    out = out.replace(/(&lt;!--[\s\S]*?--&gt;)/g, '<span class="hl-cmt">$1</span>');
    out = out.replace(/(&lt;\/?)([A-Za-z][\w-]*)/g, '$1<span class="hl-tag">$2</span>');
    out = out.replace(/(\s)([A-Za-z_:][\w:.-]*)(=)(&quot;.*?&quot;|&#39;.*?&#39;)/g, '$1<span class="hl-attr">$2</span>$3<span class="hl-str">$4</span>');
    return out;
  }

  function highlightCode(code, lang) {
    const src = String(code || '');
    const fam = langFamily(lang);
    if (fam === 'html') return highlightHtml(src);
    if (fam === 'plain') return esc(src);
    const kws = HL_KEYWORDS[fam] || new Set();
    const hashCmt = fam === 'python' || fam === 'bash';
    const slashCmt = fam === 'js' || fam === 'c' || fam === 'css';
    const dashCmt = fam === 'sql';
    const blockCmt = slashCmt || fam === 'sql';
    let out = '';
    let i = 0;
    const n = src.length;
    while (i < n) {
      const c = src[i];
      // 注释
      if (hashCmt && c === '#') { let j = src.indexOf('\n', i); if (j < 0) j = n; out += `<span class="hl-cmt">${esc(src.slice(i, j))}</span>`; i = j; continue; }
      if (slashCmt && src.startsWith('//', i)) { let j = src.indexOf('\n', i); if (j < 0) j = n; out += `<span class="hl-cmt">${esc(src.slice(i, j))}</span>`; i = j; continue; }
      if (dashCmt && src.startsWith('--', i)) { let j = src.indexOf('\n', i); if (j < 0) j = n; out += `<span class="hl-cmt">${esc(src.slice(i, j))}</span>`; i = j; continue; }
      if (blockCmt && src.startsWith('/*', i)) { let j = src.indexOf('*/', i + 2); j = j < 0 ? n : j + 2; out += `<span class="hl-cmt">${esc(src.slice(i, j))}</span>`; i = j; continue; }
      // Python 三引号
      if (fam === 'python' && (src.startsWith('"""', i) || src.startsWith("'''", i))) {
        const q = src.slice(i, i + 3); let j = src.indexOf(q, i + 3); j = j < 0 ? n : j + 3;
        out += `<span class="hl-str">${esc(src.slice(i, j))}</span>`; i = j; continue;
      }
      // 字符串
      if (c === '"' || c === "'" || ((fam === 'js' || fam === 'bash') && c === '`')) {
        let j = i + 1;
        while (j < n) {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === c) { j++; break; }
          if (src[j] === '\n' && c !== '`') break;
          j++;
        }
        const token = src.slice(i, j);
        if (fam === 'json') {
          const isKey = /^\s*:/.test(src.slice(j));
          out += `<span class="${isKey ? 'hl-key' : 'hl-str'}">${esc(token)}</span>`;
        } else {
          out += `<span class="hl-str">${esc(token)}</span>`;
        }
        i = j; continue;
      }
      // 标识符 / 关键字 / 函数名 / CSS 属性名
      const wordStart = fam === 'css' ? /[A-Za-z-]/ : /[A-Za-z_$]/;
      if (wordStart.test(c)) {
        let j = i + 1;
        while (j < n && (fam === 'css' ? /[A-Za-z0-9_-]/ : /[A-Za-z0-9_$]/).test(src[j])) j++;
        const word = src.slice(i, j);
        const rest = src.slice(j);
        if (fam === 'css') {
          out += /^\s*:/.test(rest) ? `<span class="hl-prop">${esc(word)}</span>` : esc(word);
        } else if (kws.has(fam === 'sql' ? word.toLowerCase() : word)) {
          out += `<span class="hl-kw">${esc(word)}</span>`;
        } else if (fam !== 'json' && /^\s*\(/.test(rest)) {
          out += `<span class="hl-fn">${esc(word)}</span>`;
        } else {
          out += esc(word);
        }
        i = j; continue;
      }
      // 数字
      if (/[0-9]/.test(c)) {
        let j = i + 1;
        if (c === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X')) {
          j = i + 2;
          while (j < n && /[0-9a-fA-F]/.test(src[j])) j++;
        } else {
          while (j < n && /[0-9.]/.test(src[j])) j++;
        }
        out += `<span class="hl-num">${esc(src.slice(i, j))}</span>`; i = j; continue;
      }
      // CSS 颜色
      if (fam === 'css' && c === '#' && /[0-9a-fA-F]/.test(src[i + 1] || '')) {
        let j = i + 1;
        while (j < n && /[0-9a-fA-F]/.test(src[j])) j++;
        out += `<span class="hl-num">${esc(src.slice(i, j))}</span>`; i = j; continue;
      }
      // bash 变量
      if (fam === 'bash' && c === '$') {
        let j = i + 1;
        if (src[j] === '{') { const k = src.indexOf('}', j); j = k < 0 ? n : k + 1; }
        else { while (j < n && /[A-Za-z0-9_$]/.test(src[j])) j++; }
        out += `<span class="hl-var">${esc(src.slice(i, j))}</span>`; i = j; continue;
      }
      out += esc(c);
      i++;
    }
    return out;
  }

  /* ================= 渲染 ================= */

  function render() {
    const topic = ensureView();
    renderTop(topic);
    renderLeft(topic);
    renderCenter(topic);
    renderRight(topic);
  }

  function renderTop(topic) {
    const el = $('#spProgress');
    if (!el) return;
    if (!topic) { el.textContent = '还没有课程'; return; }
    const done = topic.lessons.filter((l) => l.done).length;
    el.textContent = `《${topic.title}》 · 第 ${view.index + 1} / ${topic.lessons.length} 课 · 已完成 ${done} 课`;
  }

  function renderLeft(topic) {
    const box = $('#spTopicBox');
    const list = $('#spLessonList');
    if (!topic) {
      box.innerHTML = '<div class="sp-empty-left">还没有课程。点上面的“新开一门课”,让老周先排一份课表吧。</div>';
      list.innerHTML = '';
      return;
    }
    const done = topic.lessons.filter((l) => l.done).length;
    let html = `<div class="sp-topic-name">《${esc(topic.title)}》</div>`;
    if (topic.overview) html += `<div class="sp-topic-overview">${inline(topic.overview)}</div>`;
    html += `<div class="sp-topic-progress">已完成 ${done} / ${topic.lessons.length} 课</div>`;
    if (store.topics.length > 1) {
      html += `<select id="spTopicSelect" class="sp-topic-select" title="切换课程">` +
        store.topics.map((t) => `<option value="${esc(t.id)}"${t.id === topic.id ? ' selected' : ''}>${esc(t.title)}</option>`).join('') +
        '</select>';
    }
    box.innerHTML = html;
    const sel = $('#spTopicSelect', box);
    if (sel) {
      sel.addEventListener('change', async () => {
        const res = await window.qq.spaceSetActive(sel.value);
        if (res && Array.isArray(res.topics)) store = res;
        view.topicId = null;
        render();
      });
    }

    list.innerHTML = topic.lessons.map((l, i) => {
      const mark = l.done ? '✓' : (l.lesson ? '▸' : '·');
      return `<div class="sp-lesson${i === view.index ? ' active' : ''}${l.done ? ' done' : ''}" data-index="${i}" title="${esc(l.goal || '')}">
        <span class="sp-lesson-mark">${mark}</span>
        <span class="sp-lesson-no">第${i + 1}课</span>
        <span class="sp-lesson-title">${esc(l.title)}</span>
      </div>`;
    }).join('');
    $$('.sp-lesson', list).forEach((el) => el.addEventListener('click', () => {
      view.index = Number(el.dataset.index);
      render();
    }));
  }

  function lessonCover(topic, lesson) {
    const idx = view.index;
    return `
      <div class="sp-log-head">
        <div class="sp-log-kicker">学习日志 · 第 ${idx + 1} 篇</div>
        <h1 class="sp-log-title">第 ${idx + 1} 课　${esc(lesson.title)}</h1>
        <div class="sp-log-meta">课程《${esc(topic.title)}》 · 预计 ${esc(lesson.duration || '20 分钟')}</div>
      </div>
      <div class="sp-cover">
        <div class="sp-cover-row"><span class="sp-label">本课目标</span><div>${esc(lesson.goal || '—')}</div></div>
        <div class="sp-cover-row"><span class="sp-label">动手练习</span><div>${esc(lesson.practice || '—')}</div></div>
        <div class="sp-cover-tip">讲义还没有写。点下面按钮,由小艾来讲这一课;生成后会保存在本机,以后随时能翻回来复习。</div>
        <div class="sp-cover-actions">
          <button id="spStartLesson" class="qp-btn primary"${busy ? ' disabled' : ''}>${busy ? '小艾正在写讲义…' : '开始学这一课'}</button>
          ${busy ? '<span class="sp-busy-tip">正在生成整篇讲义,大约要十几秒,请稍等…</span>' : ''}
        </div>
      </div>`;
  }

  function renderCenter(topic) {
    const article = $('#spArticle');
    if (!topic) {
      article.innerHTML = `
        <div class="sp-empty-center">
          <div class="sp-empty-logo">QQ空间 · 学习空间</div>
          <div class="sp-empty-title">还没有课程</div>
          <div class="sp-empty-text">告诉老周你想学什么(比如 Redis、Python、算法),他先排一份 6~8 课的课表;<br>然后一课一课跟着学:看讲义、做练习、让小抄记要点。</div>
          <button id="spEmptyNew" class="qp-btn primary">＋ 新开一门课</button>
        </div>`;
      const b = $('#spEmptyNew');
      if (b) b.addEventListener('click', openNewTopic);
      return;
    }
    const lesson = topic.lessons[view.index];
    if (!lesson) { article.innerHTML = '<div class="sp-empty-center"><div class="sp-empty-text">这门课还没有课表。</div></div>'; return; }
    const body = lesson.lesson;
    currentBody = body || null;

    if (!body) {
      article.innerHTML = lessonCover(topic, lesson);
      const startBtn = $('#spStartLesson');
      if (startBtn) startBtn.addEventListener('click', generateCurrent);
      return;
    }

    article.innerHTML = `
      <div class="sp-log-head">
        <div class="sp-log-kicker">学习日志 · 第 ${view.index + 1} 篇 · ${fmtDate(body.generatedAt)}</div>
        <h1 class="sp-log-title">第 ${view.index + 1} 课　${esc(lesson.title)}</h1>
        <div class="sp-log-meta">课程《${esc(topic.title)}》 | 作者:小艾 主讲 · 小抄 整理 | 分类:学习日志${lesson.done ? ' | <b class="sp-done-tag">已学完</b>' : ''}</div>
      </div>
      <div class="sp-log-goal"><b>本课目标:</b>${esc(lesson.goal || '—')}</div>
      ${(body.sections || []).map((s, si) => `
        <div class="sp-section" data-section-index="${si}">
          <div class="sp-section-head">
            <h2 class="sp-section-title">${si + 1}. ${esc(s.heading || '')}</h2>
            <button class="sp-ask-btn" data-ask-index="${si}" title="不用复制粘贴,直接把这一节发到群里问">这节没懂,问群友</button>
          </div>
          ${s.text ? `<div class="sp-section-text">${inline(s.text)}</div>` : ''}
          ${s.code ? `<div class="sp-code-wrap">
            <div class="sp-code-head"><span>${esc((s.lang || 'code').toUpperCase())}</span><button class="sp-code-copy" data-copy-index="${si}">复制</button></div>
            <pre class="sp-code"><code>${highlightCode(s.code, s.lang)}</code></pre>
          </div>` : ''}
          ${s.note ? `<div class="sp-note">${esc(/^阿默提醒[:：]\s*/.test(s.note) ? s.note : '阿默提醒:' + s.note)}</div>` : ''}
        </div>`).join('')}
      <div class="sp-pager">
        <button id="spPrevBtn" class="qp-btn"${view.index === 0 ? ' disabled' : ''}>上一课</button>
        <button id="spDoneBtn" class="qp-btn primary">${lesson.done ? '标记为未完成' : '学完了,标记完成'}</button>
        <button id="spNextBtn" class="qp-btn"${view.index >= topic.lessons.length - 1 ? ' disabled' : ''}>下一课</button>
      </div>`;

    $$('.sp-code-copy', article).forEach((btn) => btn.addEventListener('click', async () => {
      const s = body.sections[Number(btn.dataset.copyIndex)];
      try { await navigator.clipboard.writeText(s.code || ''); toast('代码已复制'); }
      catch (e) { toast('复制失败,请手动选中'); }
    }));
    $$('.sp-ask-btn', article).forEach((btn) => btn.addEventListener('click', async () => {
      const si = Number(btn.dataset.askIndex);
      const s = body.sections[si];
      if (!s) return;
      btn.disabled = true;
      const res = await window.qq.spaceAsk({
        topicTitle: topic.title,
        lessonIndex: view.index,
        lessonTitle: lesson.title,
        sectionIndex: si,
        sectionHeading: s.heading || '这一节',
        sectionText: s.text || '',
        sectionLang: s.lang || '',
        sectionCode: s.code || '',
        sectionNote: s.note || '',
      });
      btn.disabled = false;
      if (res && res.ok) toast('已发到群里问小艾和阿默,去聊天窗口看回复');
      else toast((res && res.error) || '发送失败');
    }));
    const prev = $('#spPrevBtn');
    if (prev) prev.addEventListener('click', () => { if (view.index > 0) { view.index--; render(); } });
    const next = $('#spNextBtn');
    if (next) next.addEventListener('click', () => { if (view.index < topic.lessons.length - 1) { view.index++; render(); } });
    const doneBtn = $('#spDoneBtn');
    if (doneBtn) doneBtn.addEventListener('click', toggleDone);
  }

  function renderRight(topic) {
    const kp = $('#spKeyPoints');
    const pr = $('#spPractice');
    const qz = $('#spQuiz');
    const lesson = topic ? topic.lessons[view.index] : null;
    const body = lesson && lesson.lesson;

    if (!body) {
      kp.innerHTML = '<div class="sp-empty-card">生成讲义后,小抄会整理本课要点。</div>';
      qz.innerHTML = '<div class="sp-empty-card">讲义末尾的 2~3 道小测,用来检查自己学会了没。</div>';
    } else {
      kp.innerHTML = body.keyPoints && body.keyPoints.length
        ? `<ul class="sp-points">${body.keyPoints.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`
        : '<div class="sp-empty-card">本课没有要点卡。</div>';
      qz.innerHTML = body.quiz && body.quiz.length
        ? body.quiz.map((q, i) => `<details class="sp-quiz"><summary>${i + 1}. ${esc(q.q)}</summary><div class="sp-quiz-a">参考答案:${esc(q.a || '—')}</div></details>`).join('')
        : '<div class="sp-empty-card">本课没有小测题。</div>';
    }

    if (lesson) {
      pr.innerHTML = `<div class="sp-practice-text">${inline(lesson.practice || '这一课没有单独的练习,写写上面的示例代码也行。')}</div>
        <button id="spOpenProject" class="sp-mini-btn">打开项目工作台</button>`;
      const b = $('#spOpenProject');
      if (b) b.addEventListener('click', () => window.qq.openProject(meName));
    } else {
      pr.innerHTML = '<div class="sp-empty-card">选一课,看看这一课的动手练习。</div>';
    }
  }

  /* ================= 选中内容问群友 ================= */
  function hideSelectionAsk() {
    const b = $('#spSelAsk');
    if (b) b.classList.add('hidden');
  }

  function checkSelectionAsk() {
    const btn = $('#spSelAsk');
    if (!btn) return;
    if (!currentBody) { hideSelectionAsk(); return; }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) { hideSelectionAsk(); return; }
    const range = sel.getRangeAt(0);
    const article = $('#spArticle');
    if (!article || !range || !article.contains(range.commonAncestorContainer)) { hideSelectionAsk(); return; }
    const text = sel.toString().replace(/\r/g, '').trim();
    if (!text) { hideSelectionAsk(); return; }
    let node = range.startContainer;
    if (node && node.nodeType === 3) node = node.parentElement;
    let secEl = node && node.closest ? node.closest('.sp-section') : null;
    const sectionIndex = secEl && secEl.dataset.sectionIndex != null ? Number(secEl.dataset.sectionIndex) : null;
    pendingSelection = { text: text.slice(0, 1800), sectionIndex };
    let rect = range.getBoundingClientRect();
    const rects = range.getClientRects();
    if (rects && rects.length) rect = rects[rects.length - 1] || rect;
    if (!rect || (rect.width === 0 && rect.height === 0)) { hideSelectionAsk(); return; }
    btn.classList.remove('hidden');
    const bw = btn.offsetWidth || 64;
    const bh = btn.offsetHeight || 26;
    let left = Math.min(window.innerWidth - bw - 8, Math.max(8, rect.right + 4));
    let top = rect.bottom + 5;
    if (top + bh > window.innerHeight - 8) top = rect.top - bh - 5;
    btn.style.left = Math.max(4, left) + 'px';
    btn.style.top = Math.max(4, top) + 'px';
  }

  async function askFromSelection() {
    const sel = pendingSelection;
    const topic = activeTopic();
    const lesson = topic && topic.lessons[view.index];
    if (!sel || !sel.text || !topic || !lesson) { hideSelectionAsk(); return; }
    const sec = sel.sectionIndex != null && currentBody && currentBody.sections
      ? currentBody.sections[sel.sectionIndex] : null;
    hideSelectionAsk();
    const res = await window.qq.spaceAsk({
      topicTitle: topic.title,
      lessonIndex: view.index,
      lessonTitle: lesson.title,
      sectionIndex: sel.sectionIndex == null ? undefined : sel.sectionIndex,
      sectionHeading: sec ? (sec.heading || '') : '',
      sectionText: sec ? (sec.text || '') : '',
      sectionLang: sec ? (sec.lang || '') : '',
      sectionCode: sec ? (sec.code || '') : '',
      sectionNote: sec ? (sec.note || '') : '',
      selectionText: sel.text,
    });
    if (res && res.ok) toast('已把选中的内容发到群里问小艾和阿默');
    else toast((res && res.error) || '发送失败');
  }

  /* ================= 动作 ================= */

  async function generateCurrent() {
    if (busy) return;
    const topic = activeTopic();
    if (!topic) return;
    const idx = view.index;
    busy = true;
    render();
    let res = null;
    try {
      res = await window.qq.spaceGenerateLesson({ topicId: topic.id, index: idx, meName });
    } catch (e) {
      res = { ok: false, error: String(e && e.message ? e.message : e) };
    }
    busy = false;
    if (res && res.ok) {
      store = res.store;
      const t = activeTopic();
      view.topicId = t.id;
      view.index = idx;
      render();
      toast('讲义写好了');
    } else {
      render();
      toast('生成失败:' + String((res && res.error) || '未知错误').slice(0, 60));
    }
  }

  async function toggleDone() {
    const topic = activeTopic();
    if (!topic) return;
    const lesson = topic.lessons[view.index];
    const done = !lesson.done;
    const res = await window.qq.spaceCompleteLesson({ topicId: topic.id, index: view.index, done });
    if (res && res.ok) {
      store = res.store;
      const t = activeTopic();
      view.topicId = t.id;
      view.index = Math.max(0, Math.min(t.currentLesson || 0, t.lessons.length - 1));
      render();
      toast(done ? '本课完成,进度已更新' : '已标记为未完成');
    } else {
      toast((res && res.error) || '操作失败');
    }
  }

  function openNewTopic() {
    const mask = $('#spNewTopicMask');
    if (!mask) return;
    $('#spTopicGoal').value = '';
    $('#spTopicLevel').value = '';
    $('#spFormTip').classList.remove('err');
    $('#spFormTip').textContent = '老周会先排 6~8 课的课表,不会一次塞满全文;每课点开时再写讲义并保存在本机。';
    mask.classList.remove('hidden');
    $('#spTopicGoal').focus();
  }

  function closeNewTopic() {
    const mask = $('#spNewTopicMask');
    if (mask) mask.classList.add('hidden');
  }

  async function submitNewTopic() {
    const goalEl = $('#spTopicGoal');
    const levelEl = $('#spTopicLevel');
    const tip = $('#spFormTip');
    const okBtn = $('#spCreateOk');
    const goal = (goalEl.value || '').trim();
    const level = (levelEl.value || '').trim();
    if (!goal) {
      tip.textContent = '先输入想学什么,比如 Redis / Python 函数 / 算法入门';
      tip.classList.add('err');
      goalEl.focus();
      return;
    }
    if (okBtn.disabled) return;
    okBtn.disabled = true;
    okBtn.textContent = '老周正在排课表…';
    tip.classList.remove('err');
    tip.textContent = `正在请老周排课表(${goal}${level ? ',' + level : ''}),大约要十几秒…`;
    let res = null;
    try {
      res = await window.qq.spaceCreateTopic({ goal, level, meName });
    } catch (e) {
      res = { ok: false, error: String(e && e.message ? e.message : e) };
    }
    okBtn.disabled = false;
    okBtn.textContent = '让老周排课';
    if (!res || !res.ok) {
      tip.textContent = '排课失败:' + String((res && res.error) || '未知错误');
      tip.classList.add('err');
      return;
    }
    store = res.store;
    view.topicId = null;
    closeNewTopic();
    render();
    toast('课表排好了,点第一课开始学吧');
  }

  function bindGlobal() {
    $$('[data-win]').forEach((btn) => btn.addEventListener('click', () => {
      if (btn.dataset.win === 'minimize') window.qq.minimize();
      else if (btn.dataset.win === 'close') window.qq.close();
    }));
    const newBtn = $('#spNewTopicBtn');
    if (newBtn) newBtn.addEventListener('click', openNewTopic);
    const cancel = $('#spCreateCancel');
    if (cancel) cancel.addEventListener('click', closeNewTopic);
    const ok = $('#spCreateOk');
    if (ok) ok.addEventListener('click', submitNewTopic);
    const mask = $('#spNewTopicMask');
    if (mask) mask.addEventListener('mousedown', (e) => { if (e.target === mask) closeNewTopic(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeNewTopic();
      if (e.key === 'Enter' && mask && !mask.classList.contains('hidden') && e.target && (e.target.id === 'spTopicGoal' || e.target.id === 'spTopicLevel')) {
        e.preventDefault();
        submitNewTopic();
      }
    });
    const articleEl = $('#spArticle');
    if (articleEl) {
      articleEl.addEventListener('mouseup', () => setTimeout(checkSelectionAsk, 0));
      articleEl.addEventListener('keyup', () => setTimeout(checkSelectionAsk, 0));
    }
    const selAskBtn = $('#spSelAsk');
    if (selAskBtn) {
      selAskBtn.addEventListener('mousedown', (e) => e.preventDefault());
      selAskBtn.addEventListener('click', () => askFromSelection());
    }
    document.addEventListener('mousedown', (e) => {
      if (selAskBtn && (e.target === selAskBtn || selAskBtn.contains(e.target))) return;
      hideSelectionAsk();
    });
    window.addEventListener('scroll', () => hideSelectionAsk(), true);
  }

  /* 调试钩子:供自动截图脚本使用 */
  window.__debugSpaceCreate = (goal, level) => {
    openNewTopic();
    $('#spTopicGoal').value = goal || 'Redis 零基础';
    $('#spTopicLevel').value = level || '零基础';
    $('#spCreateOk').click();
    return true;
  };
  window.__debugSpaceDone = () => {
    const b = $('#spDoneBtn');
    if (b) { b.click(); return true; }
    return false;
  };
  window.__debugSpaceStartLesson = () => {
    const b = $('#spStartLesson');
    if (b && !b.disabled) { b.click(); return true; }
    return false;
  };

  async function init() {
    bindGlobal();
    try {
      const data = await window.qq.spaceLoad();
      if (data && Array.isArray(data.topics)) store = data;
    } catch (e) { /* ignore */ }
    render();
  }

  init();
})();
