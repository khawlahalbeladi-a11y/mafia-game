'use strict';
/* MAFIA – THE CITY HAS SECRETS : واجهة اللاعب
 * الواجهة لا تقرر أي شيء: كل المراحل والمؤقتات والنتائج تأتي من الخادم. */

const $ = (s, r = document) => r.querySelector(s);
const LOOKS = ['mafia', 'doctor', 'detective', 'citizen'];
const ROLE = {
  mafia: { m: 'المافيا', f: 'المافيا', icon: '🎩', desc: 'أنت ضمن فريق المافيا. تعاون مع زملائك للقضاء على المواطنين دون أن تُكشف هويتكم.' },
  doctor: { m: 'الدكتور', f: 'الدكتورة', icon: '➕', desc: 'تحمي لاعبًا واحدًا من الإقصاء كل ليلة. إن اختارته المافيا فسينجو.' },
  detective: { m: 'المحقق', f: 'المحقق', icon: '🔍', desc: 'تستكشف هوية لاعب واحد كل ليلة: هل هو من المافيا أم لا؟' },
  citizen: { m: 'المواطن', f: 'المواطنة', icon: '👥', desc: 'لا تمتلك أي قدرة خاصة، وهدفك كشف المافيا والتصويت عليهم.' },
};
const roleName = (r, g) => (ROLE[r] ? ROLE[r][g === 'f' ? 'f' : 'm'] : '');

/* ------------------------------ أدوات DOM ------------------------------ */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
}
const avatarSrc = (p) => `img/${p.gender}_${LOOKS[p.look] || 'citizen'}.png`;

/* ------------------------------ الصوت والاهتزاز ------------------------------ */
const Sound = (() => {
  let ctx = null;
  const st = (() => { try { return JSON.parse(localStorage.getItem('mafia.fx')) || {}; } catch (e) { return {}; } })();
  const cfg = { on: st.on !== false, vol: st.vol == null ? 50 : st.vol, vib: st.vib !== false };
  const save = () => { try { localStorage.setItem('mafia.fx', JSON.stringify(cfg)); } catch (e) {} };
  function ensure() {
    if (!ctx) { const C = window.AudioContext || window.webkitAudioContext; if (C) ctx = new C(); }
    if (ctx && ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  // notes: [freq, start, dur, type, gain]
  function play(notes) {
    if (!cfg.on || cfg.vol <= 0) return;
    const c = ensure();
    if (!c || c.state !== 'running') return;
    const master = (cfg.vol / 100) * 0.55;
    const t0 = c.currentTime + 0.01;
    for (const [f, s, d, type = 'sine', g = 0.5, f2] of notes) {
      const o = c.createOscillator(), a = c.createGain();
      o.type = type; o.frequency.setValueAtTime(f, t0 + s);
      if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + s + d);
      a.gain.setValueAtTime(0.0001, t0 + s);
      a.gain.exponentialRampToValueAtTime(Math.max(0.0002, g * master), t0 + s + 0.02);
      a.gain.exponentialRampToValueAtTime(0.0001, t0 + s + d);
      o.connect(a).connect(c.destination); o.start(t0 + s); o.stop(t0 + s + d + 0.05);
    }
  }
  const FX = {
    click: [[880, 0, 0.06, 'triangle', 0.4]],
    select: [[520, 0, 0.07, 'triangle', 0.5], [780, 0.06, 0.09, 'triangle', 0.5]],
    reveal: [[110, 0, 1.2, 'sine', 0.6], [330, 0.2, 0.5, 'triangle', 0.4], [440, 0.45, 0.5, 'triangle', 0.4], [660, 0.75, 0.9, 'sine', 0.45]],
    night: [[392, 0, 0.7, 'sine', 0.5], [311, 0.35, 0.7, 'sine', 0.5], [233, 0.7, 1.1, 'sine', 0.5], [65, 0, 1.8, 'sine', 0.5]],
    day: [[523, 0, 0.3, 'triangle', 0.5], [659, 0.18, 0.3, 'triangle', 0.5], [784, 0.36, 0.3, 'triangle', 0.5], [1046, 0.54, 0.7, 'sine', 0.4]],
    timeup: [[880, 0, 0.18, 'square', 0.3], [880, 0.25, 0.18, 'square', 0.3], [1175, 0.5, 0.4, 'square', 0.3]],
    warn: [[1000, 0, 0.12, 'square', 0.25], [1000, 0.2, 0.12, 'square', 0.25]],
    tick: [[700, 0, 0.05, 'square', 0.15]],
    out: [[330, 0, 0.9, 'sawtooth', 0.35, 90], [80, 0.1, 1.0, 'sine', 0.6]],
    saved: [[784, 0, 0.25, 'sine', 0.5], [988, 0.15, 0.25, 'sine', 0.5], [1175, 0.3, 0.25, 'sine', 0.5], [1568, 0.45, 0.8, 'sine', 0.4]],
    mafiaWin: [[220, 0, 1.4, 'sawtooth', 0.28], [262, 0, 1.4, 'sawtooth', 0.22], [311, 0, 1.4, 'sawtooth', 0.22], [55, 0, 2, 'sine', 0.6]],
    citizensWin: [[392, 0, 0.25, 'triangle', 0.5], [494, 0.2, 0.25, 'triangle', 0.5], [587, 0.4, 0.25, 'triangle', 0.5], [784, 0.6, 1.0, 'triangle', 0.55], [1047, 0.6, 1.0, 'sine', 0.3]],
    vote: [[600, 0, 0.1, 'triangle', 0.5], [900, 0.1, 0.18, 'triangle', 0.5]],
    msg: [[1200, 0, 0.05, 'sine', 0.2]],
  };
  const VIB = { click: 8, select: 12, out: 250, saved: [60, 40, 60], warn: [80, 60, 80], timeup: 200, vote: 30, mafiaWin: [100, 60, 100, 60, 200], citizensWin: [60, 40, 60, 40, 150], reveal: 80 };
  return {
    cfg, save, ensure,
    fx(name) {
      play(FX[name] || []);
      if (cfg.vib && VIB[name] && navigator.vibrate) { try { navigator.vibrate(VIB[name]); } catch (e) {} }
    },
  };
})();
// أول تفاعل يفتح الصوت (المتصفحات تمنعه قبل ذلك)
addEventListener('pointerdown', () => Sound.ensure(), { once: false, passive: true });
document.addEventListener('click', (e) => { if (e.target.closest('button') && !e.target.closest('[data-nosound]')) Sound.fx('click'); }, true);

/* ------------------------------ الحالة ------------------------------ */
const S = {
  session: null, profile: { name: '', gender: null, look: 0 }, view: null, es: null, offset: 0,
  playedSeq: -1, warned: {}, prevPlayers: null, intent: null,
  ui: { roleAck: null, endStage: 'victory', revealed: false },
};
try { S.session = JSON.parse(localStorage.getItem('mafia.session')); } catch (e) {}
try { Object.assign(S.profile, JSON.parse(localStorage.getItem('mafia.profile')) || {}); } catch (e) {}
const saveProfile = () => { try { localStorage.setItem('mafia.profile', JSON.stringify(S.profile)); } catch (e) {} };
const saveSession = () => { try { S.session ? localStorage.setItem('mafia.session', JSON.stringify(S.session)) : localStorage.removeItem('mafia.session'); } catch (e) {} };

function toast(msg, err) {
  const t = h('div', { class: 'toast' + (err ? ' err' : ''), text: msg });
  $('#toasts').append(t);
  setTimeout(() => t.remove(), 2800);
}

async function api(path, body) {
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'خطأ');
    return j;
  } catch (e) {
    toast(e.message === 'Failed to fetch' ? 'تعذّر الاتصال بالخادم' : e.message, true);
    return null;
  }
}
const act = (o) => api('/api/action', { code: S.session.code, token: S.session.token, ...o });

