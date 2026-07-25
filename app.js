/* ===== ターゲット1900 マスター =====
 * data/words.json: [{n, w, m, d:[...], ex, tr}, ...]
 *   n=通し番号(1-1900) w=見出し語 m=意味 d=派生・関連 ex=例文 tr=例文訳
 */
'use strict';

// ---------- 定数 ----------
const PARTS = [
  { id: 1, name: 'Part 1 基本単語', from: 1, to: 800 },
  { id: 2, name: 'Part 2 重要単語', from: 801, to: 1500 },
  { id: 3, name: 'Part 3 差がつく単語', from: 1501, to: 1900 },
];
const SEC_SIZE = 100;
const XP_PER_LEVEL = l => 80 + (l - 1) * 40; // レベルlに必要なXP
// SRS間隔(日): box 0..7
const SRS_INTERVALS = [0, 1, 2, 4, 7, 15, 30, 60];

const BADGES = [
  { id: 'first',    emoji: '🐣', name: 'はじめの一歩', desc: '初めて学習した' },
  { id: 'streak3',  emoji: '🔥', name: '三日坊主克服', desc: '3日連続で学習' },
  { id: 'streak7',  emoji: '⚡', name: '一週間の炎', desc: '7日連続で学習' },
  { id: 'streak30', emoji: '🌋', name: '燃え尽きぬ炎', desc: '30日連続で学習' },
  { id: 'learn100', emoji: '📚', name: '100語の旅人', desc: '100語に出会った' },
  { id: 'learn500', emoji: '🚀', name: '500語の探検家', desc: '500語に出会った' },
  { id: 'learn1000', emoji: '🌟', name: '1000語の勇者', desc: '1000語に出会った' },
  { id: 'learn1900', emoji: '👑', name: '1900制覇', desc: '全単語に出会った' },
  { id: 'master100', emoji: '💎', name: 'マスター100', desc: '100語をマスター' },
  { id: 'master500', emoji: '🏆', name: 'マスター500', desc: '500語をマスター' },
  { id: 'perfect10', emoji: '🎯', name: 'パーフェクト', desc: 'クイズ10問全問正解' },
  { id: 'combo10',  emoji: '🌈', name: 'コンボの達人', desc: '10連続正解コンボ' },
  { id: 'quiz1000', emoji: '⚔️', name: 'クイズ戦士', desc: 'クイズに1000問回答' },
  { id: 'sec1',     emoji: '🥇', name: 'セクション制覇', desc: '1セクション全マスター' },
  { id: 'night',    emoji: '🦉', name: '夜ふくろう', desc: '深夜0時以降に学習' },
  { id: 'early',    emoji: '🌅', name: '朝活マスター', desc: '朝6時前に学習' },
];

// ---------- 状態 ----------
let WORDS = [];            // 全単語
let byN = new Map();
const LS_KEY = 'target1900_state_v1';

let S = {                   // 永続化する状態
  xp: 0, level: 1,
  streak: 0, lastStudy: null, // 'YYYY-MM-DD'
  dailyGoal: 20,
  days: {},                 // 'YYYY-MM-DD' -> {learned, quizzed, correct}
  words: {},                // n -> {box, due:'YYYY-MM-DD', seen, ok, ng, mastered}
  badges: [],
  quizTotal: 0,
  bestCombo: 0,
  lastSection: 1,
  quizRange: 'all',
  voiceName: null,
  muteVoice: false,
  onboarded: false,
};

function save() { localStorage.setItem(LS_KEY, JSON.stringify(S)); }
function load() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) S = Object.assign(S, JSON.parse(raw));
  } catch (e) { console.warn('state load failed', e); }
}

const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
function dateAdd(s, days) {
  const d = new Date(s + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function dayRec(dateS = todayStr()) {
  if (!S.days[dateS]) S.days[dateS] = { learned: 0, quizzed: 0, correct: 0 };
  return S.days[dateS];
}
function wordRec(n) {
  if (!S.words[n]) S.words[n] = { box: 0, due: todayStr(), seen: 0, ok: 0, ng: 0, mastered: false };
  return S.words[n];
}

// ---------- 効果音 ----------
let audioCtx = null;
function beep(freqs, dur = 0.09, type = 'sine', gain = 0.12) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    freqs.forEach((f, i) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(gain, audioCtx.currentTime + i * dur);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + i * dur + dur);
      o.connect(g).connect(audioCtx.destination);
      o.start(audioCtx.currentTime + i * dur);
      o.stop(audioCtx.currentTime + i * dur + dur);
    });
  } catch (e) { /* noop */ }
}
const sndOK = () => beep([660, 880], 0.09, 'sine');
const sndNG = () => beep([220, 165], 0.13, 'triangle', 0.09);
const sndLevel = () => beep([523, 659, 784, 1047], 0.11, 'sine', 0.14);
const sndBadge = () => beep([784, 988, 1175], 0.1, 'sine', 0.13);

// 自然な英語音声を優先 (ジョーク音声や日本語音声へのフォールバックを確実に回避)
const GOOD_VOICES = ['Samantha', 'Karen', 'Daniel', 'Moira', 'Tessa'];
let VOICES = [];
function refreshVoices() {
  try { VOICES = speechSynthesis.getVoices() || []; } catch (e) { VOICES = []; }
}
if ('speechSynthesis' in window) {
  refreshVoices();
  speechSynthesis.onvoiceschanged = refreshVoices;
  // Safari等は初回が空のことがあるので少し遅れて再取得
  setTimeout(refreshVoices, 250);
  setTimeout(refreshVoices, 1000);
}
function englishVoices() {
  if (!VOICES.length) refreshVoices();
  return VOICES.filter(v => v.lang && v.lang.toLowerCase().startsWith('en'));
}
function goodVoices() {
  const en = englishVoices();
  const good = en.filter(v => GOOD_VOICES.some(g => v.name.startsWith(g)));
  return good.length ? good : en;
}
function pickVoice() {
  const vs = englishVoices();
  if (S.voiceName) {
    const v = vs.find(v => v.name === S.voiceName);
    if (v) return v;
  }
  for (const name of GOOD_VOICES) {
    const v = vs.find(v => v.name.startsWith(name));
    if (v) return v;
  }
  return vs[0] || null;
}
let speakRetry = null;
function speak(text) {
  try {
    if (S.muteVoice || !('speechSynthesis' in window)) return;
    clearTimeout(speakRetry);
    const v = pickVoice();
    if (!v) {
      // 英語音声がまだロードされていない: 日本語音声で読ませず、少し待って再試行
      speakRetry = setTimeout(() => {
        refreshVoices();
        const v2 = pickVoice();
        if (v2) speak(text);
      }, 350);
      return;
    }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = v;
    u.lang = v.lang || 'en-US';
    u.rate = 0.9;
    u.pitch = 1.0;
    u.volume = 0.9;
    speechSynthesis.speak(u);
  } catch (e) { /* noop */ }
}

