'use strict';

// ===== 設定 =====
const STORAGE_KEY = 'stats2quiz.v1';
const MIX_COUNT = 10; // 「全分野ランダム」で出題する問題数
const LETTERS = ['A', 'B', 'C', 'D', 'E'];

// ===== 状態 =====
const state = {
  categories: [],      // [{id, name, file, prefix}]
  questions: [],       // 全問題
  byId: new Map(),     // id -> 問題
  session: null,       // 出題中のセッション
};

// ===== 学習記録（localStorage） =====
// record.q[問題id] = { c: 正解回数, w: 不正解回数, last: 1(直近正解) | 0(直近不正解) }
function loadRecord() {
  try {
    const r = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (r && typeof r === 'object' && r.q) return r;
  } catch (e) { /* 壊れていたら初期化 */ }
  return { q: {} };
}
let record = loadRecord();

function saveRecord() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(record)); } catch (e) { /* 保存できない環境 */ }
}

function recordAnswer(id, correct) {
  const r = record.q[id] || { c: 0, w: 0, last: 1 };
  if (correct) r.c += 1; else r.w += 1;
  r.last = correct ? 1 : 0;
  record.q[id] = r;
  saveRecord();
}

// ===== メモ（localStorage） =====
// memos[問題id] = { t: 本文, u: 更新日時(ISO) }
const MEMO_KEY = 'stats2quiz.memo.v1';
function loadMemos() {
  try {
    const m = JSON.parse(localStorage.getItem(MEMO_KEY));
    if (m && typeof m === 'object') return m;
  } catch (e) { /* 壊れていたら初期化 */ }
  return {};
}
let memos = loadMemos();

function getMemo(id) { return memos[id] ? memos[id].t : ''; }

function setMemo(id, text) {
  if (text.trim()) memos[id] = { t: text, u: new Date().toISOString() };
  else delete memos[id];
  try { localStorage.setItem(MEMO_KEY, JSON.stringify(memos)); } catch (e) { /* 保存できない環境 */ }
}

function memoIds() {
  return state.questions.filter(q => memos[q.id]).map(q => q.id);
}

function isWrong(id) {
  const r = record.q[id];
  return !!r && r.last === 0;
}

function categoryStats(catId) {
  const qs = state.questions.filter(q => q.category === catId);
  let c = 0, w = 0, tried = 0, wrong = 0;
  for (const q of qs) {
    const r = record.q[q.id];
    if (!r) continue;
    c += r.c; w += r.w; tried += 1;
    if (r.last === 0) wrong += 1;
  }
  return { total: qs.length, correct: c, attempts: c + w, tried, wrong };
}