/* ------------------------------ الاتصال المباشر ------------------------------ */
let unloading = false;
addEventListener('pagehide', () => { unloading = true; });
addEventListener('pageshow', () => { unloading = false; });
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.session && (!S.es || S.es.readyState === 2)) connect(); });
function connect() {
  if (S.es) S.es.close();
  if (!S.session) return;
  const es = new EventSource(`/events?code=${encodeURIComponent(S.session.code)}&token=${encodeURIComponent(S.session.token)}`);
  S.es = es;
  es.onmessage = (e) => {
    $('#net').hidden = true;
    const v = JSON.parse(e.data);
    S.offset = v.serverNow - Date.now();
    onView(v);
  };
  es.onerror = async () => {
    if (unloading) return;
    $('#net').hidden = false;
    if (es.readyState === 2 && S.es === es) { // أغلق المتصفح الاتصال: نتأكد هل الجلسة ما زالت موجودة
      let gone = false;
      try {
        const r = await fetch(`/api/session?code=${encodeURIComponent(S.session.code)}&token=${encodeURIComponent(S.session.token)}`);
        gone = r.status === 404;
      } catch (e) {}
      if (gone) {
        S.session = null; saveSession(); S.view = null; S.es = null;
        $('#net').hidden = true;
        toast('انتهت الجلسة أو أُغلقت الغرفة', true);
        goHome();
      } else setTimeout(() => { if (S.session && S.es === es) connect(); }, 1500);
    }
  };
}

function leaveToHome() {
  if (S.es) S.es.close();
  S.es = null; S.session = null; S.view = null; saveSession();
  goHome();
}

/* ------------------------------ تتبع التغييرات والأصوات ------------------------------ */
function onView(v) {
  const prev = S.view;
  S.view = v;
  // إشعارات الدخول والخروج
  if (S.prevPlayers) {
    const old = new Map(S.prevPlayers.map((p) => [p.id, p]));
    for (const p of v.players) if (!old.has(p.id)) toast(`انضم ${p.name}`);
    for (const [id, p] of old) {
      const np = v.players.find((x) => x.id === id);
      if (!np && v.phase === 'lobby') toast(`غادر ${p.name}`);
      else if (np && np.left && !p.left) toast(`غادر ${p.name} اللعبة`);
    }
  }
  S.prevPlayers = v.players;
  // أصوات المراحل (مرة لكل مرحلة)
  if (S.playedSeq !== v.phaseSeq) {
    S.playedSeq = v.phaseSeq;
    S.warned = {};
    if (!prev || prev.phaseSeq !== v.phaseSeq) {
      if (prev || v.phase !== 'lobby') phaseSound(v, prev);
    }
    if (v.phase === 'roles') S.ui.roleAck = null;
    if (v.phase === 'lobby') { S.ui.endStage = 'victory'; S.ui.revealed = false; }
  }
  document.body.classList.toggle('night', v.phase === 'night' || v.phase === 'roles');
  render();
}

function phaseSound(v, prev) {
  switch (v.phase) {
    case 'roles': Sound.fx('reveal'); break;
    case 'night': Sound.fx('night'); break;
    case 'nightResult': {
      const r = v.lastResult;
      Sound.fx(r && r.outcome === 'killed' ? 'out' : r && r.outcome === 'saved' ? 'saved' : 'click');
      break;
    }
    case 'discussion': Sound.fx('day'); break;
    case 'voteResult': if (v.lastResult && v.lastResult.outcome === 'eliminated') Sound.fx('out'); break;
    case 'ended': Sound.fx(v.winner === 'mafia' ? 'mafiaWin' : 'citizensWin'); break;
  }
}