// ---------- 演出 ----------
function toast(msg, cls = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + cls;
  el.textContent = msg;
  document.getElementById('toast-layer').appendChild(el);
  setTimeout(() => el.remove(), 3100);
}

const confettiCanvas = () => document.getElementById('confetti-canvas');
function confetti(count = 90) {
  const cv = confettiCanvas(), ctx = cv.getContext('2d');
  cv.width = innerWidth; cv.height = innerHeight;
  const colors = ['#1565d8', '#ff9800', '#2e9e5b', '#7c4dff', '#e91e63', '#ffd54f'];
  const parts = Array.from({ length: count }, () => ({
    x: Math.random() * cv.width, y: -20 - Math.random() * cv.height * 0.4,
    vx: (Math.random() - 0.5) * 3, vy: 2.5 + Math.random() * 3.5,
    size: 6 + Math.random() * 7, rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.25,
    color: colors[Math.floor(Math.random() * colors.length)],
  }));
  let frames = 0;
  (function tick() {
    ctx.clearRect(0, 0, cv.width, cv.height);
    parts.forEach(p => {
      p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    });
    if (++frames < 160) requestAnimationFrame(tick);
    else ctx.clearRect(0, 0, cv.width, cv.height);
  })();
}

// ---------- ゲーミフィケーション ----------
function addXP(amount) {
  S.xp += amount;
  let leveled = false;
  while (S.xp >= XP_PER_LEVEL(S.level)) {
    S.xp -= XP_PER_LEVEL(S.level);
    S.level++;
    leveled = true;
  }
  if (leveled) {
    sndLevel(); confetti(120);
    toast(`🎉 レベルアップ！ Lv.${S.level}`, 'gold');
  }
  renderHeader();
  save();
}

function touchStreak() {
  const t = todayStr();
  if (S.lastStudy === t) return;
  if (S.lastStudy === dateAdd(t, -1)) S.streak++;
  else S.streak = 1;
  S.lastStudy = t;
  if (S.streak > 1) toast(`🔥 ${S.streak}日連続！`, 'gold');
  checkBadges();
  save();
}

function earnBadge(id) {
  if (S.badges.includes(id)) return;
  const b = BADGES.find(x => x.id === id);
  if (!b) return;
  S.badges.push(id);
  sndBadge(); confetti(70);
  toast(`${b.emoji} バッジ獲得「${b.name}」`, 'gold');
  save();
}

function checkBadges() {
  const seen = Object.values(S.words).filter(w => w.seen > 0).length;
  const mastered = Object.values(S.words).filter(w => w.mastered).length;
  if (seen >= 1) earnBadge('first');
  if (S.streak >= 3) earnBadge('streak3');
  if (S.streak >= 7) earnBadge('streak7');
  if (S.streak >= 30) earnBadge('streak30');
  if (seen >= 100) earnBadge('learn100');
  if (seen >= 500) earnBadge('learn500');
  if (seen >= 1000) earnBadge('learn1000');
  if (seen >= 1900) earnBadge('learn1900');
  if (mastered >= 100) earnBadge('master100');
  if (mastered >= 500) earnBadge('master500');
  if (S.quizTotal >= 1000) earnBadge('quiz1000');
  const h = new Date().getHours();
  if (h >= 0 && h < 4) earnBadge('night');
  if (h >= 4 && h < 6) earnBadge('early');
  // セクション制覇
  for (let s = 0; s < Math.ceil(WORDS.length / SEC_SIZE); s++) {
    const from = s * SEC_SIZE + 1, to = Math.min((s + 1) * SEC_SIZE, WORDS.length);
    let all = true;
    for (let n = from; n <= to; n++) {
      if (!S.words[n] || !S.words[n].mastered) { all = false; break; }
    }
    if (all && to > from) { earnBadge('sec1'); break; }
  }
}

// ---------- SRS ----------
function gradeWord(n, grade) { // 0=もう一度 1=難しい 2=OK 3=余裕
  const w = wordRec(n);
  w.seen++;
  if (grade === 0) { w.box = 0; w.ng++; }
  else if (grade === 1) { w.box = Math.max(0, w.box - 1); w.ng++; }
  else { w.box = Math.min(SRS_INTERVALS.length - 1, w.box + (grade === 3 ? 2 : 1)); w.ok++; }
  w.due = dateAdd(todayStr(), SRS_INTERVALS[w.box]);
  w.mastered = w.box >= 5;
  save();
}
function quizResult(n, correct) {
  const w = wordRec(n);
  w.seen++;
  if (correct) { w.ok++; w.box = Math.min(SRS_INTERVALS.length - 1, w.box + 1); }
  else { w.ng++; w.box = Math.max(0, w.box - 2); }
  w.due = dateAdd(todayStr(), SRS_INTERVALS[w.box]);
  w.mastered = w.box >= 5;
  save();
}
const dueWords = () => WORDS.filter(w => {
  const r = S.words[w.n];
  return r && r.seen > 0 && r.due <= todayStr() && !r.mastered;
});
const weakWords = () => WORDS.filter(w => {
  const r = S.words[w.n];
  return r && r.ng >= 2 && r.ng > r.ok;
});

// ---------- ビュー管理（画面スタック + ブラウザ戻る対応） ----------
const $main = () => document.getElementById('main');
const ROOT_VIEWS = {
  home: viewHome, learn: viewLearnMenu, quiz: viewQuizMenu,
  review: viewReview, stats: viewStats,
};
let screenStack = [];       // [{key, tab, render}]

const currentScreen = () => screenStack[screenStack.length - 1];
const currentKey = () => (currentScreen() ? currentScreen().key : '');