// ===== DOM ヘルパー =====
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.setAttribute('style', v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function renderMath(el) {
  if (typeof window.renderMathInElement !== 'function') return;
  window.renderMathInElement(el, {
    delimiters: [
      { left: '$$', right: '$$', display: true },
      { left: '$', right: '$', display: false },
    ],
    throwOnError: false,
  });
}

// 改行(\n)で段落に分け、数式を描画したブロックを返す
function rich(cls, text) {
  const div = h('div', { class: cls });
  for (const line of String(text).split('\n')) {
    if (line.trim() === '') continue;
    div.append(h('p', {}, line));
  }
  renderMath(div);
  return div;
}

function inlineRich(text) {
  const span = h('span', {}, text);
  renderMath(span);
  return span;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pct(c, n) {
  return n === 0 ? null : Math.round((c / n) * 100);
}

const app = () => document.getElementById('app');

function show(...nodes) {
  const root = app();
  root.replaceChildren(...nodes);
  window.scrollTo(0, 0);
}

// ===== ホーム画面 =====
function renderHome() {
  let c = 0, n = 0;
  for (const r of Object.values(record.q)) { c += r.c; n += r.c + r.w; }
  const overall = pct(c, n);
  const wrongIds = state.questions.filter(q => isWrong(q.id)).map(q => q.id);
  const triedCount = state.questions.filter(q => record.q[q.id]).length;

  const summary = h('section', { class: 'card summary' },
    h('div', {},
      h('div', { class: 'big' }, overall == null ? '—' : `${overall}%`),
      h('div', { class: 'label' }, '全体の正答率')),
    h('div', {},
      h('div', { class: 'big' }, `${triedCount}/${state.questions.length}`),
      h('div', { class: 'label' }, '解いた問題')),
  );

  const reviewBtn = h('button', {
    class: 'btn primary',
    disabled: wrongIds.length === 0,
    onclick: () => startSession({ title: '復習モード', ids: shuffle(wrongIds), review: true }),
  }, wrongIds.length ? `間違えた問題を復習（${wrongIds.length}問）` : '復習する問題はありません');

  const mixBtn = h('button', {
    class: 'btn',
    onclick: () => startSession({
      title: '全分野ランダム',
      ids: shuffle(state.questions.map(q => q.id)).slice(0, MIX_COUNT),
    }),
  }, `全分野からランダム ${MIX_COUNT}問`);

  const nMemo = memoIds().length;
  const memoBtn = h('button', { class: 'btn', onclick: renderMemos },
    nMemo ? `📝 メモ一覧（${nMemo}件）` : '📝 メモ一覧');

  const list = h('div', { class: 'cat-list' },
    state.categories.map(cat => {
      const s = categoryStats(cat.id);
      const rate = pct(s.correct, s.attempts);
      return h('button', {
        class: 'cat',
        onclick: () => startSession({
          title: cat.name,
          ids: shuffle(state.questions.filter(q => q.category === cat.id).map(q => q.id)),
        }),
      },
        h('div', { class: 'cat-head' },
          h('span', { class: 'cat-name' }, cat.name),
          h('span', { class: 'cat-rate' }, rate == null ? '未挑戦' : `${rate}%`)),
        h('div', { class: 'cat-meta' },
          `全${s.total}問・解いた ${s.tried}問`,
          s.attempts ? `・${s.attempts}回中${s.correct}回正解` : '',
          s.wrong ? h('span', { class: 'warn' }, `・要復習 ${s.wrong}`) : ''),
        h('div', { class: 'bar' }, h('span', { style: `width:${rate ?? 0}%` })),
      );
    }),
  );

  const reset = h('button', {
    class: 'btn ghost',
    onclick: () => {
      if (confirm('学習記録（正答率・復習リスト）をすべて消去します。よろしいですか？')) {
        record = { q: {} };
        saveRecord();
        renderHome();
      }
    },
  }, '学習記録をリセット');

  show(
    h('h1', {}, '統計検定2級ドリル'),
    h('p', { class: 'sub' }, `全${state.questions.length}問・${state.categories.length}分野`),
    summary,
    h('div', { style: 'margin-top:16px' }, reviewBtn, mixBtn, memoBtn),
    h('h2', {}, '分野を選んで出題'),
    list,
    h('div', { class: 'footer' }, reset,
      h('p', { class: 'note' },
        '本アプリは統計検定2級の出題範囲に沿ったオリジナル問題による非公式の学習用アプリです。統計検定の実施団体とは関係ありません。')),
  );
}

// ===== 出題 =====
function startSession({ title, ids, review = false }) {
  if (!ids.length) return;
  state.session = { title, ids, review, index: 0, results: [] };
  renderQuestion();
}

function renderQuestion() {
  const s = state.session;
  const q = state.byId.get(s.ids[s.index]);
  const cat = state.categories.find(c => c.id === q.category);
  const choices = shuffle(q.choices);
  let answered = false;

  const top = h('div', { class: 'topbar' },
    h('button', { class: 'btn ghost', onclick: () => finishSession(true) }, '← やめる'),
    h('div', { class: 'title' }, s.title),
    h('div', { class: 'count' }, `${s.index + 1} / ${s.ids.length}`),
  );
  const progress = h('div', { class: 'progress' },
    h('span', { style: `width:${(s.index / s.ids.length) * 100}%` }));

  const hints = q.hints || [];
  let hintShown = 0;
  const hintList = h('div', { class: 'hint-list' });
  const hintBtn = hints.length ? h('button', {
    class: 'btn hint-btn',
    onclick: () => {
      hintList.append(rich('hint', `💡 ヒント${hints.length > 1 ? hintShown + 1 : ''}：${hints[hintShown]}`));
      hintShown += 1;
      if (hintShown >= hints.length) hintBtn.remove();
      else hintBtn.textContent = `次のヒントを見る（${hintShown + 1}/${hints.length}）`;
    },
  }, hints.length > 1 ? `ヒントを見る（1/${hints.length}）` : 'ヒントを見る') : '';

  const feedback = h('div', { class: 'feedback' });
  const nextBar = h('div', { class: 'next-bar' });

  const buttons = choices.map((text, i) => h('button', {
    class: 'choice',
    onclick: () => choose(i),
  },
    h('span', { class: 'mark' }, LETTERS[i]),
    h('span', { class: 'body' }, inlineRich(text)),
  ));

  function choose(i) {
    if (answered) return;
    answered = true;
    const correct = choices[i] === q.answer;
    recordAnswer(q.id, correct);
    if (hintBtn) hintBtn.remove();
    s.results.push({ id: q.id, correct });

    buttons.forEach((b, j) => {
      b.disabled = true;
      if (choices[j] === q.answer) b.classList.add('correct');
      else if (j === i) b.classList.add('wrong');
      else b.classList.add('dim');
    });

    feedback.replaceChildren(
      h('section', { class: 'card explain' },
        h('div', { class: `verdict ${correct ? 'ok' : 'ng'}` }, correct ? '正解！' : '不正解'),
        correct ? '' : h('p', {}, '正解：', inlineRich(q.answer)),
        h('h3', {}, '解説'),
        rich('', q.explanation),
        (q.qa || []).length ? h('div', { class: 'qa' },
          h('h3', {}, '補足 Q&A'),
          q.qa.map(item => h('div', { class: 'qa-item' },
            rich('qa-q', `Q. ${item.q}`),
            rich('qa-a', `A. ${item.a}`)))) : '',
      ),
    );

    const last = s.index === s.ids.length - 1;
    nextBar.replaceChildren(h('button', {
      class: 'btn primary',
      onclick: () => {
        if (last) finishSession(false);
        else { s.index += 1; renderQuestion(); }
      },
    }, last ? '結果を見る' : '次の問題 →'));

    feedback.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  show(
    top,
    progress,
    h('section', { class: 'card' },
      h('span', { class: 'badge' }, `${cat ? cat.name : q.category}・難易度 ${'★'.repeat(q.difficulty)}`),
      rich('question', q.question),
    ),
    hintList,
    hintBtn,
    h('div', { class: 'choices' }, buttons),
    feedback,
    memoSection(q.id),
    nextBar,
  );
}

function memoSection(id) {
  const ta = h('textarea', {
    class: 'memo-input',
    rows: 3,
    placeholder: '疑問点や覚えておきたいことを書いておきましょう（自動で保存されます）',
  });
  ta.value = getMemo(id);
  const status = h('span', { class: 'memo-status' });
  let timer;
  ta.addEventListener('input', () => {
    setMemo(id, ta.value);
    status.textContent = '保存しました';
    clearTimeout(timer);
    timer = setTimeout(() => { status.textContent = ''; }, 1500);
  });
  return h('details', { class: 'card memo', open: !!getMemo(id) },
    h('summary', {}, '📝 この問題のメモ', status),
    ta);
}

// ===== メモ一覧 =====
function memoExportText() {
  const lines = [`【統計2級ドリル メモ】${new Date().toLocaleDateString('ja-JP')}`];
  for (const id of memoIds()) {
    const q = state.byId.get(id);
    const cat = state.categories.find(c => c.id === q.category);
    const head = q.question.split('\n')[0];
    lines.push('', `■ ${id}（${cat ? cat.name : q.category}）`,
      `問題：${head.length > 50 ? head.slice(0, 50) + '…' : head}`,
      `メモ：${memos[id].t}`);
  }
  return lines.join('\n');
}

async function copyText(text, btn) {
  const label = btn.textContent;
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'コピーしました';
  } catch (e) {
    btn.textContent = 'コピーできませんでした';
  }
  setTimeout(() => { btn.textContent = label; }, 1800);
}

function renderMemos() {
  const ids = memoIds();
  const items = ids.map(id => {
    const q = state.byId.get(id);
    const cat = state.categories.find(c => c.id === q.category);
    const head = q.question.split('\n')[0];
    return h('section', { class: 'card memo-card' },
      h('span', { class: 'badge' }, `${cat ? cat.name : q.category}・${id}`),
      h('div', { class: 'memo-q' }, inlineRich(head.length > 70 ? head.slice(0, 70) + '…' : head)),
      h('div', { class: 'memo-text' }, memos[id].t),
      (q.qa || []).length ? h('div', { class: 'sub' }, `補足 Q&A ${q.qa.length}件あり`) : '',
      h('button', {
        class: 'btn',
        onclick: () => startSession({ title: 'メモの問題', ids: [id] }),
      }, 'この問題を解く'));
  });

  const copyBtn = h('button', { class: 'btn primary', disabled: !ids.length,
    onclick: () => copyText(memoExportText(), copyBtn) }, 'メモをすべてコピー');
  const shareBtn = navigator.share && ids.length
    ? h('button', { class: 'btn', onclick: () => navigator.share({ text: memoExportText() }).catch(() => {}) }, 'メモを共有（メール・メモアプリなど）')
    : '';

  show(
    h('div', { class: 'topbar' },
      h('button', { class: 'btn ghost', onclick: renderHome }, '← ホーム'),
      h('div', { class: 'title' }, 'メモ一覧'),
      h('div', { class: 'count' }, `${ids.length}件`)),
    ids.length
      ? h('p', { class: 'sub' }, '問題を解くときに「📝 この問題のメモ」から書けます。コピーした内容を Claude に渡すと、疑問点への補足解説を問題に追加できます。')
      : h('p', { class: 'sub' }, 'まだメモはありません。問題画面の「📝 この問題のメモ」から書けます。'),
    copyBtn, shareBtn,
    h('div', { class: 'memo-list' }, items),
  );
}

function finishSession(aborted) {
  const s = state.session;
  if (!s || s.results.length === 0) { state.session = null; renderHome(); return; }
  const ok = s.results.filter(r => r.correct).length;
  const wrongIds = s.results.filter(r => !r.correct).map(r => r.id);

  const items = s.results.map(r => {
    const q = state.byId.get(r.id);
    const text = q.question.split('\n')[0];
    return h('div', { class: 'review-item' },
      h('span', { class: `icon ${r.correct ? 'ok' : 'ng'}` }, r.correct ? '○' : '×'),
      inlineRich(text.length > 60 ? text.slice(0, 60) + '…' : text));
  });

  show(
    h('div', { class: 'topbar' }, h('div', { class: 'title' }, `${s.title}${aborted ? '（中断）' : ''}`)),
    h('section', { class: 'card score' },
      h('div', { class: 'big' }, `${ok} / ${s.results.length}`),
      h('div', { class: 'sub' }, `正答率 ${pct(ok, s.results.length)}%`)),
    h('div', { class: 'review-list' }, items),
    wrongIds.length
      ? h('button', {
          class: 'btn primary',
          onclick: () => startSession({ title: `${s.title}（解き直し）`, ids: shuffle(wrongIds), review: true }),
        }, `間違えた ${wrongIds.length}問を解き直す`)
      : '',
    h('button', { class: 'btn', onclick: () => { state.session = null; renderHome(); } }, 'ホームへ戻る'),
  );
}

// ===== 起動 =====
async function loadData() {
  const res = await fetch('data/categories.json');
  if (!res.ok) throw new Error('categories.json を読み込めません');
  state.categories = await res.json();
  const lists = await Promise.all(state.categories.map(async c => {
    const r = await fetch(`data/${c.file}`);
    if (!r.ok) throw new Error(`${c.file} を読み込めません`);
    return r.json();
  }));
  state.questions = lists.flat();
  state.byId = new Map(state.questions.map(q => [q.id, q]));
}

async function main() {
  try {
    await loadData();
    renderHome();
  } catch (e) {
    show(h('p', { class: 'error' }, `データの読み込みに失敗しました：${e.message}`));
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* 非対応環境では無視 */ });
  }
}

main();