/* ------------------------------ المؤقت (يعتمد توقيت الخادم) ------------------------------ */
const remainingMs = () => (S.view && S.view.phaseEndsAt ? S.view.phaseEndsAt - (Date.now() + S.offset) : 0);
function tickTimers() {
  const v = S.view;
  if (!v || !v.phaseEndsAt) return;
  const ms = Math.max(0, remainingMs());
  const s = Math.ceil(ms / 1000);
  const danger = v.phaseDuration >= 20000 ? s <= 10 : s <= 5;
  document.querySelectorAll('.timer').forEach((el) => {
    el.textContent = '⏳ ' + s;
    el.classList.toggle('danger', danger && s > 0);
  });
  const key = v.phaseSeq;
  if (['night', 'discussion', 'voting'].includes(v.phase)) {
    if (s <= 10 && s > 0 && S.warned[key + 'w'] == null) { S.warned[key + 'w'] = 1; Sound.fx('warn'); }
    if (s <= 5 && s > 0 && S.warned[key + 't' + s] == null) { S.warned[key + 't' + s] = 1; Sound.fx('tick'); }
    if (s === 0 && S.warned[key + 'e'] == null) { S.warned[key + 'e'] = 1; Sound.fx('timeup'); }
  }
}
setInterval(tickTimers, 250);
const timerEl = () => h('div', { class: 'timer', text: '⏳ --' });

/* ------------------------------ عارض الشاشات ------------------------------ */
let cur = { key: null, api: null };
function show(key, build) {
  const stage = $('#stage');
  if (cur.key !== key) {
    stage.replaceChildren();
    const api = build();
    stage.append(api.el);
    cur = { key, api };
    window.scrollTo(0, 0);
  }
  if (cur.api.update) cur.api.update(S.view);
}
function panel(title, ...kids) {
  return h('section', { class: 'panel' }, h('div', { class: 'ribbon', text: title }), ...kids);
}

function render() {
  const v = S.view;
  $('#btn-exit').hidden = !v;
  if (!v) return;
  const me = v.me;
  switch (v.phase) {
    case 'lobby': return show('lobby', buildLobby);
    case 'roles': return show('roles', buildRoles);
    case 'night': return show(`night:${v.round}:${me.role}:${me.alive}`, buildNight);
    case 'nightResult': return show(`nr:${v.round}`, buildNightResult);
    case 'discussion': return show(`disc:${v.round}`, buildDiscussion);
    case 'voting': return show(`vote:${v.round}:${me.alive}`, buildVoting);
    case 'voteResult': return show(`vr:${v.round}`, buildVoteResult);
    case 'ended': return show(`end:${S.ui.endStage}`, S.ui.endStage === 'victory' ? buildVictory : S.ui.endStage === 'summary' ? buildSummary : buildReveal);
  }
}