function renderScreen() {
  const scr = currentScreen();
  if (!scr) return;
  document.querySelectorAll('.nav-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.view === scr.tab));
  const back = document.getElementById('back-btn');
  if (back) back.hidden = screenStack.length <= 1;
  window.scrollTo(0, 0);
  scr.render();
}

/** ルート（タブ）へ移動。スタックをリセットする */
function nav(view) {
  const render = ROOT_VIEWS[view] || viewHome;
  screenStack = [{ key: view, tab: view, render }];
  history.replaceState({ depth: 1 }, '');
  renderScreen();
}

/** 下位画面へ進む（戻るボタン・ブラウザ戻るで1つ前に戻れる） */
function pushScreen(key, render) {
  const tab = currentScreen() ? currentScreen().tab : 'home';
  screenStack.push({ key, tab, render });
  history.pushState({ depth: screenStack.length }, '');
  renderScreen();
}

/** 同じ階層で画面を差し替える（カード送り・結果画面など） */
function replaceScreen(key, render) {
  const tab = currentScreen() ? currentScreen().tab : 'home';
  screenStack[Math.max(0, screenStack.length - 1)] = { key, tab, render };
  renderScreen();
}

function goBack() {
  if (screenStack.length > 1) history.back();
  else nav('home');
}

window.addEventListener('popstate', () => {
  if (screenStack.length > 1) screenStack.pop();
  renderScreen();
});

function renderHeader() {
  document.getElementById('streak-num').textContent = S.streak;
  document.getElementById('level-num').textContent = S.level;
  const need = XP_PER_LEVEL(S.level);
  document.getElementById('xp-fill').style.width = Math.min(100, S.xp / need * 100) + '%';
  document.getElementById('xp-text').textContent = `${S.xp} / ${need} XP`;
}

// ---------- ホーム ----------
function viewHome() {
  const t = todayStr();
  const d = S.days[t] || { learned: 0, quizzed: 0, correct: 0 };
  const done = d.learned + d.quizzed;
  const goal = S.dailyGoal;
  const pct = Math.min(1, done / goal);
  const due = dueWords().length;
  const weak = weakWords().length;
  const seen = Object.values(S.words).filter(w => w.seen > 0).length;
  const mastered = Object.values(S.words).filter(w => w.mastered).length;

  // 直近7日
  const days7 = [];
  for (let i = 6; i >= 0; i--) {
    const ds = dateAdd(t, -i);
    const rec = S.days[ds];
    days7.push({ ds, active: rec && (rec.learned + rec.quizzed) > 0, label: ['日','月','火','水','木','金','土'][new Date(ds + 'T00:00:00').getDay()], isToday: ds === t });
  }

  const R = 40, C = 2 * Math.PI * R;
  $main().innerHTML = `
    <div class="big-actions">
      <button class="big-btn bb-learn" id="go-learn"><span class="emoji">📖</span>新しい単語を学ぶ<small>セクション ${S.lastSection} から続ける</small></button>
      <button class="big-btn bb-quiz" id="go-quiz"><span class="emoji">⚔️</span>クイズに挑戦<small>4択・タイピング・例文</small></button>
      <button class="big-btn bb-review" id="go-review">${due ? `<span class="badge-pill">${due}</span>` : ''}<span class="emoji">🔁</span>今日の復習<small>${due ? `${due} 語が復習どき！` : '復習はありません 🎉'}</small></button>
      <button class="big-btn bb-weak" id="go-weak">${weak ? `<span class="badge-pill">${weak}</span>` : ''}<span class="emoji">💪</span>弱点をつぶす<small>${weak ? `苦手 ${weak} 語に再挑戦` : '苦手な単語はなし！'}</small></button>
    </div>

    <div class="hero-row">
      <div class="card">
        <h2>🎯 今日の目標</h2>
        <div class="goal-ring-wrap">
          <div class="ring">
            <svg width="92" height="92" viewBox="0 0 92 92">
              <circle class="ring-bg" cx="46" cy="46" r="${R}"></circle>
              <circle class="ring-fg" cx="46" cy="46" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}"></circle>
            </svg>
            <div class="ring-center"><b>${done}</b><span>/ ${goal} 語</span></div>
          </div>
          <div>
            <div style="font-weight:800; font-size:1.05rem;">${pct >= 1 ? '目標達成！🎉' : `あと ${goal - done} 語！`}</div>
            <div class="muted" style="margin-top:4px;">学習 ${d.learned} ・ クイズ ${d.quizzed} 問</div>
          </div>
        </div>
        <div class="streak-cal">
          ${days7.map(x => `<div class="streak-day"><div class="streak-dot ${x.active ? 'done' : ''} ${x.isToday && !x.active ? 'today-pending' : ''}">${x.active ? '🔥' : ''}</div>${x.label}</div>`).join('')}
        </div>
      </div>
      <div class="card">
        <h2>📈 全体の進捗</h2>
        <div style="display:flex; gap:18px; margin-bottom:10px;">
          <div><div style="font-size:1.6rem;font-weight:900;color:var(--blue)">${seen}</div><div class="muted">出会った単語</div></div>
          <div><div style="font-size:1.6rem;font-weight:900;color:var(--green)">${mastered}</div><div class="muted">マスター済み</div></div>
        </div>
        <div class="thin-bar" style="margin:0 0 6px;"><i style="width:${(mastered / (WORDS.length || 1900) * 100).toFixed(1)}%"></i></div>
        <div class="muted">全${WORDS.length || 1900}語中 ${(mastered / (WORDS.length || 1900) * 100).toFixed(1)}% マスター</div>
      </div>
    </div>

    <div class="card">
      <h2>🗺️ セクションマップ <span class="muted" style="font-weight:500">(タップで学習)</span></h2>
      <div id="section-map"></div>
    </div>
  `;
  document.getElementById('go-learn').onclick = () => startLearn(sectionWords(S.lastSection).filter(w => !wordRec2(w.n) || true), `Section ${S.lastSection}`);
  document.getElementById('go-quiz').onclick = () => nav('quiz');
  document.getElementById('go-review').onclick = () => due ? startLearn(shuffle(dueWords()).slice(0, 50), '今日の復習') : toast('復習する単語はありません 🎉');
  document.getElementById('go-weak').onclick = () => weak ? startQuiz('en2ja', shuffle(weakWords()).slice(0, 10), true) : toast('苦手な単語はありません 💪');
  renderSectionMap();
}
const wordRec2 = n => S.words[n];

function sectionWords(sec) {
  const from = (sec - 1) * SEC_SIZE + 1, to = sec * SEC_SIZE;
  return WORDS.filter(w => w.n >= from && w.n <= to);
}

function renderSectionMap() {
  const el = document.getElementById('section-map');
  if (!el) return;
  let html = '';
  PARTS.forEach(p => {
    const secFrom = Math.floor((p.from - 1) / SEC_SIZE) + 1;
    const secTo = Math.ceil(Math.min(p.to, WORDS.length) / SEC_SIZE);
    if (secTo < secFrom) return;
    html += `<div class="part-label">${p.name}（${p.from}〜${p.to}）</div><div class="sec-grid">`;
    for (let s = secFrom; s <= secTo; s++) {
      const ws = sectionWords(s);
      if (!ws.length) continue;
      const mastered = ws.filter(w => S.words[w.n] && S.words[w.n].mastered).length;
      const seen = ws.filter(w => S.words[w.n] && S.words[w.n].seen > 0).length;
      const pct = Math.round(mastered / ws.length * 100);
      html += `
        <div class="sec-tile" data-sec="${s}">
          ${pct >= 100 ? '<span class="sec-crown">👑</span>' : ''}
          <div class="sec-name">Sec ${s}</div>
          <div class="sec-range">${ws[0].n}〜${ws[ws.length - 1].n}</div>
          <div class="sec-prog"><i style="width:${pct}%"></i></div>
          <span class="sec-pct">${pct}%${seen > mastered ? ` <span class="muted">(${seen}語 学習中)</span>` : ''}</span>
        </div>`;
    }
    html += '</div>';
  });
  el.innerHTML = html;
  el.querySelectorAll('.sec-tile').forEach(t => t.onclick = () => {
    const s = +t.dataset.sec;
    S.lastSection = s; save();
    startLearn(sectionWords(s), `Section ${s}`);
  });
}

// ---------- 学習（フラッシュカード） ----------
let learnQueue = [], learnIdx = 0, learnTitle = '';
let learnGraded = new Set();   // 評価済みカードの位置（戻って再評価してもXP二重取得しない）

function viewLearnMenu() {
  const secs = Math.ceil(WORDS.length / SEC_SIZE);
  $main().innerHTML = `
    <div class="card">
      <h2>📖 フラッシュカード学習</h2>
      <p class="muted" style="margin-bottom:12px;">カードをタップして意味を確認 → 自己評価すると、忘却曲線に沿って復習日が自動で決まります。</p>
      <div class="setrow"><span>セクションを選ぶ</span>
        <select id="learn-sec">${Array.from({ length: secs }, (_, i) => `<option value="${i + 1}" ${i + 1 === S.lastSection ? 'selected' : ''}>Section ${i + 1}（${i * SEC_SIZE + 1}〜${Math.min((i + 1) * SEC_SIZE, WORDS.length)}）</option>`).join('')}</select>
      </div>
      <div class="setrow"><span>まだ覚えていない単語だけ</span><input type="checkbox" id="learn-unmastered" checked></div>
      <button class="primary-btn" id="learn-start">学習スタート</button>
    </div>
    <div class="card">
      <h2>🔁 復習キュー</h2>
      <div class="due-banner"><span class="n">${dueWords().length}</span><span class="muted">語が復習どき（忘れる前に見直そう！）</span></div>
      <button class="primary-btn" id="review-start" ${dueWords().length ? '' : 'disabled style="opacity:.5"'}>復習スタート</button>
    </div>`;
  document.getElementById('learn-start').onclick = () => {
    const sec = +document.getElementById('learn-sec').value;
    S.lastSection = sec; save();
    let ws = sectionWords(sec);
    if (document.getElementById('learn-unmastered').checked)
      ws = ws.filter(w => !(S.words[w.n] && S.words[w.n].mastered));
    if (!ws.length) return toast('このセクションは全部マスター済み！👑');
    startLearn(ws, `Section ${sec}`);
  };
  document.getElementById('review-start').onclick = () => startLearn(shuffle(dueWords()).slice(0, 50), '今日の復習');
}

function startLearn(words, title) {
  if (!words.length) return toast('対象の単語がありません');
  learnQueue = words.slice();
  learnIdx = 0;
  learnTitle = title;
  learnGraded = new Set();
  pushScreen('learn-session', renderLearnCard);
}

function flipCard() {
  const fc = document.getElementById('fc');
  if (!fc || fc.classList.contains('flipped')) return;
  fc.classList.add('flipped');
  const w = learnQueue[learnIdx];
  document.getElementById('grade-area').innerHTML = `
    <div class="grade-row">
      <button class="grade-btn g-again" data-g="0"><span class="kbd-num">1</span>もう一度<small>すぐ再挑戦</small></button>
      <button class="grade-btn g-hard" data-g="1"><span class="kbd-num">2</span>むずかしい<small>明日また</small></button>
      <button class="grade-btn g-good" data-g="2"><span class="kbd-num">3</span>OK<small>数日後</small></button>
      <button class="grade-btn g-easy" data-g="3"><span class="kbd-num">4</span>余裕<small>ずっと先</small></button>
    </div>`;
  document.querySelectorAll('.grade-btn').forEach(b => b.onclick = e => {
    e.stopPropagation();
    gradeCurrent(+b.dataset.g);
  });
  const flipBtn = document.getElementById('flip-card');
  if (flipBtn) flipBtn.disabled = true;
  return w;
}

function gradeCurrent(g) {
  const w = learnQueue[learnIdx];
  if (!w) return;
  gradeWord(w.n, g);
  // 戻って再評価した場合はXP・学習数を二重加算しない
  if (!learnGraded.has(learnIdx)) {
    learnGraded.add(learnIdx);
    dayRec().learned++;
    touchStreak();
    addXP(g >= 2 ? 6 : 3);
    if (g === 0) learnQueue.push(w);   // もう一度: 後ろに回す
  }
  checkBadges();
  (g >= 2 ? sndOK : sndNG)();
  learnIdx++;
  renderLearnCard();
}

function moveCard(delta) {
  const next = learnIdx + delta;
  if (next < 0) return toast('最初のカードです');
  if (next > learnQueue.length) return;
  learnIdx = next;
  renderLearnCard();
}

function renderLearnCard() {
  if (learnIdx >= learnQueue.length) return replaceScreen('learn-done', renderLearnDone);
  const w = learnQueue[learnIdx];
  const done = learnGraded.size;
  window.scrollTo(0, 0);
  $main().innerHTML = `
    <div class="learn-top">
      <span class="prog-text">${esc(learnTitle)}</span>
      <div class="thin-bar"><i style="width:${(done / learnQueue.length * 100)}%"></i></div>
      <span class="prog-text">${learnIdx + 1} / ${learnQueue.length}</span>
    </div>
    <div class="flashcard" id="fc">
      <div class="fc-inner">
        <div class="fc-face fc-front">
          <span class="fc-num">No.${w.n}${learnGraded.has(learnIdx) ? ' <span class="done-chip">評価済み</span>' : ''}</span>
          <button class="fc-audio" id="audio-f" title="発音を聞く">🔊</button>
          <div class="fc-word">${esc(w.w)}</div>
          <div class="fc-hint">タップして意味を表示</div>
        </div>
        <div class="fc-face fc-back">
          <span class="fc-num">No.${w.n}</span>
          <button class="fc-audio" id="audio-b" title="発音を聞く">🔊</button>
          <div class="fc-word">${esc(w.w)}</div>
          <div class="fc-meaning">${esc(w.m || '')}</div>
          ${w.d && w.d.length ? `<div class="fc-details">${w.d.map(esc).join('<br>')}</div>` : ''}
          ${w.ex ? `<div class="fc-example"><div class="en">${esc(w.ex)}</div><div class="jaa">${esc(w.tr || '')}</div></div>` : ''}
        </div>
      </div>
    </div>
    <div id="grade-area"><div class="tap-note">カードをタップ 👆</div></div>
    <div class="session-nav">
      <button class="nav-mini" id="prev-card" ${learnIdx === 0 ? 'disabled' : ''}>‹ 前の単語</button>
      <button class="nav-mini primary" id="flip-card">意味を見る</button>
      <button class="nav-mini" id="skip-card">スキップ ›</button>
    </div>
    <div class="kbd-hint">Space 意味を見る ・ 1〜4 評価 ・ ← → 移動 ・ Esc 学習をやめる</div>
  `;
  const fc = document.getElementById('fc');
  fc.onclick = () => flipCard();
  document.getElementById('flip-card').onclick = () => flipCard();
  document.getElementById('prev-card').onclick = () => moveCard(-1);
  document.getElementById('skip-card').onclick = () => moveCard(1);
  const au = e => { e.stopPropagation(); speak(w.w); };
  document.getElementById('audio-f').onclick = au;
  document.getElementById('audio-b').onclick = au;
  speak(w.w);
}

function renderLearnDone() {
  confetti(80);
  const d = dayRec();
  $main().innerHTML = `
    <div class="card result-hero">
      <div class="big-emoji">🎉</div>
      <h2>${learnTitle} 完了！</h2>
      <div class="result-sub">おつかれさま！継続は力なり 🔥</div>
      <div class="result-stats">
        <div class="rs-box"><b>${learnGraded.size}</b><span>学習カード</span></div>
        <div class="rs-box"><b>${d.learned + d.quizzed}</b><span>今日の学習量</span></div>
        <div class="rs-box"><b>🔥${S.streak}</b><span>連続日数</span></div>
      </div>
      <button class="primary-btn" id="done-quiz">この勢いでクイズに挑戦 ⚔️</button>
      <button class="ghost-btn" id="done-again">もう一度この範囲を復習 🔁</button>
      <button class="ghost-btn" id="done-home">ホームへ戻る</button>
    </div>`;
  document.getElementById('done-quiz').onclick = () => nav('quiz');
  document.getElementById('done-again').onclick = () => {
    learnIdx = 0; learnGraded = new Set();
    replaceScreen('learn-session', renderLearnCard);
  };
  document.getElementById('done-home').onclick = () => nav('home');
}

// ---------- クイズ ----------
let Q = null;             // {mode, words, idx, correct, combo, misses, answered}
let quizPick = null;      // 現在の設問の選択関数（キーボード操作用）
let quizNext = null;      // 不正解時の「次へ」（キーボード操作用）

function viewQuizMenu() {
  const secs = Math.ceil(WORDS.length / SEC_SIZE);
  const ranges = [
    { id: 'all', label: '全範囲' },
    { id: 'seen', label: '学習済みから' },
    { id: 'part1', label: 'Part 1' },
    { id: 'part2', label: 'Part 2' },
    { id: 'part3', label: 'Part 3' },
    { id: 'sec', label: `Section ${S.lastSection}` },
  ];
  $main().innerHTML = `
    <div class="card">
      <h2>⚔️ クイズモード</h2>
      <div class="pill-row">${ranges.map(r => `<button class="pill ${S.quizRange === r.id ? 'active' : ''}" data-r="${r.id}">${r.label}</button>`).join('')}</div>
      <div class="quiz-modes">
        <button class="qm-btn" data-mode="en2ja"><span class="emoji">🇯🇵</span><b>英語 → 意味</b><small>単語を見て正しい意味を選ぶ 4択</small></button>
        <button class="qm-btn" data-mode="ja2en"><span class="emoji">🔤</span><b>意味 → 英語</b><small>意味から正しい単語を選ぶ 4択</small></button>
        <button class="qm-btn" data-mode="cloze"><span class="emoji">✍️</span><b>例文穴埋め</b><small>例文の空所に入る単語を選ぶ</small></button>
        <button class="qm-btn" data-mode="type"><span class="emoji">⌨️</span><b>スペル入力</b><small>意味を見て単語をタイプ（上級）</small></button>
      </div>
    </div>`;
  document.querySelectorAll('.pill').forEach(p => p.onclick = () => {
    S.quizRange = p.dataset.r; save();
    document.querySelectorAll('.pill').forEach(x => x.classList.toggle('active', x === p));
  });
  document.querySelectorAll('.qm-btn').forEach(b => b.onclick = () => {
    const pool = quizPool();
    if (pool.length < 4) return toast('この範囲はまだ単語が足りません（先に学習しよう）');
    startQuiz(b.dataset.mode, shuffle(pool).slice(0, 10));
  });
}

function quizPool() {
  switch (S.quizRange) {
    case 'seen': return WORDS.filter(w => S.words[w.n] && S.words[w.n].seen > 0);
    case 'part1': return WORDS.filter(w => w.n <= 800);
    case 'part2': return WORDS.filter(w => w.n > 800 && w.n <= 1500);
    case 'part3': return WORDS.filter(w => w.n > 1500);
    case 'sec': return sectionWords(S.lastSection);
    default: return WORDS;
  }
}

function startQuiz(mode, words, isWeak = false) {
  if (mode === 'cloze') words = words.filter(w => w.ex && w.ex.toLowerCase().includes(w.w.slice(0, Math.max(3, w.w.length - 3)).toLowerCase()));
  if (words.length < 1) return toast('例文つきの単語が足りません');
  Q = { mode, words, idx: 0, correct: 0, combo: 0, misses: [], isWeak };
  if (currentKey() === 'quiz-session') replaceScreen('quiz-session', renderQuizQ);
  else pushScreen('quiz-session', renderQuizQ);
}

function choicesFor(w, mode) {
  // 意味またはスペルの4択選択肢
  const pool = WORDS.filter(x => x.n !== w.n && Math.abs(x.n - w.n) < 400);
  const wrong = shuffle(pool).slice(0, 3);
  const items = shuffle([w, ...wrong]);
  return items;
}

function shortMeaning(m) {
  if (!m) return '';
  let s = m.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '');
  s = s.split('；')[0].split(';')[0];
  return s.trim() || m;
}

