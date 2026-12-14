'use strict';
/**
 * MAFIA – THE CITY HAS SECRETS
 * خادم اللعبة: Node.js فقط بدون أي مكتبات خارجية.
 *
 * - كل منطق اللعبة والتوقيت يعمل هنا (Server-authoritative).
 * - المزامنة: Server-Sent Events (بث مباشر) + طلبات POST للإجراءات.
 * - كل لاعب يستقبل "نسخة" خاصة به من الحالة؛ الأسرار لا تُرسل إلا لمن يحق له.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = parseInt(process.env.PORT || '3000', 10);
const SCALE = parseFloat(process.env.TIME_SCALE || '1'); // للاختبار السريع فقط
const MIN_PLAYERS = parseInt(process.env.MIN_PLAYERS || '5', 10);
const MAX_PLAYERS = 12;
const EARLY_APPROVALS = 2; // عدد الموافقات المطلوبة لإنهاء النقاش مبكرًا
const LOBBY_GRACE_MS = 25000 * Math.max(SCALE, 0.2);

const T = {
  roles: 15000,
  night: 30000,
  nightResult: 6000,
  discussion: 60000,
  voting: 30000,
  voteResult: 6000,
};
for (const k of Object.keys(T)) T[k] = Math.round(T[k] * SCALE);

const PUBLIC_DIR = path.join(__dirname, 'public');
const rooms = new Map();

/* ------------------------------ أدوات ------------------------------ */
const rid = (n = 12) => crypto.randomBytes(n).toString('hex');
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  for (let i = 0; i < 200; i++) {
    let c = '';
    for (let j = 0; j < 4; j++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
  throw new Error('no code');
}
const shuffle = (a) => {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const cleanText = (s, max) =>
  String(s == null ? '' : s)
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

class Err extends Error {}
const fail = (m) => {
  throw new Err(m);
};

function mafiaCountFor(n) {
  if (n <= 6) return 1;
  if (n <= 9) return 2;
  return 3;
}

/* ------------------------------ الغرف ------------------------------ */
function createRoom(host) {
  const room = {
    code: newCode(),
    players: [host],
    hostId: host.id,
    phase: 'lobby',
    phaseSeq: 0,
    phaseEndsAt: 0,
    phaseDuration: 0,
    round: 0,
    timer: null,
    earlyTimer: null,
    night: null,
    votes: {},
    approvals: new Set(),
    publicChat: [],
    mafiaChat: [],
    log: [],
    winner: null,
    lastResult: null,
    createdAt: Date.now(),
    touched: Date.now(),
  };
  rooms.set(room.code, room);
  return room;
}

function makePlayer({ name, gender, look }) {
  return {
    id: rid(5),
    token: rid(16),
    name,
    gender: gender === 'f' ? 'f' : 'm',
    look: Math.min(3, Math.max(0, parseInt(look, 10) || 0)),
    role: null,
    alive: true,
    left: false,
    conns: new Set(),
    lastSeen: Date.now(),
    lastMsg: 0,
    leaveTimer: null,
  };
}

const byId = (room, id) => room.players.find((p) => p.id === id);
const byToken = (room, t) => room.players.find((p) => p.token === t);
const aliveOf = (room) => room.players.filter((p) => p.alive && !p.left);
const isConnected = (p) => p.conns.size > 0;

function validateIdentity(body, room) {
  const name = cleanText(body.name, 14);
  if (name.length < 2) fail('اكتب اسمًا من حرفين على الأقل');
  if (room && room.players.some((p) => p.name === name)) fail('هذا الاسم مستخدم في الغرفة، اختر اسمًا آخر');
  return { name, gender: body.gender, look: body.look };
}

/* ------------------------------ المراحل ------------------------------ */
function setPhase(room, phase, duration) {
  clearTimeout(room.timer);
  clearTimeout(room.earlyTimer);
  room.earlyTimer = null;
  room.phase = phase;
  room.phaseSeq++;
  room.phaseDuration = duration;
  room.phaseEndsAt = duration ? Date.now() + duration : 0;
  const seq = room.phaseSeq;
  if (duration) room.timer = setTimeout(() => onPhaseEnd(room, seq), duration);
  broadcast(room);
}

function scheduleEarly(room, delay, fn) {
  if (room.earlyTimer) return;
  const seq = room.phaseSeq;
  room.earlyTimer = setTimeout(() => {
    room.earlyTimer = null;
    if (room.phaseSeq === seq) fn(seq);
  }, Math.round(delay * Math.max(SCALE, 0.1)));
}

function onPhaseEnd(room, seq) {
  if (room.phaseSeq !== seq || !rooms.has(room.code)) return; // مرة واحدة فقط
  switch (room.phase) {
    case 'roles':
      return startNight(room);
    case 'night':
      return resolveNight(room);
    case 'nightResult':
      return room.winner ? endGame(room) : startDiscussion(room);
    case 'discussion':
      return startVoting(room);
    case 'voting':
      return resolveVote(room);
    case 'voteResult':
      return room.winner ? endGame(room) : startNight(room);
  }
}

function startGame(room) {
  const n = room.players.length;
  const mafia = mafiaCountFor(n);
  const roles = [];
  for (let i = 0; i < mafia; i++) roles.push('mafia');
  roles.push('doctor', 'detective');
  while (roles.length < n) roles.push('citizen');
  const mixed = shuffle(roles);
  room.players.forEach((p, i) => {
    p.role = mixed[i];
    p.alive = true;
    p.left = false;
  });
  room.round = 0;
  room.winner = null;
  room.lastResult = null;
  room.publicChat = [];
  room.mafiaChat = [];
  room.log = [];
  room.log.push({ type: 'start', players: n, mafia });
  setPhase(room, 'roles', T.roles);
}

function startNight(room) {
  room.round++;
  const fakeAt = {};
  for (const role of ['mafia', 'doctor', 'detective']) {
    const anyAlive = room.players.some((p) => p.role === role && p.alive && !p.left);
    if (!anyAlive) fakeAt[role] = Date.now() + (4000 + Math.random() * 14000) * Math.max(SCALE, 0.1);
  }
  room.night = { picks: {}, doctor: null, detective: null, detectiveResult: null, fakeAt };
  setPhase(room, 'night', T.night);
  // مؤقت فحص دوري لإظهار مؤشرات اللاعبين الميتين (وهمية) والإنهاء المبكر
  const seq = room.phaseSeq;
  for (const role of Object.keys(fakeAt)) {
    setTimeout(() => {
      if (room.phaseSeq === seq) {
        broadcast(room);
        checkNightEarly(room);
      }
    }, Math.max(0, fakeAt[role] - Date.now()) + 50);
  }
}

function roleDone(room, role) {
  const n = room.night;
  if (!n) return false;
  const actors = room.players.filter((p) => p.role === role && p.alive && !p.left);
  if (!actors.length) return Date.now() >= (n.fakeAt[role] || 0);
  if (role === 'mafia') {
    const present = actors.filter(isConnected);
    if (!present.length) return false;
    const picks = present.map((p) => n.picks[p.id]);
    return picks.every((x) => x && x === picks[0]);
  }
  if (role === 'doctor') return !!n.doctor && actors.some((p) => isConnected(p));
  return !!n.detective && actors.some((p) => isConnected(p));
}

function checkNightEarly(room) {
  if (room.phase !== 'night') return;
  if (['mafia', 'doctor', 'detective'].every((r) => roleDone(room, r))) {
    scheduleEarly(room, 1500, () => resolveNight(room));
  }
}

function resolveNight(room) {
  if (room.phase !== 'night') return;
  const n = room.night;
  const aliveMafia = room.players.filter((p) => p.role === 'mafia' && p.alive && !p.left);
  const tally = {};
  const picksLog = [];
  for (const m of aliveMafia) {
    const t = n.picks[m.id];
    if (t) {
      tally[t] = (tally[t] || 0) + 1;
      picksLog.push({ by: m.id, target: t });
    }
  }
  let target = null;
  const max = Math.max(0, ...Object.values(tally));
  if (max > 0) target = shuffle(Object.keys(tally).filter((k) => tally[k] === max))[0];
  let outcome = 'none';
  let victim = null;
  if (target) {
    const tp = byId(room, target);
    if (tp && tp.alive) {
      if (n.doctor === target) {
        outcome = 'saved';
        victim = tp;
      } else {
        outcome = 'killed';
        tp.alive = false;
        victim = tp;
      }
    }
  }
  room.log.push({
    type: 'night',
    round: room.round,
    mafiaPicks: picksLog,
    target,
    doctor: n.doctor,
    detective: n.detective ? { target: n.detective, result: n.detectiveResult } : null,
    outcome,
    victim: victim ? victim.id : null,
  });
  room.lastResult = {
    type: 'night',
    round: room.round,
    outcome,
    id: victim ? victim.id : null,
    name: victim ? victim.name : null,
  };
  room.winner = checkWinner(room);
  setPhase(room, 'nightResult', T.nightResult);
}

function startDiscussion(room) {
  room.approvals = new Set();
  setPhase(room, 'discussion', T.discussion);
}

function startVoting(room) {
  if (room.phase !== 'discussion') return;
  room.votes = {};
  setPhase(room, 'voting', T.voting);
}

function checkVotingEarly(room) {
  if (room.phase !== 'voting') return;
  const voters = aliveOf(room).filter(isConnected);
  if (voters.length && voters.every((p) => room.votes[p.id] !== undefined)) {
    scheduleEarly(room, 1000, () => resolveVote(room));
  }
}

function resolveVote(room) {
  if (room.phase !== 'voting') return;
  const tally = {};
  let skips = 0;
  for (const [voter, t] of Object.entries(room.votes)) {
    const vp = byId(room, voter);
    if (!vp || vp.left) continue;
    if (t === 'skip') skips++;
    else tally[t] = (tally[t] || 0) + 1;
  }
  const entries = Object.entries(tally).sort((a, b) => b[1] - a[1]);
  let outcome = 'none';
  let victim = null;
  if (entries.length) {
    if (entries.length > 1 && entries[0][1] === entries[1][1]) outcome = 'tie';
    else {
      victim = byId(room, entries[0][0]);
      if (victim && victim.alive) {
        victim.alive = false;
        outcome = 'eliminated';
      } else {
        victim = null;
      }
    }
  }
  const tallyList = entries.map(([id, count]) => ({ id, name: (byId(room, id) || {}).name, count }));
  room.log.push({
    type: 'vote',
    round: room.round,
    tally: tallyList,
    skips,
    outcome,
    victim: victim ? victim.id : null,
  });
  room.lastResult = {
    type: 'vote',
    round: room.round,
    outcome,
    id: victim ? victim.id : null,
    name: victim ? victim.name : null,
    tally: tallyList,
    skips,
  };
  room.winner = checkWinner(room);
  setPhase(room, 'voteResult', T.voteResult);
}

function checkWinner(room) {
  const alive = aliveOf(room);
  const mafia = alive.filter((p) => p.role === 'mafia').length;
  const others = alive.length - mafia;
  if (mafia === 0) return 'citizens';
  if (mafia >= others) return 'mafia';
  return null;
}

function endGame(room) {
  clearTimeout(room.timer);
  room.winner = room.winner || checkWinner(room) || 'citizens';
  room.log.push({ type: 'end', winner: room.winner, rounds: room.round });
  setPhase(room, 'ended', 0);
}

function resetToLobby(room) {
  clearTimeout(room.timer);
  clearTimeout(room.earlyTimer);
  room.players = room.players.filter((p) => !p.left);
  room.players.forEach((p) => {
    p.role = null;
    p.alive = true;
  });
  room.round = 0;
  room.winner = null;
  room.lastResult = null;
  room.night = null;
  room.votes = {};
  room.publicChat = [];
  room.mafiaChat = [];
  room.log = [];
  setPhase(room, 'lobby', 0);
}

/* ------------------------------ الإجراءات ------------------------------ */
function removeFromLobby(room, p) {
  room.players = room.players.filter((x) => x.id !== p.id);
  if (!room.players.length) {
    clearTimeout(room.timer);
    rooms.delete(room.code);
    return;
  }
  if (room.hostId === p.id) room.hostId = (room.players.find(isConnected) || room.players[0]).id;
  broadcast(room);
}

function playerLeaves(room, p) {
  if (room.phase === 'lobby' || room.phase === 'ended') {
    p.conns.forEach((r) => r.end());
    return removeFromLobby(room, p);
  }
  p.left = true;
  p.alive = false;
  room.log.push({ type: 'left', round: room.round, id: p.id });
  if (room.hostId === p.id) {
    const next = room.players.find((x) => !x.left && isConnected(x));
    if (next) room.hostId = next.id;
  }
  const w = checkWinner(room);
  if (w && room.phase !== 'ended') {
    room.winner = w;
    endGame(room);
    return;
  }
  broadcast(room);
  checkNightEarly(room);
  checkVotingEarly(room);
}

function act(room, p, b) {
  room.touched = Date.now();
  const type = b.type;
  const now = Date.now();
  switch (type) {
    case 'look': {
      if (room.phase !== 'lobby') fail('لا يمكن التغيير الآن');
      p.look = Math.min(3, Math.max(0, parseInt(b.look, 10) || 0));
      if (b.gender === 'f' || b.gender === 'm') p.gender = b.gender;
      break;
    }
    case 'start': {
      if (room.phase !== 'lobby') fail('اللعبة بدأت بالفعل');
      if (room.hostId !== p.id) fail('منشئ الغرفة فقط يستطيع بدء اللعبة');
      if (room.players.length < MIN_PLAYERS) fail(`نحتاج ${MIN_PLAYERS} لاعبين على الأقل`);
      startGame(room);
      return;
    }
    case 'leave': {
      playerLeaves(room, p);
      return;
    }
    case 'playAgain': {
      if (room.phase !== 'ended') fail('اللعبة لم تنتهِ');
      if (room.hostId !== p.id) fail('منشئ الغرفة فقط يستطيع بدء لعبة جديدة');
      resetToLobby(room);
      return;
    }
    case 'nightPick': {
      if (room.phase !== 'night') fail('ليست مرحلة الليل');
      if (!p.alive) fail('أنت خارج اللعبة');
      const t = byId(room, b.target);
      if (!t || !t.alive || t.left) fail('اختيار غير صالح');
      const n = room.night;
      if (p.role === 'mafia') {
        if (t.role === 'mafia') fail('لا يمكنك استهداف أحد أفراد المافيا');
        n.picks[p.id] = t.id;
      } else if (p.role === 'doctor') {
        n.doctor = t.id;
      } else if (p.role === 'detective') {
        if (n.detective) fail('أجريت تحقيقك لهذه الليلة');
        if (t.id === p.id) fail('لا يمكنك التحقيق مع نفسك');
        n.detective = t.id;
        n.detectiveResult = t.role === 'mafia' ? 'mafia' : 'clean';
      } else fail('دورك لا يملك مهمة ليلية');
      broadcast(room);
      checkNightEarly(room);
      return;
    }
    case 'chat': {
      const text = cleanText(b.text, 200);
      if (!text) return;
      if (now - p.lastMsg < 350) fail('تمهّل قليلًا');
      p.lastMsg = now;
      if (b.channel === 'mafia') {
        if (p.role !== 'mafia' || !p.alive) fail('غير مسموح');
        if (room.phase !== 'night') fail('محادثة المافيا متاحة في الليل فقط');
        room.mafiaChat.push({ id: rid(4), from: p.id, name: p.name, text, round: room.round });
      } else {
        if (room.phase !== 'discussion') fail('المحادثة متاحة في وقت النقاش فقط');
        if (!p.alive) fail('أنت خارج اللعبة ولا يمكنك المشاركة');
        room.publicChat.push({ id: rid(4), from: p.id, name: p.name, text, round: room.round });
        if (room.publicChat.length > 300) room.publicChat.shift();
      }
      break;
    }
    case 'endDiscussion': {
      if (room.phase !== 'discussion') fail('ليست مرحلة النقاش');
      if (!p.alive) fail('أنت خارج اللعبة');
      room.approvals.add(p.id);
      const needed = Math.min(EARLY_APPROVALS, aliveOf(room).length);
      if (room.approvals.size >= needed) return startVoting(room);
      break;
    }
    case 'vote': {
      if (room.phase !== 'voting') fail('ليست مرحلة التصويت');
      if (!p.alive) fail('أنت خارج اللعبة');
      if (room.votes[p.id] !== undefined) fail('لقد أكدت تصويتك بالفعل');
      if (b.target === 'skip') room.votes[p.id] = 'skip';
      else {
        const t = byId(room, b.target);
        if (!t || !t.alive || t.left) fail('اختيار غير صالح');
        if (t.id === p.id) fail('لا يمكنك التصويت لنفسك');
        room.votes[p.id] = t.id;
      }
      broadcast(room);
      checkVotingEarly(room);
      return;
    }
    default:
      fail('إجراء غير معروف');
  }
  broadcast(room);
}

/* ------------------------------ النسخة الخاصة بكل لاعب ------------------------------ */
function viewFor(room, p) {
  const me = p;
  const inGame = room.phase !== 'lobby';
  const ended = room.phase === 'ended';
  const v = {
    serverNow: Date.now(),
    code: room.code,
    phase: room.phase,
    phaseSeq: room.phaseSeq,
    phaseEndsAt: room.phaseEndsAt,
    phaseDuration: room.phaseDuration,
    round: room.round,
    hostId: room.hostId,
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    me: { id: me.id, name: me.name, gender: me.gender, look: me.look, alive: me.alive && !me.left, role: inGame ? me.role : null },
    players: room.players.map((x) => ({
      id: x.id,
      name: x.name,
      gender: x.gender,
      look: x.look,
      alive: x.alive && !x.left,
      left: x.left,
      connected: isConnected(x),
    })),
    publicChat: room.publicChat,
    lastResult: room.lastResult,
    winner: ended ? room.winner : null,
  };
  if (inGame && me.role === 'mafia') {
    v.mafiaMates = room.players.filter((x) => x.role === 'mafia' && x.id !== me.id).map((x) => x.id);
    v.mafiaChat = room.mafiaChat;
  }
  if (room.phase === 'night' && room.night && me.alive && !me.left) {
    const n = room.night;
    v.night = {
      done: {
        mafia: roleDone(room, 'mafia'),
        doctor: roleDone(room, 'doctor'),
        detective: roleDone(room, 'detective'),
      },
      myPick: me.role === 'mafia' ? n.picks[me.id] || null : me.role === 'doctor' ? n.doctor : me.role === 'detective' ? n.detective : null,
    };
    if (me.role === 'mafia') v.night.teamPicks = n.picks;
    if (me.role === 'detective' && n.detective) v.night.detectiveResult = { id: n.detective, result: n.detectiveResult };
  }
  if (room.phase === 'discussion') {
    v.discussion = {
      approvals: room.approvals.size,
      needed: Math.min(EARLY_APPROVALS, aliveOf(room).length),
      iApproved: room.approvals.has(me.id),
    };
  }
  if (room.phase === 'voting') {
    v.voting = {
      myVote: room.votes[me.id] !== undefined,
      votedCount: Object.keys(room.votes).length,
      total: aliveOf(room).length,
    };
  }
  if (ended) {
    v.roles = Object.fromEntries(room.players.map((x) => [x.id, x.role]));
    v.log = room.log;
  }
  return v;
}

function broadcast(room) {
  for (const p of room.players) {
    if (!p.conns.size) continue;
    const payload = `data: ${JSON.stringify(viewFor(room, p))}\n\n`;
    for (const res of p.conns) {
      try {
        res.write(payload);
      } catch (e) {}
    }
  }
}

/* ------------------------------ HTTP ------------------------------ */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function serveStatic(req, res) {
  let u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/') u = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, u));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end();
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.png' || ext === '.svg' ? 'public, max-age=86400' : 'no-cache',
    });
    res.end(data);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (c) => {
      s += c;
      if (s.length > 10000) {
        reject(new Err('طلب كبير'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(s ? JSON.parse(s) : {});
      } catch (e) {
        reject(new Err('طلب غير صالح'));
      }
    });
  });
}