/* ------------------------------ الصفحة الرئيسية ------------------------------ */
function goHome() {
  cur = { key: null, api: null };
  document.body.classList.remove('night');
  $('#btn-exit').hidden = true;
  const params = new URLSearchParams(location.search);
  const prefill = (params.get('room') || '').toUpperCase().slice(0, 4);
  show('home', () => {
    let gender = S.profile.gender;
    const cards = h('div', { class: 'cards' });
    const mk = (g, label, sym) => {
      const c = h('button', { class: 'pcard' + (gender === g ? ' sel' : ''), type: 'button', 'data-nosound': true, onclick: () => { gender = g; S.profile.gender = g; saveProfile(); Sound.fx('select'); cards.querySelectorAll('.pcard').forEach((x) => x.classList.toggle('sel', x === c)); } },
        h('img', { src: `img/sel_${g}.png`, alt: label }), h('div', { class: 'lbl', text: `${label} ${sym}` }));
      return c;
    };
    cards.append(mk('m', 'ذكر', '♂'), mk('f', 'أنثى', '♀'));
    const name = h('input', { class: 'input', placeholder: 'اكتب اسمك هنا...', maxlength: 14, value: S.profile.name || '', autocomplete: 'off' });
    const code = h('input', { class: 'input code', placeholder: 'A7X9', maxlength: 4, autocomplete: 'off', autocapitalize: 'characters', value: prefill });
    code.addEventListener('input', () => { code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
    const need = () => {
      const n = name.value.trim();
      if (!gender) { toast('اختر ذكر أو أنثى أولًا', true); return null; }
      if (n.length < 2) { toast('اكتب اسمًا من حرفين على الأقل', true); name.focus(); return null; }
      S.profile.name = n; S.profile.gender = gender; saveProfile();
      return true;
    };
    const el = h('div', { style: 'display:flex;flex-direction:column;flex:1' },
      h('div', { class: 'tagline', text: 'العب مع أصدقائك كل من جهازه في نفس اللحظة' }),
      panel('اختر نوع الشخصية', cards,
        h('div', { class: 'divider', text: 'اسمك في اللعبة' }), name,
        h('button', { class: 'btn primary', type: 'button', text: '✨ إنشاء غرفة جديدة', onclick: () => need() && goPick({ kind: 'create' }) }),
        h('div', { class: 'divider', text: 'أو انضم لغرفة موجودة' }),
        h('div', { class: 'field-label', text: 'رمز الغرفة (4) أحرف/أرقام' }),
        h('div', { class: 'row2' }, code, h('button', { class: 'btn gold shrink', type: 'button', text: 'دخول', onclick: () => {
          if (!need()) return;
          if (code.value.length !== 4) return toast('رمز الغرفة من 4 أحرف/أرقام', true);
          goPick({ kind: 'join', code: code.value });
        } })),
        h('button', { class: 'btn plum', type: 'button', text: '📜 قوانين اللعبة والأدوار', onclick: showRules })));
    return { el };
  });
}

function goPick(intent) {
  S.intent = intent;
  let look = S.profile.look || 0;
  show('pick:' + Date.now(), () => {
    const g = S.profile.gender;
    const grid = h('div', { class: 'cards looks' });
    const sync = () => grid.querySelectorAll('.pcard').forEach((c, i) => c.classList.toggle('sel', i === look));
    LOOKS.forEach((l, i) => grid.append(h('button', { class: 'pcard', type: 'button', 'data-nosound': true, onclick: () => { look = i; Sound.fx('select'); sync(); } },
      h('img', { src: `img/${g}_${l}.png`, alt: '' }), h('div', { class: 'lbl', text: `شخصية ${i + 1}` }))));
    sync();
    const go = h('button', { class: 'btn primary', type: 'button', text: 'تأكيد ودخول الغرفة ✓' });
    go.addEventListener('click', async () => {
      go.disabled = true;
      S.profile.look = look; saveProfile();
      const body = { name: S.profile.name, gender: g, look };
      const r = intent.kind === 'create' ? await api('/api/create', body) : await api('/api/join', { ...body, code: intent.code });
      if (!r) { go.disabled = false; return; }
      S.session = { code: r.code, token: r.token, id: r.id }; saveSession();
      history.replaceState(null, '', location.pathname);
      S.prevPlayers = null;
      connect();
    });
    return { el: h('div', { style: 'display:flex;flex-direction:column;flex:1' },
      panel('اختر شخصيتك',
        h('div', { class: 'sub', text: S.profile.name + ' — ' + (g === 'f' ? 'أنثى ♀' : 'ذكر ♂') }),
        grid, go,
        h('button', { class: 'btn ghost', type: 'button', text: 'رجوع', onclick: goHome }))) };
  });
}

function showRules() {
  const m = $('#modal');
  const g = S.profile.gender || 'm';
  m.replaceChildren(h('div', { class: 'sheet' },
    h('h3', { text: '📜 قوانين اللعبة والأدوار' }),
    ...['mafia', 'doctor', 'detective', 'citizen'].map((r) => h('div', { class: 'rrole' },
      h('img', { src: `img/${g}_${r}.png`, alt: '' }),
      h('div', null, h('b', { text: ROLE[r].m }), h('p', { text: ROLE[r].desc })))),
    h('ul', null,
      h('li', { text: 'من 5 إلى 12 لاعبًا. كل لاعب يلعب من جهازه، والأدوار سرية.' }),
      h('li', { text: 'الليل (30 ثانية): المافيا تختار ضحية، الدكتور يحمي، المحقق يتحقق.' }),
      h('li', { text: 'إذا حمى الدكتور الضحية نفسها تنجو، وإلا تخرج من اللعبة.' }),
      h('li', { text: 'النهار: نقاش 60 ثانية ثم تصويت 30 ثانية. صاحب أعلى الأصوات يخرج، والتعادل لا يُخرج أحدًا.' }),
      h('li', { text: 'يفوز المواطنون بإخراج كل المافيا. وتفوز المافيا إذا تساوى عددها مع بقية الأحياء.' })),
    h('button', { class: 'btn primary', type: 'button', text: 'فهمت', onclick: () => (m.hidden = true) })));
  m.hidden = false;
  m.onclick = (e) => { if (e.target === m) m.hidden = true; };
}

/* ------------------------------ الانتظار ------------------------------ */
function buildLobby() {
  const list = h('div', { class: 'plist' });
  const count = h('div', { class: 'muted' });
  const startBtn = h('button', { class: 'btn primary', type: 'button', text: '▶ بدء اللعبة', onclick: async () => { await act({ type: 'start' }); } });
  const waiting = h('div', { class: 'note', text: 'بانتظار منشئ الغرفة لبدء اللعبة…' });
  const link = `${location.origin}/?room=`;
  const codeEl = h('div', { class: 'code' });
  const copy = h('button', { class: 'chip', type: 'button', text: '📋 نسخ الرابط', onclick: async () => {
    const url = link + S.view.code;
    try {
      if (navigator.share) await navigator.share({ title: 'MAFIA', text: `انضم لغرفتي في لعبة المافيا! الرمز: ${S.view.code}`, url });
      else { await navigator.clipboard.writeText(url); toast('تم نسخ رابط الغرفة'); }
    } catch (e) { try { await navigator.clipboard.writeText(url); toast('تم نسخ رابط الغرفة'); } catch (_) { toast('الرمز: ' + S.view.code); } }
  } });
  const changeLook = h('button', { class: 'btn ghost', type: 'button', text: '🎭 تغيير شخصيتي', onclick: () => {
    const m = $('#modal');
    const me = S.view.me;
    const grid = h('div', { class: 'cards looks' }, LOOKS.map((l, i) => h('button', { class: 'pcard' + (me.look === i ? ' sel' : ''), type: 'button', onclick: async () => {
      S.profile.look = i; saveProfile(); await act({ type: 'look', look: i, gender: me.gender }); m.hidden = true;
    } }, h('img', { src: `img/${me.gender}_${l}.png`, alt: '' }), h('div', { class: 'lbl', text: `شخصية ${i + 1}` }))));
    m.replaceChildren(h('div', { class: 'sheet' }, h('h3', { text: 'اختر شخصيتك' }), grid));
    m.hidden = false; m.onclick = (e) => { if (e.target === m) m.hidden = true; };
  } });
  const el = h('div', { style: 'display:flex;flex-direction:column;flex:1' },
    panel('غرفة الانتظار',
      h('div', { class: 'field-label', text: 'رمز الغرفة — شاركه مع أصدقائك' }),
      h('div', { class: 'codebox' }, codeEl, copy),
      count, list, changeLook, startBtn, waiting));
  return { el, update(v) {
    codeEl.textContent = v.code;
    count.textContent = `${v.players.length} / ${v.maxPlayers} لاعبين — الحد الأدنى للبدء ${v.minPlayers}`;
    list.replaceChildren(...v.players.map((p) => h('div', { class: 'prow' + (p.connected ? '' : ' off') },
      h('img', { src: avatarSrc(p), alt: '' }), h('div', { class: 'nm', text: p.name }),
      p.id === v.hostId ? h('span', { class: 'tag', text: '👑 المنشئ' }) : null,
      p.id === v.me.id ? h('span', { class: 'tag', text: 'أنت' }) : null,
      p.connected ? null : h('span', { class: 'tag', text: 'منقطع' }))));
    const isHost = v.hostId === v.me.id;
    startBtn.hidden = !isHost; waiting.hidden = isHost;
    startBtn.disabled = v.players.length < v.minPlayers;
    startBtn.textContent = v.players.length < v.minPlayers ? `نحتاج ${v.minPlayers - v.players.length} لاعبين إضافيين` : '▶ بدء اللعبة';
  } };
}

/* ------------------------------ توزيع الأدوار ------------------------------ */
function buildRoles() {
  const v0 = S.view;
  const body = h('div', { style: 'display:flex;flex-direction:column;gap:10px;flex:1' });
  const tm = timerEl();
  let stage = remainingMs() > 12500 ? 'deal' : 'card';
  setTimeout(() => { if (stage === 'deal' && cur.key === 'roles') { stage = 'card'; Sound.fx('reveal'); draw(S.view); } }, 2200);
  const draw = (v) => {
    const me = v.me;
    if (stage === 'deal') {
      body.replaceChildren(h('div', { class: 'envelope', text: '✉️' }), h('div', { class: 'big', text: 'جارٍ توزيع الأدوار...' }),
        h('div', { class: 'muted', text: 'سيتم إرسال دورك الآن بشكل سري إلى جهازك.' }), h('div', { class: 'spinner' }));
      return;
    }
    const mates = v.mafiaMates ? v.players.filter((p) => v.mafiaMates.includes(p.id)) : [];
    body.replaceChildren(
      h('div', { class: 'rolecard' }, h('img', { src: `img/${me.gender}_${me.role}.png`, alt: '' }), h('div', { class: 'rname', text: `${ROLE[me.role].icon} ${roleName(me.role, me.gender)}` })),
      h('div', { class: 'descbox' }, ROLE[me.role].desc,
        mates.length ? h('div', { class: 'mates' }, h('span', { class: 'muted', text: 'زملاؤك في المافيا:' }), ...mates.map((p) => h('span', { class: 'tag', text: '🎩 ' + p.name }))) : null),
      S.ui.roleAck === v.phaseSeq
        ? h('div', { class: 'note', text: 'تم ✓ بانتظار بدء الليل لدى الجميع…' })
        : h('button', { class: 'btn primary', type: 'button', text: 'فهمت ✓', onclick: () => { S.ui.roleAck = S.view.phaseSeq; draw(S.view); } }));
  };
  const el = h('div', { style: 'display:flex;flex-direction:column;flex:1' }, panel('🎭 دورك في اللعبة', tm, body));
  draw(v0);
  return { el, update() {} };
}

/* ------------------------------ الليل ------------------------------ */
function targetBtn(p, opts = {}) {
  return h('button', { class: 'tbtn' + (opts.sel ? ' sel' : ''), type: 'button', disabled: opts.disabled, onclick: opts.onclick, 'data-nosound': true },
    h('img', { src: avatarSrc(p), alt: '' }),
    h('div', { class: 'nm' }, p.name, opts.sub ? h('small', { text: opts.sub }) : null),
    h('span', { class: 'rad' }));
}

function chatBox({ channel, title, priv }) {
  const msgs = h('div', { class: 'msgs' });
  const input = h('input', { class: 'input', placeholder: 'اكتب رسالتك...', maxlength: 200, autocomplete: 'off' });
  const send = h('button', { type: 'submit', text: 'إرسال' });
  const form = h('form', null, input, send);
  let count = 0, locked = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = input.value.trim();
    if (!t || locked) return;
    input.value = '';
    await act({ type: 'chat', channel, text: t });
    input.focus();
  });
  const el = h('div', null, title ? h('div', { class: 'chat-title', text: title }) : null, h('div', { class: 'chat' + (priv ? ' private' : '') }, msgs, form));
  return { el, update(list, canSend, myId) {
    if (list.length !== count) {
      const nearBottom = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 60;
      const fresh = list.slice(count);
      for (const m of fresh) msgs.append(h('div', { class: 'msg' + (m.from === myId ? ' me' : '') }, h('b', { text: m.name }), document.createTextNode(m.text)));
      if (count && fresh.some((m) => m.from !== myId)) Sound.fx('msg');
      count = list.length;
      if (nearBottom || fresh.some((m) => m.from === myId)) msgs.scrollTop = msgs.scrollHeight;
    }
    locked = !canSend; input.disabled = !canSend; send.disabled = !canSend;
    input.placeholder = canSend ? 'اكتب رسالتك...' : 'المحادثة غير متاحة لك الآن';
  } };
}