const choiceHtml = (choices, render, mono) =>
  `<div class="choices">${choices.map((c, i) =>
    `<button class="choice-btn" data-i="${i}"${mono ? ' style="font-family:\'SF Mono\',Menlo,monospace"' : ''}><span class="kbd-num">${i + 1}</span>${esc(render(c))}</button>`
  ).join('')}</div>`;

function renderQuizQ() {
  if (!Q || Q.idx >= Q.words.length) return replaceScreen('quiz-done', renderQuizDone);
  const w = Q.words[Q.idx];
  const mode = Q.mode;
  let qHtml = '', choices = null;
  window.scrollTo(0, 0);

  if (mode === 'en2ja') {
    choices = choicesFor(w, mode);
    qHtml = `<div class="q-question"><div class="q-word">${esc(w.w)}</div><div class="muted">この単語の意味は？</div></div>
      ${choiceHtml(choices, c => shortMeaning(c.m), false)}`;
  } else if (mode === 'ja2en') {
    choices = choicesFor(w, mode);
    qHtml = `<div class="q-question"><div class="q-meaning-big">${esc(shortMeaning(w.m))}</div><div class="muted">この意味の単語は？</div></div>
      ${choiceHtml(choices, c => c.w, true)}`;
  } else if (mode === 'cloze') {
    choices = choicesFor(w, mode);
    const rx = new RegExp('\\b' + escapeRx(w.w.slice(0, Math.max(3, w.w.length - 3))) + '[a-z]*\\b', 'i');
    const sentence = w.ex.replace(rx, '<span class="blank">？？？</span>');
    qHtml = `<div class="q-sentence">${sentence}<div class="q-sentence-ja">${esc(w.tr || '')}</div></div>
      ${choiceHtml(choices, c => c.w, true)}`;
  } else { // type
    qHtml = `<div class="q-question"><div class="q-meaning-big">${esc(shortMeaning(w.m))}</div><div class="muted">スペルを入力（最初の文字: <b>${esc(w.w[0])}</b> / ${w.w.length}文字）</div></div>
      <input class="type-input" id="type-in" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ここに入力...">
      <div class="type-hintrow" id="type-hint">${'・'.repeat(w.w.length)}</div>
      <button class="q-next-btn" id="type-submit">答え合わせ</button>
      <button class="ghost-btn" id="type-giveup">わからない…</button>`;
  }

  $main().innerHTML = `
    <div class="quiz-head">
      <span class="prog-text">問題 ${Q.idx + 1} / ${Q.words.length}</span>
      ${Q.combo >= 2 ? `<span class="combo-tag">🔥 ${Q.combo} COMBO</span>` : ''}
      <span class="prog-text">✅ ${Q.correct}</span>
    </div>
    <div class="thin-bar" style="margin:0 0 12px;"><i style="width:${Q.idx / Q.words.length * 100}%"></i></div>
    <div class="card">${qHtml}<div class="q-feedback" id="q-fb"></div></div>
    <div class="session-nav">
      <button class="nav-mini" id="quiz-quit">‹ クイズをやめる</button>
    </div>
    <div class="kbd-hint">${choices ? '1〜4 で解答 ・ Enter 次へ ・ ' : 'Enter 答え合わせ ・ '}Esc やめる</div>`;
  document.getElementById('quiz-quit').onclick = () => goBack();

  if (choices) {
    quizPick = i => {
      const b = document.querySelector(`.choice-btn[data-i="${i}"]`);
      if (!b || b.disabled) return;
      const ok = choices[i].n === w.n;
      document.querySelectorAll('.choice-btn').forEach((x, j) => {
        x.disabled = true;
        if (choices[j].n === w.n) x.classList.add('correct');
        else if (x === b && !ok) x.classList.add('wrong');
      });
      afterAnswer(w, ok);
    };
    document.querySelectorAll('.choice-btn').forEach(b => b.onclick = () => quizPick(+b.dataset.i));
  } else {
    quizPick = null;
    const input = document.getElementById('type-in');
    input.focus();
    const submit = () => {
      const val = input.value.trim().toLowerCase();
      if (!val) return;
      const ok = val === w.w.toLowerCase();
      input.classList.add(ok ? 'correct' : 'wrong');
      input.disabled = true;
      document.getElementById('type-hint').textContent = w.w;
      document.getElementById('type-submit').style.display = 'none';
      document.getElementById('type-giveup').style.display = 'none';
      afterAnswer(w, ok);
    };
    input.onkeydown = e => { if (e.key === 'Enter') submit(); };
    document.getElementById('type-submit').onclick = submit;
    document.getElementById('type-giveup').onclick = () => {
      input.disabled = true;
      input.classList.add('wrong');
      document.getElementById('type-hint').textContent = w.w;
      afterAnswer(w, false);
    };
  }
}

