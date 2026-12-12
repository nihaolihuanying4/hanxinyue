/* 中医307刷题 · 应用逻辑（无依赖，纯静态） */
(() => {
  'use strict';

  const SUBJECTS = ['中医基础理论', '中医诊断学', '中药学', '方剂学', '中医内科学', '针灸学', '临床医学人文精神'];
  const YEAR_SUBJECT = '';
  const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const KEY = 'tcm307:v1';
  const POINTS = 3;           // 每题分值（100 题 × 3 = 300 分）
  const EXAM_SIZE = 100;
  const EXAM_MINUTES = 180;

  /* ---------------- 状态 ---------------- */
  const blankState = () => ({
    version: 1,
    settings: { theme: 'auto', shuffle: false, autoNext: false, fontSize: 16 },
    wrong: {},        // qid -> { n, t }
    fav: {},          // qid -> ts
    notes: {},        // qid -> text
    imported: [],     // 用户导入的题目
    stats: { answered: 0, correct: 0, bySubject: {}, days: {} },
    sessions: [],     // 最近练习/考试记录
    activeExam: null  // 未完成的模拟考
  });

  function loadState() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return blankState();
      const s = JSON.parse(raw);
      const base = blankState();
      return {
        ...base, ...s,
        settings: { ...base.settings, ...(s.settings || {}) },
        stats: { ...base.stats, ...(s.stats || {}) }
      };
    } catch (e) { return blankState(); }
  }
  let state = loadState();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} };

  /* ---------------- 题库 ---------------- */
  let BANK = [];
  let MAP = new Map();

  function rebuildBank() {
    const raw = Array.isArray(window.TCM_QUESTIONS) ? window.TCM_QUESTIONS : [];
    const merged = raw.concat(Array.isArray(state.imported) ? state.imported : []);
    const seen = new Set();
    BANK = [];
    for (const q of merged) {
      if (!q || !q.id || !q.stem || !Array.isArray(q.options)) continue;
      if (seen.has(q.id)) continue;
      seen.add(q.id);
      const SUBMAP = window.TCM_SUBJECT_MAP || {};
      const rawSub = String(q.subject || '未分类');
      BANK.push({
        id: String(q.id),
        subject: rawSub === '考研真题' ? (SUBMAP[q.id] || '中医基础理论') : rawSub,
        chapter: String(q.chapter || '未分类'),
        type: String(q.type || 'A1'),
        stem: String(q.stem),
        options: q.options.map(String),
        answer: (Array.isArray(q.answer) ? q.answer : [q.answer]).map(Number).filter(n => Number.isInteger(n)).sort((a, b) => a - b),
        explain: String(q.explain || ''),
        year: q.year ? String(q.year) : ''
      });
    }
    MAP = new Map(BANK.map(q => [q.id, q]));
  }

  const getQ = id => MAP.get(id);
  const chaptersOf = subject => {
    const out = [];
    for (const q of BANK) if (q.subject === subject && !out.includes(q.chapter)) out.push(q.chapter);
    return out;
  };
  const countBy = (fn) => BANK.filter(fn).length;

  /* ---------------- 小工具 ---------------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const shuffle = arr => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const fmtDur = sec => { sec = Math.max(0, Math.round(sec)); const m = Math.floor(sec / 60), s = sec % 60; return m > 0 ? `${m} 分 ${String(s).padStart(2, '0')} 秒` : `${s} 秒`; };
  const fmtClock = sec => { sec = Math.max(0, Math.round(sec)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`; };
  const sameSet = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const shuffleOptions = q => {
    if (!state.settings.shuffle) return { order: q.options.map((_, i) => i), q };
    const order = shuffle(q.options.map((_, i) => i));
    const options = order.map(i => q.options[i]);
    const answer = q.answer.map(i => order.indexOf(i)).sort((a, b) => a - b);
    return { order, q: { ...q, options, answer } };
  };

  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
  }

  function applyTheme() {
    const t = state.settings.theme;
    const dark = t === 'dark' || (t === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }
  function applyFont() {
    document.documentElement.style.setProperty('--fs-base', (state.settings.fontSize || 16) + 'px');
  }

  /* ---------------- 会话 ---------------- */
  let S = null;      // { mode, title, questions, answers, submitted, flags, idx, startedAt, deadline, finished, results }
  let tickHandle = null;

  function clearTick() { if (tickHandle) { clearInterval(tickHandle); tickHandle = null; } }

  function startClock() {
    return setInterval(() => {
      if (!S || S.finished) return;
      const rem = examRemaining();
      const el = document.querySelector('#clock');
      if (el) { el.textContent = fmtClock(rem); el.classList.toggle('warn', rem < 300); }
      if (rem <= 0) { finishSession(true); }
    }, 1000);
  }

  function startSession({ questions, mode, title, deadline = null }) {
    if (!questions.length) { toast('没有可用的题目'); return; }
    S = {
      mode, title,
      questions,
      answers: {},
      submitted: {},
      flags: {},
      idx: 0,
      startedAt: Date.now(),
      deadline,
      finished: false,
      results: null
    };
    if (mode === 'exam') {
      state.activeExam = {
        qids: questions.map(q => q.id),
        answers: {}, flags: {}, idx: 0,
        startedAt: S.startedAt, deadline
      };
      save();
    }
    clearTick();
    if (deadline) tickHandle = startClock();
    go('quiz');
  }

  function examRemaining() {
    if (!S || !S.deadline) return Infinity;
    return (S.deadline - Date.now()) / 1000;
  }

  function submitAnswer() {
    if (!S || S.finished) return;
    const q = S.questions[S.idx];
    const picked = S.answers[q.id];
    if (!picked || !picked.length) { toast('先选一个答案'); return; }
    if (S.mode === 'exam') { toast('模拟考中不即时判分，交卷后统一阅卷'); return; }
    if (S.submitted[q.id]) return;
    S.submitted[q.id] = true;
    const correct = sameSet(picked, q.answer);
    recordAnswer(q, correct);
    if (correct && state.settings.autoNext) setTimeout(() => nextQ(1), 420);
    renderQuiz();
  }

  function recordAnswer(q, correct) {
    const st = state.stats;
    st.answered++;
    if (correct) st.correct++;
    const bs = st.bySubject[q.subject] || (st.bySubject[q.subject] = { a: 0, c: 0 });
    bs.a++; if (correct) bs.c++;
    const dk = todayKey();
    const dy = st.days[dk] || (st.days[dk] = { a: 0, c: 0 });
    dy.a++; if (correct) dy.c++;
    if (correct) delete state.wrong[q.id];
    else state.wrong[q.id] = { n: ((state.wrong[q.id] || {}).n || 0) + 1, t: Date.now() };
    save();
  }

  function finishSession(auto = false) {
    if (!S || S.finished) return;
    S.finished = true;
    clearTick();
    const questions = S.questions;
    let correct = 0;
    const perSubject = {};
    for (const q of questions) {
      const picked = S.answers[q.id] || [];
      const ok = picked.length > 0 && sameSet(picked.slice().sort((a, b) => a - b), q.answer);
      if (ok) correct++;
      const ps = perSubject[q.subject] || (perSubject[q.subject] = { t: 0, c: 0 });
      ps.t++; if (ok) ps.c++;
      if (S.mode === 'exam') {
        if (!ok) state.wrong[q.id] = { n: ((state.wrong[q.id] || {}).n || 0) + 1, t: Date.now() };
        else delete state.wrong[q.id];
      }
    }
    const total = questions.length;
    if (S.mode === 'exam') {
      const st = state.stats;
      for (const q of questions) {
        const picked = S.answers[q.id] || [];
        const ok = picked.length > 0 && sameSet(picked.slice().sort((a, b) => a - b), q.answer);
        st.answered++;
        if (ok) st.correct++;
        const bs = st.bySubject[q.subject] || (st.bySubject[q.subject] = { a: 0, c: 0 });
        bs.a++; if (ok) bs.c++;
      }
      const dk = todayKey();
      const dy = st.days[dk] || (st.days[dk] = { a: 0, c: 0 });
      dy.a += total; dy.c += correct;
      state.activeExam = null;
      state.sessions.unshift({ at: Date.now(), mode: 'exam', total, correct, score: correct * POINTS, duration: Math.round((Date.now() - S.startedAt) / 1000), auto });
      state.sessions = state.sessions.slice(0, 30);
    } else {
      state.sessions.unshift({ at: Date.now(), mode: 'practice', total, correct, duration: Math.round((Date.now() - S.startedAt) / 1000) });
      state.sessions = state.sessions.slice(0, 30);
    }
    S.results = { total, correct, perSubject };
    save();
    go('result');
  }

  function nextQ(delta) {
    if (!S) return;
    if (!Number.isFinite(delta)) delta = 1;
    const n = S.questions.length;
    let i = S.idx + delta;
    if (!Number.isFinite(i)) i = 0;
    if (i < 0) return;
    if (i >= n) { if (S.mode === 'exam') { toast('已是最后一题'); return; } finishSession(); return; }
    S.idx = i;
    if (state.activeExam) state.activeExam.idx = i;
    renderQuiz();
  }

  function jumpTo(i) {
    if (!S || i < 0 || i >= S.questions.length) return;
    S.idx = i;
    if (state.activeExam) state.activeExam.idx = i;
    renderQuiz();
  }

  function choose(i) {
    if (!S || S.finished) return;
    const q = S.questions[S.idx];
    if (S.submitted[q.id]) return;
    const multi = q.type === 'X';
    const cur = S.answers[q.id] || [];
    let next;
    if (multi) next = cur.includes(i) ? cur.filter(x => x !== i) : cur.concat(i).sort((a, b) => a - b);
    else next = [i];
    S.answers[q.id] = next;
    if (state.activeExam) state.activeExam.answers[q.id] = next;
    if (S.mode === 'exam') save();
    renderQuiz();
  }

  /* ---------------- 视图路由 ---------------- */
  const main = () => $('#main');
  let currentView = 'home';

  function go(view) {
    currentView = view;
    if (view !== 'quiz') clearTick();
    document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    const el = main();
    el.innerHTML = '';
    switch (view) {
      case 'home': return renderHome(el);
      case 'practice': return renderPractice(el);
      case 'quiz': return renderQuiz();
      case 'exam': return renderExamSetup(el);
      case 'wrong': return renderWrong(el);
      case 'fav': return renderFav(el);
      case 'stats': return renderStats(el);
      case 'manage': return renderManage(el);
      case 'settings': return renderSettings(el);
      case 'result': return renderResult(el);
      default: return renderHome(el);
    }
  }

  /* ---------------- 首页 ---------------- */
  function renderHome(el) {
    const st = state.stats;
    const total = st.answered;
    const acc = pct(st.correct, total);
    const wrongN = Object.keys(state.wrong).length;
    const favN = Object.keys(state.fav).length;
    const exam = state.activeExam && (state.activeExam.deadline == null || state.activeExam.deadline > Date.now()) ? state.activeExam : null;

    el.innerHTML = `
      <div class="view-head">
        <div>
          <h1>中医综合 307 · 刷题</h1>
          <div class="sub">中医基础理论 / 中医诊断学 / 中药学 / 方剂学 / 中医内科学 / 针灸学 · 共 ${BANK.length} 题</div>
        </div>
        <button class="btn primary" data-act="quick">开始练习</button>
      </div>
      ${exam ? `<div class="card pad" style="margin-bottom:14px;display:flex;align-items:center;gap:14px;flex-wrap:wrap">
        <div><b>有一场模拟考没交卷</b><div class="small muted mt8">开始于 ${new Date(exam.startedAt).toLocaleString()}</div></div>
        <div class="right flex">
          <button class="btn" data-act="discard-exam">放弃</button>
          <button class="btn primary" data-act="resume-exam">继续考试</button>
        </div>
      </div>` : ''}
      <div class="grid c3">
        <div class="card kpi"><div class="label">累计答题</div><div class="value">${total}</div><div class="hint">正确率 ${acc}%</div></div>
        <div class="card kpi"><div class="label">错题</div><div class="value">${wrongN}</div><div class="hint">答对会自动移出</div></div>
        <div class="card kpi"><div class="label">收藏</div><div class="value">${favN}</div><div class="hint">随时回看</div></div>
      </div>
      ${BANK.some(q => q.year) ? `<div class="card pad mt14">
        <h3>历年真题</h3>
        <p class="small muted mt8">已收录 ${countBy(q => !!q.year)} 道，答案来自原卷答案页；题目已按科目并入上方分类。</p>
        <div class="chips mt14">
          ${years().map(y => `<button class="chip" data-act="year" data-year="${esc(y)}">${esc(y)} 年 <span class="muted small">${countBy(q => q.year === y)}</span></button>`).join('')}
        </div>
      </div>` : ''}
      <div class="grid c2 mt14">
        <div class="card pad">
          <h3>按科目练习</h3>
          <div class="chips mt14">
            ${SUBJECTS.map(s => `<button class="chip" data-act="subject" data-subject="${esc(s)}">${esc(s)} <span class="muted small">${countBy(q => q.subject === s)}</span></button>`).join('')}
          </div>
        </div>
        <div class="card pad">
          <h3>快捷入口</h3>
          <div class="chips mt14">
            <button class="chip" data-act="random20">随机 20 题</button>
            <button class="chip" data-act="wrong-redo">错题重做</button>
            <button class="chip" data-act="fav-redo">收藏重做</button>
            <button class="chip" data-act="exam-start">模拟考 100 题</button>
          </div>
          <p class="small muted mt14">提示：练习中按 <b>1~5</b> 选项、<b>Enter</b> 提交 / 下一题、<b>←→</b> 翻页。</p>
        </div>
      </div>`;

    el.querySelector('[data-act="quick"]').onclick = () => go('practice');
    el.querySelectorAll('[data-act="subject"]').forEach(b => b.onclick = () => startPractice({ subject: b.dataset.subject }));
    el.querySelectorAll('[data-act="year"]').forEach(b => b.onclick = () => startPractice({ year: b.dataset.year, count: 0 }));
    el.querySelector('[data-act="random20"]').onclick = () => startPractice({ random: 20 });
    el.querySelector('[data-act="wrong-redo"]').onclick = () => redoWrong();
    el.querySelector('[data-act="fav-redo"]').onclick = () => redoFav();
    el.querySelector('[data-act="exam-start"]').onclick = () => startExam();
    if (exam) {
      el.querySelector('[data-act="resume-exam"]').onclick = () => resumeExam(exam);
      el.querySelector('[data-act="discard-exam"]').onclick = () => { if (confirm('放弃这场考试？已选答案不会计入统计。')) { state.activeExam = null; save(); go('home'); } };
    }
  }

  /* ---------------- 练习设置 ---------------- */
  function renderPractice(el) {
    const subjects = SUBJECTS.filter(s => countBy(q => q.subject === s) > 0);
    el.innerHTML = `
      <div class="view-head"><div><h1>练习</h1><div class="sub">按科目和章节刷题，答完立刻看解析</div></div></div>
      <div class="card pad" style="max-width:640px">
        <label class="field"><span class="lb">科目</span>
          <select id="sel-subject">
            <option value="">全部科目</option>
            ${subjects.map(s => `<option value="${esc(s)}">${esc(s)}（${countBy(q => q.subject === s)} 题）</option>`).join('')}
          </select>
        </label>
        <label class="field"><span class="lb">章节</span>
          <select id="sel-chapter"><option value="">全部章节</option></select>
        </label>
        <label class="field"><span class="lb">年份（仅真题）</span>
          <select id="sel-year">
            <option value="">全部年份</option>
            ${years().map(y => `<option value="${esc(y)}">${esc(y)} 年</option>`).join('')}
          </select>
        </label>
        <label class="field"><span class="lb">题量</span>
          <select id="sel-count">
            <option value="10">10 题</option>
            <option value="20" selected>20 题</option>
            <option value="30">30 题</option>
            <option value="50">50 题</option>
            <option value="0">全部</option>
          </select>
        </label>
        <label class="field"><span class="lb">顺序</span>
          <select id="sel-order">
            <option value="seq">按章节顺序</option>
            <option value="rand">随机打乱</option>
          </select>
        </label>
        <div class="flex"><button class="btn primary" id="btn-start">开始</button><span class="small muted" id="pool-hint"></span></div>
      </div>`;

    const selS = $('#sel-subject'), selC = $('#sel-chapter'), selY = $('#sel-year'), hint = $('#pool-hint');
    const pool = () => {
      const s = selS.value, c = selC.value, y = selY.value;
      return BANK.filter(q => (!s || q.subject === s) && (!c || q.chapter === c) && (!y || q.year === y));
    };
    const refreshChapters = () => {
      const s = selS.value;
      const chs = s ? chaptersOf(s) : [...new Set(BANK.map(q => q.chapter))];
      selC.innerHTML = `<option value="">全部章节</option>` + chs.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
      updateHint();
    };
    const updateHint = () => { hint.textContent = `可选 ${pool().length} 题`; };
    selS.onchange = refreshChapters;
    selC.onchange = updateHint;
    selY.onchange = updateHint;
    refreshChapters();

    $('#btn-start').onclick = () => startPractice({ subject: selS.value, chapter: selC.value, year: selY.value, count: Number($('#sel-count').value), order: $('#sel-order').value });
  }

  function startPractice({ subject = '', chapter = '', year = '', count = 20, order = 'rand', random = 0 }) {
    let pool = BANK.filter(q => (!subject || q.subject === subject) && (!chapter || q.chapter === chapter) && (!year || q.year === year));
    if (random) { pool = shuffle(pool); pool = pool.slice(0, Math.min(random, pool.length)); }
    else {
      pool = order === 'seq' ? pool : shuffle(pool);
      if (count > 0) pool = pool.slice(0, Math.min(count, pool.length));
    }
    if (!pool.length) { toast('这个范围内没有题目'); return; }
    const title = [subject, chapter, year ? year + ' 年真题' : ''].filter(Boolean).join(' · ') || '随机练习';
    startSession({ questions: pool.map(q => shuffleOptions(q).q), mode: 'practice', title });
  }

  function years() {
    return Array.from(new Set(BANK.filter(q => q.year).map(q => String(q.year)))).sort().reverse();
  }

  function redoWrong() {
    const ids = Object.keys(state.wrong);
    const qs = ids.map(getQ).filter(Boolean);
    if (!qs.length) { toast('错题本是空的'); return; }
    startSession({ questions: shuffle(qs).map(q => shuffleOptions(q).q), mode: 'practice', title: '错题重做' });
  }
  function redoFav() {
    const ids = Object.keys(state.fav);
    const qs = ids.map(getQ).filter(Boolean);
    if (!qs.length) { toast('还没有收藏题目'); return; }
    startSession({ questions: shuffle(qs).map(q => shuffleOptions(q).q), mode: 'practice', title: '收藏重做' });
  }

  /* ---------------- 模拟考 ---------------- */
  function startExam() {
    if (BANK.length < 10) { toast('题库太少，先去题库页导入'); return; }
    const pool = shuffle(BANK).slice(0, Math.min(EXAM_SIZE, BANK.length));
    startSession({
      questions: pool.map(q => shuffleOptions(q).q),
      mode: 'exam',
      title: '模拟考 · ' + new Date().toLocaleDateString(),
      deadline: Date.now() + EXAM_MINUTES * 60 * 1000
    });
  }
  function resumeExam(ex) {
    const qs = (ex.qids || []).map(getQ).filter(Boolean);
    if (!qs.length) { state.activeExam = null; save(); toast('原题已不在题库中'); go('home'); return; }
    S = {
      mode: 'exam', title: '模拟考（续）', questions: qs,
      answers: { ...(ex.answers || {}) }, submitted: {}, flags: { ...(ex.flags || {}) },
      idx: Math.min(ex.idx || 0, qs.length - 1), startedAt: ex.startedAt,
      deadline: ex.deadline, finished: false, results: null
    };
    clearTick();
    tickHandle = setInterval(() => { if (!S || S.finished) return; renderQuiz(); }, 1000);
    go('quiz');
  }
  function renderExamSetup(el) {
    const minutes = Math.round(EXAM_MINUTES);
    el.innerHTML = `
      <div class="view-head"><div><h1>模拟考</h1><div class="sub">整卷计时，交卷后统一阅卷</div></div></div>
      <div class="card pad" style="max-width:620px">
        <div class="grid c2">
          <div><div class="label muted small">题量</div><div class="value" style="font-size:24px;font-weight:700">${Math.min(EXAM_SIZE, BANK.length)} 题</div></div>
          <div><div class="label muted small">时长</div><div class="value" style="font-size:24px;font-weight:700">${minutes} 分钟</div></div>
          <div><div class="label muted small">分值</div><div class="value" style="font-size:24px;font-weight:700">${Math.min(EXAM_SIZE, BANK.length) * POINTS} 分</div></div>
          <div><div class="label muted small">题库</div><div class="value" style="font-size:24px;font-weight:700">${BANK.length} 题</div></div>
        </div>
        <p class="small muted mt20">从全题库随机抽题，覆盖各科。时间到会自动交卷；中途可以退出，下次从首页继续。</p>
        <div class="flex mt14"><button class="btn primary" id="btn-exam">开始考试</button><button class="btn" id="btn-back">返回</button></div>
      </div>`;
    $('#btn-exam').onclick = () => startExam();
    $('#btn-back').onclick = () => go('home');
  }

  /* ---------------- 答题界面 ---------------- */
  function renderQuiz() {
    if (!S) { go('home'); return; }
    if (S.finished) { go('result'); return; }
    if (!S.questions.length) { toast('题库为空'); go('home'); return; }
    if (!Number.isFinite(S.idx) || S.idx < 0) S.idx = 0;
    if (S.idx >= S.questions.length) S.idx = S.questions.length - 1;
    const el = main();
    const q = S.questions[S.idx];
    if (!q) { go('home'); return; }
    const picked = S.answers[q.id] || [];
    const submitted = !!S.submitted[q.id];
    const isExam = S.mode === 'exam';
    const remaining = examRemaining();
    if (isExam && remaining <= 0) { finishSession(true); return; }

    const optsHtml = q.options.map((text, i) => {
      const cls = ['opt'];
      if (picked.includes(i)) cls.push('sel');
      if (submitted) {
        if (q.answer.includes(i)) cls.push('right');
        else if (picked.includes(i)) cls.push('wrong');
        else cls.push('dim');
      }
      return `<button class="${cls.join(' ')}" data-opt="${i}"><span class="k">${LETTERS[i]}</span><span>${esc(text)}</span></button>`;
    }).join('');

    const answeredCount = S.questions.filter(x => (S.answers[x.id] || []).length).length;
    const progress = pct(S.idx + 1, S.questions.length);

    let navHtml = '';
    if (isExam) {
      navHtml = `<div class="card pad mt14"><h3>答题卡</h3>
        <div class="small muted mt8">已答 ${answeredCount} / ${S.questions.length}</div>
        <div class="nav-grid mt14">
          ${S.questions.map((x, i) => {
            const ans = (S.answers[x.id] || []).length;
            const cls = [ans ? 'answered' : '', S.flags[x.id] ? 'flag' : '', i === S.idx ? 'cur' : ''].filter(Boolean).join(' ');
            return `<button class="${cls}" data-jump="${i}">${i + 1}</button>`;
          }).join('')}
        </div></div>`;
    }

    const feedbackHtml = submitted ? `
      <div class="feedback">
        <div class="verdict ${sameSet(picked.slice().sort((a, b) => a - b), q.answer) ? 'ok' : 'no'}">
          ${sameSet(picked.slice().sort((a, b) => a - b), q.answer) ? '✓ 回答正确' : '✗ 回答错误'}
        </div>
        <div class="answer-line">正确答案：${q.answer.map(i => LETTERS[i]).join('、')}　你的选择：${picked.map(i => LETTERS[i]).join('、')}</div>
        ${q.explain ? `<div class="explain">${esc(q.explain)}</div>` : ''}
        <div class="note-box">
          <div class="lb">我的笔记（自动保存）</div>
          <textarea id="note" rows="3" placeholder="记下这个考点、易错点……">${esc(state.notes[q.id] || '')}</textarea>
        </div>
      </div>` : '';

    el.innerHTML = `
      <div class="quiz-top">
        <div class="meta">
          <button class="icon-btn" data-act="quit">← 退出</button>
          <span class="tag">${esc(S.title)}</span>
          <span>${S.idx + 1} / ${S.questions.length}</span>
          <span class="muted">${esc(q.subject)} · ${esc(q.chapter)}</span>
          ${q.type === 'X' ? '<span class="tag amber">多选</span>' : '<span class="tag gray">单选</span>'}
        </div>
        <div class="flex">
          ${isExam ? `<span class="timer ${remaining < 300 ? 'warn' : ''}" id="clock">${fmtClock(remaining)}</span>` : `<span class="muted small">已答 ${answeredCount}</span>`}
          <button class="icon-btn ${state.fav[q.id] ? 'on' : ''}" data-act="fav" title="收藏">★</button>
        </div>
      </div>
      <div class="progress"><i style="width:${progress}%"></i></div>
      <div class="card q-card">
        <div class="q-stem">${esc(q.stem)}</div>
        <div class="opts">${optsHtml}</div>
        ${feedbackHtml}
      </div>
      <div class="quiz-actions">
        <button class="btn" data-act="prev" ${S.idx === 0 ? 'disabled' : ''}>上一题</button>
        ${submitted
          ? `<button class="btn primary" data-act="next">${S.idx === S.questions.length - 1 ? '完成练习' : '下一题'}</button>`
          : `<button class="btn primary" data-act="submit">${isExam ? '记录答案' : '提交答案'}</button>`}
        ${isExam ? `<button class="btn" data-act="flag">${S.flags[q.id] ? '取消标记' : '标记'}</button>` : ''}
        ${isExam ? `<button class="btn" data-act="next">下一题</button>` : ''}
        <span class="spacer"></span>
        ${isExam ? `<button class="btn primary" data-act="finish">交卷</button>` : (answeredCount ? `<button class="btn" data-act="finish">结束本次练习</button>` : '')}
      </div>
      ${navHtml}`;

    el.querySelectorAll('[data-opt]').forEach(b => b.onclick = () => choose(Number(b.dataset.opt)));
    const on = (act, fn) => { const b = el.querySelector(`[data-act="${act}"]`); if (b) b.onclick = fn; };
    on('prev', () => nextQ(-1));
    on('next', () => nextQ(1));
    on('submit', () => submitAnswer());
    on('quit', () => { if (isExam) { if (confirm('退出后可以从首页继续这场考试。')) { save(); go('home'); } } else { if (confirm('结束本次练习？')) finishSession(); } });
    on('finish', () => { if (confirm(isExam ? '交卷？' : '结束本次练习并查看小结？')) finishSession(); });
    on('flag', () => { S.flags[q.id] = !S.flags[q.id]; if (state.activeExam) state.activeExam.flags = S.flags; save(); renderQuiz(); });
    on('fav', () => { toggleFav(q.id); renderQuiz(); });
    el.querySelectorAll('[data-jump]').forEach(b => b.onclick = () => jumpTo(Number(b.dataset.jump)));
    const note = el.querySelector('#note');
    if (note) note.onchange = () => { state.notes[q.id] = note.value; save(); toast('笔记已保存'); };
  }

  function toggleFav(id) {
    if (state.fav[id]) { delete state.fav[id]; toast('已取消收藏'); }
    else { state.fav[id] = Date.now(); toast('已收藏'); }
    save();
  }

  /* ---------------- 结果 ---------------- */
  function renderResult(el) {
    if (!S || !S.results) { go('home'); return; }
    const { total, correct, perSubject } = S.results;
    const isExam = S.mode === 'exam';
    const score = correct * POINTS;
    const row = Object.entries(perSubject).map(([sub, v]) => `<tr><td>${esc(sub)}</td><td class="num">${v.c}/${v.t}</td><td class="num">${pct(v.c, v.t)}%</td></tr>`).join('');
    el.innerHTML = `
      <div class="view-head"><div><h1>${isExam ? '考试结果' : '练习小结'}</h1><div class="sub">${esc(S.title)}</div></div></div>
      <div class="card pad">
        <div class="score-hero">
          <div><div class="score-num">${isExam ? score : correct}<small>${isExam ? `分 / ${total * POINTS}` : `题答对`}</small></div>
            <div class="small muted mt8">共 ${total} 题 · 正确率 ${pct(correct, total)}% · 用时 ${fmtDur((Date.now() - S.startedAt) / 1000)}</div></div>
          <div class="right flex">
            <button class="btn" data-act="redo-wrong">重做本次错题</button>
            <button class="btn primary" data-act="home">回到首页</button>
          </div>
        </div>
        <div class="hr"></div>
        <table class="plain"><thead><tr><th>科目</th><th class="num">答对/总数</th><th class="num">正确率</th></tr></thead><tbody>${row}</tbody></table>
      </div>`;
    const wrongIds = S.questions.filter(q => {
      const picked = S.answers[q.id] || [];
      return !(picked.length && sameSet(picked.slice().sort((a, b) => a - b), q.answer));
    }).map(q => q.id);
    el.querySelector('[data-act="home"]').onclick = () => { S = null; go('home'); };
    el.querySelector('[data-act="redo-wrong"]').onclick = () => {
      const qs = wrongIds.map(getQ).filter(Boolean);
      if (!qs.length) { toast('这次全对，没有错题'); return; }
      startSession({ questions: shuffle(qs), mode: 'practice', title: '重做本次错题' });
    };
  }

  /* ---------------- 错题本 ---------------- */
  function renderWrong(el) {
    const ids = Object.keys(state.wrong).sort((a, b) => (state.wrong[b].t || 0) - (state.wrong[a].t || 0));
    const items = ids.map(getQ).filter(Boolean);
    el.innerHTML = `
      <div class="view-head"><div><h1>错题本</h1><div class="sub">${items.length} 题 · 答对后自动移出</div></div>
        <div class="flex">
          <button class="btn primary" data-act="redo" ${items.length ? '' : 'disabled'}>重做全部</button>
          <button class="btn danger" data-act="clear" ${items.length ? '' : 'disabled'}>清空</button>
        </div>
      </div>
      <div class="card pad">
        ${items.length ? `<div class="list">${items.map(q => `
          <div class="row">
            <div class="stem">${esc(q.stem)}</div>
            <div class="side">${esc(q.subject)}<br>错 ${state.wrong[q.id].n} 次</div>
            <button class="btn sm" data-one="${esc(q.id)}">做这题</button>
          </div>`).join('')}</div>` : `<div class="empty"><div class="big">✓</div>还没有错题，继续保持</div>`}
      </div>`;
    const redo = el.querySelector('[data-act="redo"]');
    if (redo) redo.onclick = () => { startSession({ questions: shuffle(items).map(q => shuffleOptions(q).q), mode: 'practice', title: '错题重做' }); };
    const clr = el.querySelector('[data-act="clear"]');
    if (clr) clr.onclick = () => { if (confirm('清空错题本？')) { state.wrong = {}; save(); renderWrong(el); } };
    el.querySelectorAll('[data-one]').forEach(b => b.onclick = () => { const q = getQ(b.dataset.one); if (q) startSession({ questions: [shuffleOptions(q).q], mode: 'practice', title: '单题练习' }); });
  }

  /* ---------------- 收藏 ---------------- */
  function renderFav(el) {
    const ids = Object.keys(state.fav).sort((a, b) => state.fav[b] - state.fav[a]);
    const items = ids.map(getQ).filter(Boolean);
    el.innerHTML = `
      <div class="view-head"><div><h1>收藏</h1><div class="sub">${items.length} 题</div></div>
        <button class="btn primary" data-act="redo" ${items.length ? '' : 'disabled'}>重做全部</button></div>
      <div class="card pad">
        ${items.length ? `<div class="list">${items.map(q => `
          <div class="row"><div class="stem">${esc(q.stem)}</div>
          <div class="side">${esc(q.subject)}</div>
          <button class="btn sm" data-one="${esc(q.id)}">做这题</button>
          <button class="btn sm danger" data-del="${esc(q.id)}">取消</button></div>`).join('')}</div>`
        : `<div class="empty"><div class="big">★</div>还没有收藏，答题时点右上角星号</div>`}
      </div>`;
    const redo = el.querySelector('[data-act="redo"]');
    if (redo) redo.onclick = () => { startSession({ questions: shuffle(items).map(q => shuffleOptions(q).q), mode: 'practice', title: '收藏重做' }); };
    el.querySelectorAll('[data-one]').forEach(b => b.onclick = () => { const q = getQ(b.dataset.one); if (q) startSession({ questions: [shuffleOptions(q).q], mode: 'practice', title: '单题练习' }); });
    el.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { delete state.fav[b.dataset.del]; save(); renderFav(el); });
  }

  /* ---------------- 统计 ---------------- */
  function renderStats(el) {
    const st = state.stats;
    const subs = SUBJECTS.filter(s => st.bySubject[s]);
    const rows = subs.map(s => {
      const v = st.bySubject[s];
      return `<div class="bar-row"><div>${esc(s)}</div><div class="bar"><i style="width:${pct(v.c, v.a)}%"></i></div><div class="num">${v.c}/${v.a}</div></div>`;
    }).join('');
    const days = Object.entries(st.days).sort((a, b) => a[0] < b[0] ? 1 : -1).slice(0, 14);
    const maxA = Math.max(1, ...days.map(d => d[1].a));
    const bars = days.map(([d, v]) => `<div class="bar-row"><div class="small muted">${d.slice(5)}</div><div class="bar"><i style="width:${Math.round(v.a / maxA * 100)}%"></i></div><div class="num">${v.a} 题</div></div>`).join('') || '<div class="muted small">还没有记录</div>';
    const sessions = state.sessions.slice(0, 10).map(s => `<tr><td>${new Date(s.at).toLocaleString()}</td><td>${s.mode === 'exam' ? '模拟考' : '练习'}</td><td class="num">${s.correct}/${s.total}</td><td class="num">${s.score != null ? s.score + ' 分' : pct(s.correct, s.total) + '%'}</td><td class="num">${fmtDur(s.duration)}</td></tr>`).join('');

    el.innerHTML = `
      <div class="view-head"><div><h1>统计</h1><div class="sub">总答题 ${st.answered} · 总正确率 ${pct(st.correct, st.answered)}%</div></div></div>
      <div class="grid c2">
        <div class="card pad"><h3>各科正确率</h3><div class="mt14">${rows || '<div class="muted small">还没有作答记录</div>'}</div></div>
        <div class="card pad"><h3>最近 14 天</h3><div class="mt14">${bars}</div></div>
      </div>
      <div class="card pad mt14"><h3>最近记录</h3>
        ${sessions ? `<table class="plain mt14"><thead><tr><th>时间</th><th>类型</th><th class="num">答对</th><th class="num">结果</th><th class="num">用时</th></tr></thead><tbody>${sessions}</tbody></table>` : '<div class="muted small mt14">还没有记录</div>'}
      </div>`;
  }

  /* ---------------- 题库管理 ---------------- */
  function renderManage(el) {
    const rows = SUBJECTS.map(s => `<tr><td>${esc(s)}</td><td class="num">${countBy(q => q.subject === s)}</td></tr>`).join('');
    el.innerHTML = `
      <div class="view-head"><div><h1>题库</h1><div class="sub">共 ${BANK.length} 题（内置 + 导入 ${state.imported.length}）</div></div></div>
      <div class="grid c2">
        <div class="card pad">
          <h3>题库构成</h3>
          <table class="plain mt14"><thead><tr><th>科目</th><th class="num">题数</th></tr></thead><tbody>${rows}</tbody></table>
        </div>
        <div class="card pad">
          <h3>导入自己的题目</h3>
          <p class="small muted mt8">粘贴 JSON 数组，或选择文件。字段：subject、chapter、type（A1/X）、stem、options（5 个）、answer（下标数组）、explain。也可以在这里导入之前「导出备份」的文件来恢复进度。</p>
          <textarea id="imp-text" rows="6" placeholder='[{"subject":"中药学","chapter":"解表药","type":"A1","stem":"...","options":["...","...","...","...","..."],"answer":[0],"explain":"..."}]'></textarea>
          <div class="flex mt14">
            <button class="btn primary" id="btn-import">导入</button>
            <input type="file" id="imp-file" accept=".json,.txt" style="display:none">
            <button class="btn" id="btn-file">选择文件</button>
            <button class="btn" id="btn-export">导出备份</button>
          </div>
        </div>
      </div>
      <div class="card pad mt14">
        <h3>危险操作</h3>
        <div class="flex mt14">
          <button class="btn danger" id="btn-clear-imp">清除导入的题目（${state.imported.length}）</button>
          <button class="btn danger" id="btn-reset">清空全部记录（含错题、统计、笔记）</button>
        </div>
      </div>`;

    const parseImport = text => {
      let data;
      try { data = JSON.parse(text); } catch (e) { toast('JSON 解析失败：' + e.message); return; }
      // 备份文件（含记录）：恢复
      if (data && !Array.isArray(data) && (data.imported || data.stats || data.wrong || data.sessions)) {
        if (!confirm('检测到这是备份文件。恢复会覆盖当前的错题、收藏、笔记、统计和导入题库，继续？')) return;
        const keepSettings = { ...state.settings };
        state = { ...blankState(), ...data, settings: { ...keepSettings, ...(data.settings || {}) } };
        save(); rebuildBank(); applyTheme(); applyFont();
        toast('备份已恢复');
        go('home');
        return;
      }
      if (!Array.isArray(data)) { toast('需要 JSON 数组（题目）或备份文件'); return; }
      const add = [];
      data.forEach((raw, i) => {
        if (!raw || !raw.stem || !Array.isArray(raw.options) || raw.options.length < 2) return;
        const id = 'imp-' + Date.now().toString(36) + '-' + i;
        add.push({
          id,
          subject: raw.subject || '未分类',
          chapter: raw.chapter || '未分类',
          type: raw.type === 'X' ? 'X' : 'A1',
          stem: String(raw.stem),
          options: raw.options.map(String),
          answer: (Array.isArray(raw.answer) ? raw.answer : [raw.answer]).map(Number),
          explain: String(raw.explain || '')
        });
      });
      if (!add.length) { toast('没有解析出有效题目'); return; }
      state.imported = state.imported.concat(add);
      save(); rebuildBank();
      toast(`已导入 ${add.length} 题`);
      renderManage(el); renderHomeIfNeeded();
    };
    const renderHomeIfNeeded = () => {};

    $('#btn-import').onclick = () => { const t = $('#imp-text').value.trim(); if (!t) { toast('先粘贴内容'); return; } parseImport(t); };
    $('#btn-file').onclick = () => $('#imp-file').click();
    $('#imp-file').onchange = e => {
      const f = e.target.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => parseImport(String(r.result));
      r.readAsText(f, 'utf-8');
    };
    $('#btn-export').onclick = () => {
      const payload = { exportedAt: new Date().toISOString(), settings: state.settings, wrong: state.wrong, fav: state.fav, notes: state.notes, imported: state.imported, stats: state.stats, sessions: state.sessions };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `中医307备份-${todayKey()}.json`;
      a.click(); URL.revokeObjectURL(a.href);
      toast('已导出');
    };
    $('#btn-clear-imp').onclick = () => { if (!state.imported.length) { toast('没有导入题目'); return; } if (confirm('清除全部导入题目？错题/收藏里的对应记录会失效。')) { state.imported = []; save(); rebuildBank(); renderManage(el); } };
    $('#btn-reset').onclick = () => { if (confirm('清空全部记录？此操作不可恢复。')) { const imp = state.imported; state = blankState(); state.imported = imp; save(); rebuildBank(); applyTheme(); applyFont(); go('home'); } };
  }

  /* ---------------- 设置 ---------------- */
  function renderSettings(el) {
    const s = state.settings;
    el.innerHTML = `
      <div class="view-head"><div><h1>设置</h1><div class="sub">都保存在本机</div></div></div>
      <div class="card pad" style="max-width:620px">
        <label class="field"><span class="lb">主题</span>
          <select id="set-theme">
            <option value="auto" ${s.theme === 'auto' ? 'selected' : ''}>跟随系统</option>
            <option value="light" ${s.theme === 'light' ? 'selected' : ''}>浅色</option>
            <option value="dark" ${s.theme === 'dark' ? 'selected' : ''}>深色</option>
          </select>
        </label>
        <label class="field"><span class="lb">字号（${s.fontSize}px）</span>
          <select id="set-font">
            ${[14, 15, 16, 17, 18, 20].map(n => `<option value="${n}" ${s.fontSize === n ? 'selected' : ''}>${n}px</option>`).join('')}
          </select>
        </label>
        <label class="field flex" style="align-items:center;gap:10px">
          <input type="checkbox" id="set-shuffle" ${s.shuffle ? 'checked' : ''} style="width:auto">
          <span>选项顺序打乱（防止背选项）</span>
        </label>
        <label class="field flex" style="align-items:center;gap:10px">
          <input type="checkbox" id="set-auto" ${s.autoNext ? 'checked' : ''} style="width:auto">
          <span>答对后自动进入下一题</span>
        </label>
        <p class="small muted">数据存在浏览器 localStorage，换浏览器或清理缓存会丢失，重要进度请用「题库 → 导出备份」。</p>
      </div>`;
    $('#set-theme').onchange = e => { s.theme = e.target.value; save(); applyTheme(); };
    $('#set-font').onchange = e => { s.fontSize = Number(e.target.value); save(); applyFont(); renderSettings(el); };
    $('#set-shuffle').onchange = e => { s.shuffle = e.target.checked; save(); };
    $('#set-auto').onchange = e => { s.autoNext = e.target.checked; save(); };
  }

  /* ---------------- 键盘 ---------------- */
  document.addEventListener('keydown', e => {
    if (currentView !== 'quiz' || !S || S.finished) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return;
    if (/^[1-9]$/.test(e.key)) { const i = Number(e.key) - 1; const q = S.questions[S.idx]; if (i < q.options.length) { e.preventDefault(); choose(i); } return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      const q = S.questions[S.idx];
      if (S.submitted[q.id] || S.mode === 'exam') nextQ(1); else submitAnswer();
      return;
    }
    if (e.key === 'ArrowRight') { e.preventDefault(); nextQ(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); nextQ(-1); }
    if (e.key === 'f' || e.key === 'F') { const q = S.questions[S.idx]; toggleFav(q.id); renderQuiz(); }
  });

  /* ---------------- 启动 ---------------- */
  document.querySelectorAll('#nav button').forEach(b => b.onclick = () => { if (currentView === 'quiz' && S && !S.finished) { if (!confirm('离开当前答题？进度不会保存。')) return; S = null; } go(b.dataset.view); });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (state.settings.theme === 'auto') applyTheme(); });

  rebuildBank();
  applyTheme();
  applyFont();
  go('home');

  // 调试/自检钩子（不影响正常使用）
  window.__tcm = {
    getState: () => state,
    getSession: () => S,
    bank: () => BANK,
    startPractice, startExam, choose, submitAnswer, nextQ, jumpTo, finishSession, go
  };

  if (!BANK.length) {
    toast('题库为空：请检查 data/ 目录下的题库文件');
  }
})();