function buildNight() {
  const v0 = S.view, me = v0.me, role = me.role;
  const tm = timerEl();
  const status = h('div', { class: 'status' });
  const info = h('div', { class: 'sub' });
  const list = h('div', { class: 'targets' });
  const extra = h('div');
  const body = h('div', { style: 'display:flex;flex-direction:column;gap:10px;flex:1' });
  let chat = null;
  const alive = me.alive;
  if (alive && role === 'mafia') chat = chatBox({ channel: 'mafia', title: '🔒 محادثة المافيا السرية', priv: true });
  if (alive && ['mafia', 'doctor', 'detective'].includes(role)) body.append(info, list, extra, chat ? chat.el : '');
  else body.append(h('div', { class: 'sleep', text: alive ? '🌙' : '👻' }), h('div', { class: 'big', text: alive ? 'المدينة نائمة…' : 'أنت خارج اللعبة' }),
    h('div', { class: 'muted', text: alive ? 'انتظر حتى ينتهي الليل. لا تملك مهمة هذه الليلة.' : 'يمكنك متابعة اللعبة كمشاهد حتى النهاية.' }));
  const el = h('div', { style: 'display:flex;flex-direction:column;flex:1' }, panel('🌙 مرحلة الليل', tm, status, body));
  const labels = { mafia: 'المافيا', doctor: 'الطبيب', detective: 'المحقق' };
  return { el, update(v) {
    const n = v.night;
    status.replaceChildren(...['mafia', 'doctor', 'detective'].map((r) => h('span', { class: 'st' + (n && n.done[r] ? ' done' : ''), text: `${n && n.done[r] ? '✓' : '…'} ${labels[r]} ${n && n.done[r] ? 'أكمل المهمة' : 'يعمل'}` })));
    if (!alive || !n || !['mafia', 'doctor', 'detective'].includes(role)) return;
    const aliveP = v.players.filter((p) => p.alive);
    let targets, text;
    if (role === 'mafia') { targets = aliveP.filter((p) => !(v.mafiaMates || []).includes(p.id) && p.id !== v.me.id); text = 'اختر الضحية — اتفقوا في المحادثة'; }
    else if (role === 'doctor') { targets = aliveP; text = 'اختر لاعبًا لحمايته الليلة'; }
    else { targets = aliveP.filter((p) => p.id !== v.me.id); text = 'اختر لاعبًا للتحقيق معه'; }
    info.textContent = text;
    const locked = role === 'detective' && !!n.myPick;
    list.replaceChildren(...targets.map((p) => {
      const mates = role === 'mafia' ? Object.entries(n.teamPicks || {}).filter(([k, t]) => k !== v.me.id && t === p.id).length : 0;
      return targetBtn(p, { sel: n.myPick === p.id, disabled: locked, sub: p.id === v.me.id ? 'أنت' : mates ? '🎯 اختيار زميلك' : '',
        onclick: async () => { Sound.fx('select'); await act({ type: 'nightPick', target: p.id }); } });
    }));
    const msgs = [];
    if (role === 'detective' && n.detectiveResult) {
      const t = v.players.find((p) => p.id === n.detectiveResult.id);
      const isM = n.detectiveResult.result === 'mafia';
      msgs.push(h('div', { class: 'note ' + (isM ? 'evil' : 'good'), text: isM ? `🎩 نتيجة التحقيق: ${t ? t.name : ''} من المافيا!` : `✅ نتيجة التحقيق: ${t ? t.name : ''} ليس من المافيا.` }));
    } else if (n.myPick) msgs.push(h('div', { class: 'note good', text: role === 'mafia' ? '✓ تم تسجيل اختيارك — يمكنك تغييره قبل انتهاء الوقت' : '✓ تم تسجيل اختيارك' }));
    extra.replaceChildren(...msgs);
    if (chat) chat.update(v.mafiaChat || [], true, v.me.id);
  } };
}