function afterAnswer(w, ok) {
  Q.idx++;
  S.quizTotal++;
  const d = dayRec();
  d.quizzed++;
  if (ok) {
    d.correct++;
    Q.correct++;
    Q.combo++;
    S.bestCombo = Math.max(S.bestCombo, Q.combo);
    if (Q.combo >= 10) earnBadge('combo10');
    sndOK();
    const bonus = Math.min(10, Math.floor(Q.combo / 3) * 2);
    addXP(10 + bonus);
  } else {
    Q.combo = 0;
    Q.misses.push(w);
    sndNG();
    addXP(2);
  }
  quizResult(w.n, ok);
  touchStreak();
  checkBadges();

  quizPick = null;
  const fb = document.getElementById('q-fb');
  if (ok) {
    if (fb) {
      fb.className = 'q-feedback ok';
      fb.innerHTML = ['ナイス！ ✨', '正解！ 🎯', 'その調子！ 🔥', 'すばらしい！ 💮'][Math.floor(Math.random() * 4)];
    }
    speak(w.w);
    quizNext = renderQuizQ;          // Enterで即次へ
    setTimeout(() => { if (quizNext === renderQuizQ) { quizNext = null; renderQuizQ(); } }, 900);
    return;
  }
  // 不正解: 解説をゆっくり読めるように「次へ」ボタンで進む
  if (fb) {
    fb.className = 'q-feedback ng';
    fb.innerHTML = `残念… 正解は <b>${esc(w.w)}</b>`;
    const exp = document.createElement('div');
    exp.className = 'q-explain';
    exp.innerHTML = `
      <div class="qe-word">${esc(w.w)} <button class="fc-audio" id="qe-audio" title="発音を聞く" style="position:static;font-size:1.05rem;">🔊</button></div>
      <div class="qe-meaning">${esc(w.m || '')}</div>
      ${w.ex ? `<div class="qe-example"><div class="en">${esc(w.ex)}</div><div class="jaa">${esc(w.tr || '')}</div></div>` : ''}
      <button class="q-next-btn" id="q-next">次へ ▶ <small>(Enter)</small></button>`;
    fb.after(exp);
    const nextBtn = document.getElementById('q-next');
    nextBtn.focus();
    quizNext = () => { quizNext = null; renderQuizQ(); };
    nextBtn.onclick = () => quizNext && quizNext();
    document.getElementById('qe-audio').onclick = () => speak(w.w);
  } else {
    setTimeout(renderQuizQ, 2000);
  }
  speak(w.w);
}