const json = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { ok: true, rooms: rooms.size });

    if (req.method === 'GET' && url.pathname === '/api/session') {
      const room = rooms.get(String(url.searchParams.get('code') || '').toUpperCase());
      const p = room && byToken(room, String(url.searchParams.get('token') || ''));
      return json(res, p ? 200 : 404, p ? { ok: true } : { error: 'الجلسة غير موجودة' });
    }

    if (req.method === 'GET' && url.pathname === '/events') {
      const room = rooms.get(String(url.searchParams.get('code') || '').toUpperCase());
      const p = room && byToken(room, String(url.searchParams.get('token') || ''));
      if (!room || !p) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end('{"error":"الغرفة غير موجودة"}');
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('retry: 1500\n\n');
      clearTimeout(p.leaveTimer);
      p.conns.add(res);
      p.lastSeen = Date.now();
      broadcast(room);
      const ka = setInterval(() => {
        try {
          res.write(': ka\n\n');
        } catch (e) {}
      }, 15000);
      req.on('close', () => {
        clearInterval(ka);
        p.conns.delete(res);
        if (!p.conns.size && rooms.has(room.code)) {
          p.lastSeen = Date.now();
          if (room.phase === 'lobby') {
            p.leaveTimer = setTimeout(() => {
              if (!p.conns.size && room.phase === 'lobby' && room.players.includes(p)) removeFromLobby(room, p);
            }, LOBBY_GRACE_MS);
          }
          broadcast(room);
          checkNightEarly(room);
          checkVotingEarly(room);
        }
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/create') {
      const b = await readBody(req);
      const id = validateIdentity(b, null);
      const host = makePlayer(id);
      const room = createRoom(host);
      return json(res, 200, { code: room.code, token: host.token, id: host.id });
    }

    if (req.method === 'POST' && url.pathname === '/api/join') {
      const b = await readBody(req);
      const room = rooms.get(String(b.code || '').toUpperCase().trim());
      if (!room) fail('رمز الغرفة غير صحيح');
      if (room.phase !== 'lobby') fail('اللعبة بدأت بالفعل في هذه الغرفة');
      if (room.players.length >= MAX_PLAYERS) fail('الغرفة ممتلئة');
      const p = makePlayer(validateIdentity(b, room));
      room.players.push(p);
      room.touched = Date.now();
      broadcast(room);
      return json(res, 200, { code: room.code, token: p.token, id: p.id });
    }

    if (req.method === 'POST' && url.pathname === '/api/action') {
      const b = await readBody(req);
      const room = rooms.get(String(b.code || '').toUpperCase());
      const p = room && byToken(room, String(b.token || ''));
      if (!room || !p) fail('الجلسة غير صالحة');
      act(room, p, b);
      return json(res, 200, { ok: true });
    }

    if (req.method === 'GET') return serveStatic(req, res);
    res.writeHead(405);
    res.end();
  } catch (e) {
    if (e instanceof Err) return json(res, 400, { error: e.message });
    console.error(e);
    json(res, 500, { error: 'خطأ في الخادم' });
  }
});

// تنظيف الغرف القديمة
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const anyConn = room.players.some(isConnected);
    if ((!anyConn && now - room.touched > 30 * 60 * 1000) || now - room.touched > 4 * 3600 * 1000) {
      clearTimeout(room.timer);
      rooms.delete(code);
    }
  }
}, 60000).unref();

if (require.main === module) {
  server.listen(PORT, () => console.log(`MAFIA server on http://localhost:${PORT}  (scale=${SCALE}, min=${MIN_PLAYERS})`));
}
module.exports = { server, rooms };