function buildNightResult() {
  const v = S.view;
  const r = v.lastResult || {};
  const victim = v.players.find((p) => p.id === r.id);
  const you = r.id === v.me.id;
  let head, sub;
  if (r.outcome === 'killed') { head = `خرج ${r.name} من اللعبة`; sub = you ? 'لقد خرجت من اللعبة، يمكنك المتابعة كمشاهد.' : 'استيقظت المدينة على خبر مؤلم…'; }
  else if (r.outcome === 'saved') { head = `🛡️ نجا ${r.name} من محاولة الاستبعاد!`; sub = 'تدخّل الطبيب في الوقت المناسب.'; }
  else { head = 'مرّت الليلة بهدوء'; sub = 'لم يُستبعد أحد هذه الليلة.'; }
  const el = h('div', { style: 'display:flex;flex-direction:column;flex:1' },
    panel('🌅 نتيجة الليل', timerEl(),
      victim ? h('img', { class: 'bigav' + (r.outcome === 'killed' ? ' dead' : ''), src: avatarSrc(victim), alt: '' }) : h('div', { class: 'sleep', text: '🌙' }),
      h('div', { class: 'big', text: head }), h('div', { class: 'muted', text: sub })));
  return { el };
}

/* ------------------------------ النقاش ------------------------------ */
function buildDiscussion() {
  const grid = h('div', { class: 'avgrid' });
  const chat = chatBox({ channel: 'public', title: '💬 النقاش العام' });
  const endBtn = h('button', { class: 'btn gold', type: 'button', onclick: () => act({ type: 'endDiscussion' }) });
  const note = h('div', { class: 'note', hidden: true, text: 'أنت خارج اللعبة — يمكنك المشاهدة فقط.' });
  const el = h('div', { style: 'display:flex;flex-direction:column;flex:1' }, panel('☀️ مرحلة النقاش', timerEl(), grid, note, chat.el, endBtn));
  return { el, update(v) {
    grid.replaceChildren(...v.players.map((p) => h('div', { class: 'av' + (p.alive ? '' : ' dead') + (p.connected ? '' : ' off') }, h('img', { src: avatarSrc(p), alt: '' }), h('span', { text: p.name }))));
    chat.update(v.publicChat, v.me.alive, v.me.id);
    note.hidden = v.me.alive;
    const d = v.discussion || { approvals: 0, needed: 2 };
    endBtn.hidden = !v.me.alive;
    endBtn.disabled = !!d.iApproved;
    endBtn.textContent = d.iApproved ? `✓ وافقت (${d.approvals}/${d.needed}) — بانتظار الآخرين` : `إنهاء النقاش والتصويت الآن (${d.approvals}/${d.needed})`;
  } };
}