function renderQuizDone() {
  const total = Q.words.length;
  const pct = Math.round(Q.correct / total * 100);
  if (Q.correct === total && total >= 10) earnBadge('perfect10');
  if (pct >= 80) confetti(100);
  const emoji = pct === 100 ? '🏆' : pct >= 80 ? '🎉' : pct >= 50 ? '💪' : '📚';
  const msg = pct === 100 ? 'パーフェクト！天才！' : pct >= 80 ? 'すごい！もう少しで満点！' : pct >= 50 ? 'いい調子！繰り返せば必ず覚える！' : '間違えた単語こそ伸びしろ！';
  $main().innerHTML = `
    <div class="card result-hero">
      <div class="big-emoji">${emoji}</div>
      <h2>クイズ終了！</h2>
      <div class="result-score">${Q.correct} / ${total}</div>
      <div class="result-sub">${msg}</div>
      <div class="result-stats">
        <div class="rs-box"><b>${pct}%</b><span>正答率</span></div>
        <div class="rs-box"><b>🔥${S.bestCombo}</b><span>自己ベストコンボ</span></div>
        <div class="rs-box"><b>${S.quizTotal}</b><span>累計回答数</span></div>
      </div>
      ${Q.misses.length ? `<div class="card miss-list" style="box-shadow:none"><h2>😢 間違えた単語</h2>${Q.misses.map(w => `<div class="miss-item"><b>${esc(w.w)}</b><span>${esc(shortMeaning(w.m))}</span></div>`).join('')}</div>` : ''}
      ${Q.misses.length ? `<button class="primary-btn" id="retry-miss">間違えた単語だけ再挑戦 🔁</button>` : ''}
      <button class="${Q.misses.length ? 'ghost-btn' : 'primary-btn'}" id="quiz-again">もう一度クイズ</button>
      <button class="ghost-btn" id="quiz-home">ホームへ戻る</button>
    </div>`;
  const misses = Q.misses.slice(), mode = Q.mode;
  if (Q.misses.length) document.getElementById('retry-miss').onclick = () => startQuiz(mode === 'cloze' ? 'en2ja' : mode, shuffle(misses));
  document.getElementById('quiz-again').onclick = () => nav('quiz');
  document.getElementById('quiz-home').onclick = () => nav('home');
}