/* ------------------------------ التصويت ------------------------------ */
function buildVoting() {
  let sel = null;
  const list = h('div', { class: 'targets' });
  const confirm = h('button', { class: 'btn primary', type: 'button', text: 'تأكيد التصويت ✓' });
  const skip = h('button', { class: 'btn ghost', type: 'button', text: 'تخطي التصويت ⏩' });
  const done = h('div', { class: 'note good', hidden: true });
  const spectator = h('div', { class: 'note', hidden: true, text: 'أنت خارج اللعبة — لا يمكنك التصويت.' });
  const drawList = (v) => {
    const locked = v.voting && v.voting.myVote;
    list.replaceChildren(...v.players.filter((p) => p.alive && p.id !== v.me.id).map((p) =>
      targetBtn({ ...p, look: 3 }, { sel: sel === p.id, disabled: locked || !v.me.alive, onclick: () => { sel = p.id; Sound.fx('select'); drawList(S.view); } })));
    // لا صور في شاشة التصويت
    list.querySelectorAll('img').forEach((i) => i.remove());
  };
  confirm.addEventListener('click', async () => { if (!sel) return toast('اختر لاعبًا أولًا', true); Sound.fx('vote'); await act({ type: 'vote', target: sel }); });
  skip.addEventListener('click', async () => { Sound.fx('vote'); await act({ type: 'vote', target: 'skip' }); });
  const el = h('div', { style: 'display:flex;flex-direction:column;flex:1' },
    panel('🗳️ مرحلة التصويت', timerEl(), h('div', { class: 'sub', text: 'اختر لاعباً واحداً للتصويت عليه' }), list, spectator, done,
      h('div', { class: 'row2' }, skip, confirm)));
  return { el, update(v) {
    const voted = v.voting && v.voting.myVote;
    drawList(v);
    confirm.hidden = skip.hidden = !v.me.alive || !!voted;
    spectator.hidden = v.me.alive;
    done.hidden = !(v.me.alive && voted);
    if (voted) done.textContent = `✓ تم تسجيل صوتك — صوّت ${v.voting.votedCount} من ${v.voting.total}`;
  } };
}

function buildVoteResult() {
  const v = S.view, r = v.lastResult || {};
  const victim = v.players.find((p) => p.id === r.id);
  const max = Math.max(1, ...(r.tally || []).map((t) => t.count));
  let head;
  if (r.outcome === 'eliminated') head = `تم استبعاد ${r.name} بالأغلبية`;
  else if (r.outcome === 'tie') head = 'تعادل في الأصوات — لم يُستبعد أحد';
  else head = 'لم يصوّت أحد — لم يُستبعد أحد';
  const el = h('div', { style: 'display:flex;flex-direction:column;flex:1' },
    panel('📊 نتيجة التصويت', timerEl(),
      victim ? h('img', { class: 'bigav dead', src: avatarSrc(victim), alt: '' }) : h('div', { class: 'sleep', text: '⚖️' }),
      h('div', { class: 'big', text: head }),
      r.id === v.me.id ? h('div', { class: 'muted', text: 'لقد خرجت من اللعبة، يمكنك المتابعة كمشاهد.' }) : null,
      h('div', { class: 'bars' }, ...(r.tally || []).map((t) => h('div', { class: 'bar' }, h('div', { class: 'n', text: t.name }), h('div', { class: 't' }, h('i', { style: `width:${(t.count / max) * 100}%` })), h('b', { text: t.count })))),
      r.skips ? h('div', { class: 'muted', text: `تخطّى التصويت: ${r.skips}` }) : null));
  return { el };
}

/* ------------------------------ النهاية ------------------------------ */
function buildVictory() {
  const v = S.view, mafia = v.winner === 'mafia';
  const heroes = mafia ? ['m_mafia', 'f_mafia'] : ['m_doctor', 'm_detective', 'f_citizen'];
  const el = h('div', { style: 'display:flex;flex-direction:column;flex:1' },
    h('section', { class: 'panel win victory ' + (mafia ? 'maf' : 'cit') },
      h('div', { class: 'ribbon', text: 'انتهت اللعبة' }),
      h('div', { class: 'heroes' }, ...heroes.map((x) => h('img', { src: `img/${x}.png`, alt: '' }))),
      h('div', { class: 'banner', text: mafia ? 'فاز فريق المافيا!' : 'فاز فريق المواطنين!' }),
      h('div', { class: 'sub', text: mafia ? 'تمكن فريق المافيا من القضاء على المواطنين والسيطرة على المدينة!' : 'تمكن المواطنون من كشف المافيا والقضاء عليهم!' }),
      h('button', { class: 'btn gold', type: 'button', text: '📋 ملخص المباراة', onclick: () => { S.ui.endStage = 'summary'; render(); } }),
      h('button', { class: 'btn ghost', type: 'button', text: '🏠 العودة إلى الرئيسية', onclick: leaveHome })));
  return { el };
}
function leaveHome() { act({ type: 'leave' }); leaveToHome(); }