// ---------- 復習ビュー ----------
function viewReview() {
  const due = dueWords();
  const weak = weakWords();
  $main().innerHTML = `
    <div class="card">
      <h2>🔁 今日の復習</h2>
      <div class="due-banner"><span class="n">${due.length}</span><span class="muted">語が復習どき。忘却曲線に基づき出題されます。</span></div>
      <button class="primary-btn" id="rv-start" ${due.length ? '' : 'disabled style="opacity:.5"'}>フラッシュカードで復習</button>
      <button class="ghost-btn" id="rv-quiz" ${due.length >= 4 ? '' : 'disabled style="opacity:.5"'}>クイズ形式で復習</button>
    </div>
    <div class="card">
      <h2>💪 弱点単語（間違いが多い）</h2>
      ${weak.length ? `<div class="miss-list">${weak.slice(0, 15).map(w => `<div class="miss-item"><b>${esc(w.w)}</b><span>${esc(shortMeaning(w.m))} <span style="color:var(--red)">✗${S.words[w.n].ng}</span></span></div>`).join('')}</div>
      <button class="primary-btn" id="weak-quiz" style="margin-top:12px;">弱点クイズに挑戦</button>` : '<p class="muted">苦手な単語はまだありません。クイズで見つけよう！</p>'}
    </div>`;
  if (due.length) document.getElementById('rv-start').onclick = () => startLearn(shuffle(due).slice(0, 50), '今日の復習');
  if (due.length >= 4) document.getElementById('rv-quiz').onclick = () => startQuiz('en2ja', shuffle(due).slice(0, 10));
  if (weak.length) document.getElementById('weak-quiz').onclick = () => startQuiz('en2ja', shuffle(weak).slice(0, 10), true);
}

// ---------- 記録 ----------
function viewStats() {
  const t = todayStr();
  const seen = Object.values(S.words).filter(w => w.seen > 0).length;
  const mastered = Object.values(S.words).filter(w => w.mastered).length;
  const totalDays = Object.keys(S.days).filter(k => (S.days[k].learned + S.days[k].quizzed) > 0).length;
  const totalQ = S.quizTotal;
  const totalC = Object.values(S.days).reduce((a, d) => a + d.correct, 0);

  const days7 = [];
  let max7 = 1;
  for (let i = 6; i >= 0; i--) {
    const ds = dateAdd(t, -i);
    const rec = S.days[ds] || { learned: 0, quizzed: 0 };
    const v = rec.learned + rec.quizzed;
    max7 = Math.max(max7, v);
    days7.push({ v, label: ['日','月','火','水','木','金','土'][new Date(ds + 'T00:00:00').getDay()] });
  }

  $main().innerHTML = `
    <div class="stat-grid">
      <div class="stat-box"><div class="v">🔥 ${S.streak}</div><div class="l">連続学習日数</div></div>
      <div class="stat-box"><div class="v">⭐ Lv.${S.level}</div><div class="l">現在のレベル</div></div>
      <div class="stat-box"><div class="v">${seen}</div><div class="l">出会った単語</div></div>
      <div class="stat-box"><div class="v">${mastered}</div><div class="l">マスター済み</div></div>
      <div class="stat-box"><div class="v">${totalQ}</div><div class="l">クイズ回答数</div></div>
      <div class="stat-box"><div class="v">${totalQ ? Math.round(totalC / totalQ * 100) : 0}%</div><div class="l">累計正答率</div></div>
    </div>

    <div class="card" style="margin-top:14px;">
      <h2>📅 直近7日の学習量</h2>
      <div class="weekly-chart">
        ${days7.map(x => `<div class="wc-col"><span class="wc-val">${x.v || ''}</span><div class="wc-bar" style="height:${Math.max(3, x.v / max7 * 80)}px"></div><span class="wc-lbl">${x.label}</span></div>`).join('')}
      </div>
      <p class="muted" style="margin-top:8px;">学習日数 合計 ${totalDays} 日</p>
    </div>

    <div class="card">
      <h2>🏅 バッジコレクション（${S.badges.length} / ${BADGES.length}）</h2>
      <div class="badges-grid">
        ${BADGES.map(b => `<div class="badge-tile ${S.badges.includes(b.id) ? 'earned' : ''}"><div class="b-emoji">${b.emoji}</div><div class="b-name">${b.name}</div><div class="b-desc">${b.desc}</div></div>`).join('')}
      </div>
    </div>

    <div class="card">
      <h2>⚙️ 設定</h2>
      <div class="setrow"><span>1日の目標（学習+クイズ）</span>
        <select id="set-goal">${[10, 20, 30, 50, 100].map(g => `<option value="${g}" ${S.dailyGoal === g ? 'selected' : ''}>${g} 語</option>`).join('')}</select>
      </div>
      <div class="setrow"><span>読み上げの声</span>
        <span style="display:flex; gap:8px; align-items:center;">
          <select id="set-voice">${goodVoices().map(v => `<option value="${esc(v.name)}" ${(S.voiceName || (pickVoice() && pickVoice().name)) === v.name ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>
          <button class="pill" id="voice-test">🔊 試聴</button>
        </span>
      </div>
      <div class="setrow"><span>読み上げをオフにする</span><input type="checkbox" id="set-mute" ${S.muteVoice ? 'checked' : ''}></div>
      <div class="setrow"><span>使い方をもう一度見る</span><button class="pill" id="tour-btn">📖 チュートリアル</button></div>
      <div class="setrow"><span>学習データをリセット</span><button class="pill" id="reset-btn" style="color:var(--red); border-color:var(--red)">リセット</button></div>
    </div>`;
  document.getElementById('set-goal').onchange = e => { S.dailyGoal = +e.target.value; save(); toast('目標を更新しました 🎯'); };
  document.getElementById('set-voice').onchange = e => { S.voiceName = e.target.value; save(); speak('improve'); };
  document.getElementById('voice-test').onclick = () => speak('This is the voice for your study.');
  document.getElementById('set-mute').onchange = e => { S.muteVoice = e.target.checked; save(); toast(S.muteVoice ? '読み上げをオフにしました 🔇' : '読み上げをオンにしました 🔊'); };
  document.getElementById('tour-btn').onclick = () => showTour();
  document.getElementById('reset-btn').onclick = () => {
    if (confirm('本当に学習データをすべてリセットしますか？（元に戻せません）')) {
      localStorage.removeItem(LS_KEY);
      location.reload();
    }
  };
}

// ---------- 使い方ツアー（初回のみ自動表示） ----------
const TOUR = [
  {
    emoji: '👋', title: 'ようこそ！',
    body: '『英単語ターゲット1900』の <b>1893語</b> を、忘れにくい形で覚えるアプリです。<br>1日20語ずつでも、続ければ必ず身につきます。',
    tips: ['所要時間の目安：1日10〜15分', '進捗はこの端末に自動保存されます'],
  },
  {
    emoji: '📖', title: 'まずは「学習」',
    body: 'カードをタップすると意味・例文が出ます。確認したら、<b>どのくらい覚えていたか</b>を4段階で選びましょう。',
    tips: ['「もう一度」→ すぐまた出題', '「OK」→ 数日後に再登場', '正直に選ぶほど、復習が最適になります'],
  },
  {
    emoji: '🔁', title: '復習はおまかせ',
    body: '選んだ手ごたえに応じて、<b>忘れかけた頃に自動で出題</b>されます（忘却曲線）。<br>ホームの「今日の復習」をこなすだけでOK。',
    tips: ['間違いが多い単語は「弱点」に自動で集まります'],
  },
  {
    emoji: '⚔️', title: 'クイズで力だめし',
    body: '4択（英→日／日→英）・例文穴埋め・スペル入力の4モード。<br>間違えた問題は<b>解説がじっくり読めます</b>（次へを押すまで消えません）。',
    tips: ['範囲は Part・Section・学習済みから選べます'],
  },
  {
    emoji: '🔥', title: '続ける仕掛け',
    body: '学習するとXPが貯まってレベルアップ。<br><b>連続日数（ストリーク）</b>やバッジ、セクション制覇の王冠を集めましょう。',
    tips: ['1日の目標は「記録」タブで変更できます'],
  },
  {
    emoji: '💡', title: '便利な操作',
    body: '左上の <b>‹戻る</b> でいつでも前の画面へ。パソコンならキーボードだけで進められます。',
    tips: ['Space：意味を見る', '1〜4：評価・クイズ解答', '← →：前の単語・スキップ', 'Esc：戻る'],
  },
];
let tourIdx = 0;

function renderTour() {
  const t = TOUR[tourIdx];
  const last = tourIdx === TOUR.length - 1;
  document.getElementById('onboard').innerHTML = `
    <div class="ob-box" role="dialog" aria-modal="true">
      <button class="ob-skip" id="ob-skip">スキップ</button>
      <div class="ob-emoji">${t.emoji}</div>
      <h2 class="ob-title">${t.title}</h2>
      <p class="ob-body">${t.body}</p>
      ${t.tips && t.tips.length ? `<ul class="ob-tips">${t.tips.map(x => `<li>${x}</li>`).join('')}</ul>` : ''}
      <div class="ob-dots">${TOUR.map((_, i) => `<span class="${i === tourIdx ? 'on' : ''}"></span>`).join('')}</div>
      <div class="ob-actions">
        <button class="nav-mini" id="ob-prev" ${tourIdx === 0 ? 'disabled' : ''}>‹ 戻る</button>
        <button class="nav-mini primary" id="ob-next">${last ? 'はじめる 🚀' : '次へ ›'}</button>
      </div>
    </div>`;
  document.getElementById('ob-skip').onclick = closeTour;
  document.getElementById('ob-prev').onclick = () => { if (tourIdx > 0) { tourIdx--; renderTour(); } };
  document.getElementById('ob-next').onclick = () => {
    if (last) { closeTour(); confetti(70); toast('さっそく始めましょう！ 🎯'); }
    else { tourIdx++; renderTour(); }
  };
}

function showTour() {
  tourIdx = 0;
  document.getElementById('onboard').hidden = false;
  document.body.style.overflow = 'hidden';
  renderTour();
}

function closeTour() {
  document.getElementById('onboard').hidden = true;
  document.body.style.overflow = '';
  if (!S.onboarded) { S.onboarded = true; save(); }
}

const tourOpen = () => !document.getElementById('onboard').hidden;

// ---------- キーボード操作 ----------
function onKey(e) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (tourOpen()) {   // ツアー表示中は矢印・Enter・Escのみ受け付ける
    if (e.key === 'Escape') { e.preventDefault(); closeTour(); }
    else if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); document.getElementById('ob-next').click(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); document.getElementById('ob-prev').click(); }
    return;
  }
  const t = e.target;
  const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
  if (typing) {
    if (e.key === 'Escape') t.blur();
    return;   // 入力欄では各自のハンドラに任せる
  }
  if (e.key === 'Escape') { e.preventDefault(); goBack(); return; }

  const key = currentKey();
  if (key === 'learn-session') {
    const flipped = document.getElementById('fc') && document.getElementById('fc').classList.contains('flipped');
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flipped ? gradeCurrent(2) : flipCard(); }
    else if (e.key >= '1' && e.key <= '4') { e.preventDefault(); if (flipped) gradeCurrent(+e.key - 1); else flipCard(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); moveCard(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); moveCard(1); }
  } else if (key === 'quiz-session') {
    if (e.key === 'Enter' && quizNext) { e.preventDefault(); quizNext(); }
    else if (e.key >= '1' && e.key <= '4' && quizPick) { e.preventDefault(); quizPick(+e.key - 1); }
  }
}

// ---------- util ----------
function shuffle(a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escapeRx(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// ---------- 起動 ----------
async function boot() {
  load();
  // ストリーク切れ判定（昨日学習していなければ0に）
  if (S.lastStudy && S.lastStudy < dateAdd(todayStr(), -1)) S.streak = 0;
  renderHeader();
  try {
    const res = await fetch('data/words.json');
    WORDS = await res.json();
    WORDS.sort((a, b) => a.n - b.n);
    byN = new Map(WORDS.map(w => [w.n, w]));
  } catch (e) {
    $main().innerHTML = `<div class="card"><h2>⚠️ データが読み込めません</h2><p class="muted">data/words.json が見つかりません。</p></div>`;
    return;
  }
  document.querySelectorAll('.nav-btn').forEach(b => b.onclick = () => nav(b.dataset.view));
  document.getElementById('nav-home-btn').onclick = () => nav('home');
  document.getElementById('back-btn').onclick = () => goBack();
  document.addEventListener('keydown', onKey);
  nav('home');
  if (!S.onboarded) showTour();   // 初回のみ使い方を案内
}
boot();