function buildSummary() {
  const v = S.view;
  const nm = (id) => { const p = v.players.find((x) => x.id === id); return p ? p.name : '؟'; };
  const rolesCount = { mafia: 0, doctor: 0, detective: 0, citizen: 0 };
  Object.values(v.roles).forEach((r) => rolesCount[r]++);
  const rounds = {};
  for (const e of v.log) if (e.round) (rounds[e.round] = rounds[e.round] || []).push(e);
  const ul = (items) => h('ul', null, ...items.map((t) => h('li', { text: t })));
  const roundEls = Object.keys(rounds).sort((a, b) => a - b).map((rn) => {
    const evs = rounds[rn];
    const night = evs.find((e) => e.type === 'night'), vote = evs.find((e) => e.type === 'vote');
    const lefts = evs.filter((e) => e.type === 'left');
    const nl = [], dl = [];
    if (night) {
      if (night.mafiaPicks.length) {
        const same = new Set(night.mafiaPicks.map((x) => x.target)).size === 1;
        nl.push(same ? `المافيا اختاروا استهداف ${nm(night.mafiaPicks[0].target)}` : 'المافيا اختاروا: ' + night.mafiaPicks.map((x) => `${nm(x.by)} ← ${nm(x.target)}`).join('، '));
      } else nl.push('المافيا لم تختر أحدًا');
      nl.push(night.doctor ? `الدكتور حمى ${nm(night.doctor)}` : 'الدكتور لم يحمِ أحدًا');
      nl.push(night.detective ? `المحقق تحقق من ${nm(night.detective.target)} وتبين أنه ${night.detective.result === 'mafia' ? 'مافيا' : 'ليس مافيا'}` : 'المحقق لم يتحقق من أحد');
      nl.push(night.outcome === 'killed' ? `خرج ${nm(night.victim)} من اللعبة` : night.outcome === 'saved' ? `نجا ${nm(night.victim)} بفضل الدكتور` : 'لم يخرج أحد');
    }
    if (vote) {
      dl.push('تمت المناقشة والتصويت');
      if (vote.tally.length) dl.push('الأصوات: ' + vote.tally.map((t) => `${t.name} (${t.count})`).join('، ') + (vote.skips ? ` — تخطّى ${vote.skips}` : ''));
      dl.push(vote.outcome === 'eliminated' ? `تم استبعاد ${nm(vote.victim)} بالأغلبية` : vote.outcome === 'tie' ? 'تعادل — لم يُستبعد أحد' : 'لم يُستبعد أحد');
    } else if (night && night.outcome !== undefined) dl.push('انتهت اللعبة قبل التصويت');
    lefts.forEach((l) => dl.push(`غادر ${nm(l.id)} اللعبة`));
    return h('div', { class: 'round' }, h('div', { class: 'rt', text: `الجولة ${rn}` }),
      nl.length ? h('div', null, h('h4', { text: '🌙 الليل' }), ul(nl)) : null,
      dl.length ? h('div', null, h('h4', { text: '☀️ النهار' }), ul(dl)) : null);
  });
  const mafia = v.winner === 'mafia';
  const el = h('div', { style: 'display:flex;flex-direction:column;flex:1' }, panel('📋 ملخص اللعبة',
    h('div', { class: 'statrow' },
      h('div', { class: 'stat' }, 'عدد الجولات', h('b', { text: v.round })),
      h('div', { class: 'stat' }, 'عدد اللاعبين', h('b', { text: v.players.length })),
      h('div', { class: 'stat' }, 'الأدوار في اللعبة', h('div', { class: 'rl' },
        h('span', { text: `🎩 ×${rolesCount.mafia}` }), h('span', { text: `➕ ×${rolesCount.doctor}` }), h('span', { text: `🔍 ×${rolesCount.detective}` }), h('span', { text: `👥 ×${rolesCount.citizen}` })))),
    ...roundEls,
    h('div', { class: 'big', text: mafia ? '🎩 انتهت اللعبة بفوز فريق المافيا!' : '🛡️ انتهت اللعبة بفوز فريق المواطنين!' }),
    h('button', { class: 'btn primary', type: 'button', text: 'كشف جميع الأدوار ⏩', onclick: () => { S.ui.endStage = 'reveal'; render(); } })));
  return { el };
}

function buildReveal() {
  const v = S.view, mafia = v.winner === 'mafia';
  const isHost = v.hostId === v.me.id;
  const rows = v.players.map((p) => {
    const r = v.roles[p.id];
    return h('tr', { class: p.alive ? '' : 'deadr' }, h('td', null, h('div', { style: 'display:flex;align-items:center;gap:8px' }, h('img', { src: avatarSrc(p), style: 'width:34px;height:34px;border-radius:9px;object-fit:cover;object-position:center top', alt: '' }), p.name, p.id === v.me.id ? h('span', { class: 'tag', text: 'أنت' }) : null)),
      h('td', null, h('span', { class: 'pill ' + r, text: `${ROLE[r].icon} ${roleName(r, p.gender)}` })));
  });
  const again = h('button', { class: 'btn primary', type: 'button', text: '🔄 لعبة جديدة', onclick: () => act({ type: 'playAgain' }) });
  const el = h('div', { style: 'display:flex;flex-direction:column;flex:1' }, panel('🎭 كشف الأدوار',
    h('div', { class: 'big', text: mafia ? 'فاز فريق المافيا!' : 'فاز فريق المواطنين!' }),
    h('table', { class: 'roles' }, h('thead', null, h('tr', null, h('th', { text: 'اللاعب' }), h('th', { text: 'دوره في اللعبة' }))), h('tbody', null, rows)),
    isHost ? again : h('div', { class: 'muted', text: 'منشئ الغرفة يستطيع بدء لعبة جديدة بنفس اللاعبين' }),
    h('button', { class: 'btn ghost', type: 'button', text: '🏠 العودة إلى الرئيسية', onclick: leaveHome })));
  return { el };
}

/* ------------------------------ الواجهة العامة ------------------------------ */
$('#btn-fx').addEventListener('click', (e) => { e.stopPropagation(); $('#fx-pop').hidden = !$('#fx-pop').hidden; });
document.addEventListener('click', (e) => { if (!e.target.closest('.top-side')) $('#fx-pop').hidden = true; });
$('#fx-on').checked = Sound.cfg.on; $('#fx-vol').value = Sound.cfg.vol; $('#fx-vib').checked = Sound.cfg.vib;
const fxLabel = () => ($('#btn-fx').textContent = (Sound.cfg.on && Sound.cfg.vol > 0 ? '🔊' : '🔇') + ' المؤثرات');
$('#fx-on').addEventListener('change', (e) => { Sound.cfg.on = e.target.checked; Sound.save(); fxLabel(); });
$('#fx-vol').addEventListener('input', (e) => { Sound.cfg.vol = +e.target.value; Sound.save(); fxLabel(); });
$('#fx-vol').addEventListener('change', () => Sound.fx('select'));
$('#fx-vib').addEventListener('change', (e) => { Sound.cfg.vib = e.target.checked; Sound.save(); });
fxLabel();
$('#btn-exit').addEventListener('click', () => {
  const v = S.view;
  const msg = v && v.phase !== 'lobby' && v.phase !== 'ended' ? 'هل تريد الخروج؟ لن تتمكن من العودة وستُحسب خارج اللعبة.' : 'هل تريد الخروج من الغرفة؟';
  if (confirm(msg)) { act({ type: 'leave' }); leaveToHome(); }
});

if (S.session) { goHome(); connect(); } else goHome();
