'use strict';
/**
 * اختبار تكاملي: يشغّل الخادم ويحاكي 8 لاعبين حقيقيين (اتصالات SSE منفصلة)
 * ويتحقق من السرية والمزامنة والتصويت وشروط الفوز وإعادة الاتصال.
 * التشغيل:  TIME_SCALE=0.15 node test/test.js
 */
process.env.TIME_SCALE = process.env.TIME_SCALE || '0.15';
process.env.PORT = '0';
const http = require('http');
const { server, rooms } = require('../server.js');

let pass = 0, failN = 0;
const ok = (c, m) => {
  if (c) { pass++; console.log('  ✓', m); } else { failN++; console.log('  ✗ FAIL:', m); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let base;
function post(path, body) {
  return new Promise((resolve) => {
    const data = JSON.stringify(body);
    const req = http.request(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let s = ''; res.on('data', (c) => (s += c)); res.on('end', () => resolve(JSON.parse(s)));
    });
    req.end(data);
  });
}

class Bot {
  constructor(name, gender = 'm') { this.name = name; this.gender = gender; this.view = null; this.views = []; }
  async create() { const r = await post('/api/create', { name: this.name, gender: this.gender, look: 0 }); Object.assign(this, r); return r; }
  async join(code) { const r = await post('/api/join', { code, name: this.name, gender: this.gender, look: 1 }); Object.assign(this, r); return r; }
  connect() {
    return new Promise((resolve) => {
      const req = http.get(`${base}/events?code=${this.code}&token=${this.token}`, (res) => {
        this.res = res; this.buf = '';
        res.on('data', (c) => {
          this.buf += c;
          let i;
          while ((i = this.buf.indexOf('\n\n')) >= 0) {
            const chunk = this.buf.slice(0, i); this.buf = this.buf.slice(i + 2);
            if (chunk.startsWith('data: ')) { this.view = JSON.parse(chunk.slice(6)); this.views.push(this.view); resolve(); }
          }
        });
      });
      this.req = req;
    });
  }
  disconnect() { this.req.destroy(); }
  act(o) { return post('/api/action', { code: this.code, token: this.token, ...o }); }
  async waitPhase(phase, timeout = 15000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (this.view && this.view.phase === phase) return this.view;
      await sleep(25);
    }
    throw new Error(`${this.name} timeout waiting for ${phase} (now ${this.view && this.view.phase})`);
  }
}

(async () => {
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  console.log('Server on', base);

  console.log('\n[1] الغرف والانضمام');
  const names = ['سارة', 'خالد', 'نورة', 'فهد', 'ريم', 'سعد', 'هند', 'ماجد'];
  const bots = names.map((n, i) => new Bot(n, i % 2 ? 'm' : 'f'));
  const host = bots[0];
  const c = await host.create();
  ok(/^[A-Z0-9]{4}$/.test(c.code), `رمز الغرفة من 4 أحرف: ${c.code}`);
  await host.connect();
  const bad = await post('/api/join', { code: 'ZZZZ', name: 'x1', gender: 'm', look: 0 });
  ok(!!bad.error, 'رمز خاطئ يرفض');
  const dup = await post('/api/join', { code: c.code, name: 'سارة', gender: 'm', look: 0 });
  ok(!!dup.error, 'اسم مكرر يرفض');
  for (const b of bots.slice(1, 4)) { await b.join(c.code); await b.connect(); }
  ok(host.view.players.length === 4, 'المضيف يرى 4 لاعبين (انضموا)');
  const early = await host.act({ type: 'start' });
  ok(!!early.error, 'لا يمكن البدء قبل الحد الأدنى (5)');
  for (const b of bots.slice(4)) { await b.join(c.code); await b.connect(); }
  await sleep(100);
  ok(bots.every((b) => b.view.players.length === 8), 'كل الأجهزة ترى 8 لاعبين');
  const notHost = await bots[1].act({ type: 'start' });
  ok(!!notHost.error, 'غير المنشئ لا يستطيع البدء');

  console.log('\n[2] توزيع الأدوار والسرية');
  await host.act({ type: 'start' });
  await Promise.all(bots.map((b) => b.waitPhase('roles')));
  const counts = {};
  bots.forEach((b) => (counts[b.view.me.role] = (counts[b.view.me.role] || 0) + 1));
  ok(counts.mafia === 2 && counts.doctor === 1 && counts.detective === 1 && counts.citizen === 4, `توزيع صحيح لـ8 لاعبين: ${JSON.stringify(counts)}`);
  ok(bots.every((b) => b.view.players.every((p) => p.role === undefined)), 'قائمة اللاعبين لا تحتوي أي دور');
  ok(bots.every((b) => b.view.roles === undefined), 'لا توجد أدوار الجميع أثناء اللعب');
  const mafia = bots.filter((b) => b.view.me.role === 'mafia');
  ok(mafia.every((m) => m.view.mafiaMates.length === 1 && mafia.some((o) => o.id === m.view.mafiaMates[0])), 'المافيا تعرف بعضها');
  ok(bots.filter((b) => b.view.me.role !== 'mafia').every((b) => !b.view.mafiaMates && !b.view.mafiaChat), 'غير المافيا لا يستلمون بيانات المافيا');
  const roleOf = (id) => bots.find((b) => b.id === id).view.me.role;
  const doctor = bots.find((b) => b.view.me.role === 'doctor');
  const det = bots.find((b) => b.view.me.role === 'detective');
  const citizens = bots.filter((b) => b.view.me.role === 'citizen');
  const rolesBefore = Object.fromEntries(bots.map((b) => [b.id, b.view.me.role]));

  console.log('\n[3] الليل');
  await Promise.all(bots.map((b) => b.waitPhase('night')));
  const sync = bots.map((b) => b.view.phaseEndsAt);
  ok(new Set(sync).size === 1, 'نفس وقت نهاية المرحلة عند الجميع (توقيت الخادم)');
  ok(!!(await citizens[0].act({ type: 'nightPick', target: doctor.id })).error, 'المواطن لا يستطيع تنفيذ مهمة ليلية');
  ok(!!(await citizens[0].act({ type: 'vote', target: doctor.id })).error, 'لا تصويت أثناء الليل');
  ok(!!(await citizens[0].act({ type: 'chat', text: 'مرحبا', channel: 'public' })).error, 'لا محادثة عامة أثناء الليل');
  ok(!!(await mafia[0].act({ type: 'nightPick', target: mafia[1].id })).error, 'المافيا لا تستهدف المافيا');
  ok(!!(await citizens[0].act({ type: 'chat', text: 'x', channel: 'mafia' })).error, 'المواطن لا يكتب في محادثة المافيا');
  // محادثة المافيا
  await mafia[0].act({ type: 'chat', text: 'سر المافيا ١٢٣', channel: 'mafia' });
  await sleep(100);
  ok(mafia[1].view.mafiaChat.some((m) => m.text === 'سر المافيا ١٢٣'), 'المافيا الأخرى تستلم الرسالة');
  ok(bots.every((b) => b.view.me.role === 'mafia' || !JSON.stringify(b.view).includes('سر المافيا')), 'لا أحد غير المافيا يستلم رسالة المافيا');
  // المافيا تختار مواطنًا؛ الطبيب يحميه
  const victim = citizens[0];
  await mafia[0].act({ type: 'nightPick', target: victim.id });
  await sleep(60);
  ok(mafia[1].view.night.teamPicks[mafia[0].id] === victim.id, 'المافيا ترى اختيار زميلها');
  ok(!JSON.stringify(doctor.view).includes(victim.id) || doctor.view.night.myPick === null, 'الطبيب لا يرى اختيار المافيا');
  await mafia[1].act({ type: 'nightPick', target: victim.id });
  await doctor.act({ type: 'nightPick', target: victim.id });
  const dres = await det.act({ type: 'nightPick', target: mafia[0].id });
  ok(!dres.error, 'المحقق يحقق');
  await sleep(60);
  ok(det.view.night.detectiveResult.result === 'mafia', 'نتيجة التحقيق صحيحة وتظهر للمحقق');
  ok(bots.filter((b) => b !== det).every((b) => !b.view.night || !b.view.night.detectiveResult), 'نتيجة التحقيق لا تظهر لغير المحقق');
  ok(!!(await det.act({ type: 'nightPick', target: mafia[1].id })).error, 'المحقق لا يحقق مرتين');
  const seenDone = citizens[1].view.night.done;
  ok(seenDone.mafia && seenDone.doctor && seenDone.detective, 'مؤشرات اكتمال المهام ظاهرة للجميع');
  ok(citizens[1].view.night.myPick === null && !JSON.stringify(citizens[1].view.night).includes(victim.id), 'المواطن لا يرى أي اختيار');

  console.log('\n[4] نتيجة الليل (نجاة بسبب الطبيب)');
  await Promise.all(bots.map((b) => b.waitPhase('nightResult')));
  ok(bots[0].view.lastResult.outcome === 'saved' && bots[0].view.lastResult.id === victim.id, 'الطبيب أنقذ اللاعب المستهدف');
  ok(bots.every((b) => b.view.players.every((p) => p.alive)), 'لا أحد خرج');

  console.log('\n[5] النقاش');
  await Promise.all(bots.map((b) => b.waitPhase('discussion')));
  await bots[2].act({ type: 'chat', text: 'أشك بخالد', channel: 'public' });
  await sleep(80);
  ok(bots.every((b) => b.view.publicChat.some((m) => m.text === 'أشك بخالد')), 'المحادثة العامة تصل للجميع فورًا');
  const a1 = await citizens[0].act({ type: 'endDiscussion' });
  await sleep(50);
  ok(bots[0].view.phase === 'discussion' && bots[0].view.discussion.approvals === 1, 'موافقة واحدة لا تكفي لإنهاء النقاش');
  await citizens[0].act({ type: 'endDiscussion' });
  await sleep(50);
  ok(bots[0].view.phase === 'discussion' && bots[0].view.discussion.approvals === 1, 'نفس اللاعب لا يُحسب مرتين');
  await citizens[1].act({ type: 'endDiscussion' });
  await Promise.all(bots.map((b) => b.waitPhase('voting')));
  ok(true, 'موافقة لاعبين مختلفين تنقل الجميع إلى التصويت');

  console.log('\n[6] التصويت');
  ok(!!(await citizens[0].act({ type: 'vote', target: citizens[0].id })).error, 'لا تصويت للنفس');
  ok(!!(await citizens[0].act({ type: 'chat', text: 'x', channel: 'public' })).error, 'لا محادثة أثناء التصويت');
  // الجميع يصوّت ضد مافيا[0] ما عدا المافيا
  const target = mafia[0];
  for (const b of bots) {
    if (b === target) await b.act({ type: 'vote', target: mafia[1].id });
    else if (b === mafia[1]) await b.act({ type: 'vote', target: citizens[2].id });
    else await b.act({ type: 'vote', target: target.id });
  }
  ok(!!(await citizens[0].act({ type: 'vote', target: mafia[1].id })).error, 'لا يمكن تغيير الصوت بعد التأكيد');
  await Promise.all(bots.map((b) => b.waitPhase('voteResult')));
  const vr = bots[0].view.lastResult;
  ok(vr.outcome === 'eliminated' && vr.id === target.id, 'أعلى الأصوات خرج من اللعبة');
  ok(bots.every((b) => b.view.players.find((p) => p.id === target.id).alive === false), 'الجميع يرى أنه خرج');

  console.log('\n[7] اللاعب الخارج + إعادة الاتصال');
  ok(!!(await target.act({ type: 'nightPick', target: citizens[0].id })).error || target.view.phase !== 'night', 'اللاعب المستبعد لا ينفذ مهام');
  await Promise.all(bots.map((b) => b.waitPhase('night')));
  ok(!!(await target.act({ type: 'nightPick', target: citizens[0].id })).error, 'المافيا المستبعدة لا تستطيع الاستهداف');
  // انقطاع وعودة
  const cit = citizens[3];
  const endsBefore = cit.view.phaseEndsAt;
  cit.disconnect();
  await sleep(150);
  ok(bots[0].view.players.find((p) => p.id === cit.id).connected === false, 'الآخرون يرون أنه منقطع');
  await cit.connect();
  ok(cit.view.me.role === 'citizen' && cit.view.me.role === rolesBefore[cit.id], 'عند العودة نفس الدور (بلا إعادة توزيع)');
  ok(cit.view.phaseEndsAt === endsBefore && cit.view.phase === 'night', 'المؤقت لم يبدأ من جديد عند العودة');

  console.log('\n[8] المافيا الثانية تقتل الطبيب → تعادل العدد → فوز المافيا؟');
  // أحياء الآن: 7. مافيا=1. نكمل جولات حتى الفوز.
  const aliveBots = () => bots.filter((b) => b.view.players.find((p) => p.id === b.id).alive);
  const acted = new Set();
  const t0 = Date.now();
  while (bots[0].view.phase !== 'ended' && Date.now() - t0 < 90000) {
    const ph = bots[0].view.phase, seq = bots[0].view.phaseSeq;
    if (!acted.has(seq)) {
      if (ph === 'night') {
        acted.add(seq);
        const m = mafia[1];
        const targetP = aliveBots().find((b) => b.view.me.role !== 'mafia');
        if (m.view.me.alive && targetP) await m.act({ type: 'nightPick', target: targetP.id });
      } else if (ph === 'discussion') {
        acted.add(seq);
        for (const b of aliveBots().slice(0, 2)) await b.act({ type: 'endDiscussion' });
      } else if (ph === 'voting') {
        acted.add(seq);
        for (const b of aliveBots()) await b.act({ type: 'vote', target: 'skip' });
      }
    }
    await sleep(40);
  }
  await Promise.all(bots.map((b) => b.waitPhase('ended', 20000)));
  const v = bots[0].view;
  ok(v.winner === 'mafia', `انتهت اللعبة بفوز: ${v.winner}`);
  ok(bots.every((b) => b.view.roles && Object.keys(b.view.roles).length === 8), 'الأدوار تكشف بعد النهاية فقط');
  ok(v.log.filter((e) => e.type === 'night').length >= 2, 'سجل الأحداث يحتوي الليالي الفعلية');
  ok(v.log.some((e) => e.type === 'vote' && e.outcome === 'eliminated'), 'السجل يحتوي نتيجة تصويت فعلية');
  const n1 = v.log.find((e) => e.type === 'night');
  ok(n1.doctor === victim.id && n1.outcome === 'saved' && n1.detective.result === 'mafia', 'سجل الليل الأول يطابق ما جرى (حماية + تحقيق)');
  ok(Object.entries(rolesBefore).every(([id, r]) => v.roles[id] === r), 'الأدوار لم تتغير طوال اللعبة');

  console.log('\n[9] لعبة جديدة');
  const pa = await bots[3].act({ type: 'playAgain' });
  ok(!!pa.error, 'غير المنشئ لا يعيد اللعبة');
  await host.act({ type: 'playAgain' });
  await Promise.all(bots.map((b) => b.waitPhase('lobby')));
  ok(bots[0].view.players.length === 8 && bots[0].view.me.role === null, 'العودة للانتظار بنفس الغرفة');

  console.log('\n[10] حالات فوز المواطنين وتعادل التصويت (5 لاعبين)');
  {
    const bs = ['أ1', 'ب2', 'ج3', 'د4', 'هـ5'].map((n) => new Bot(n));
    const h = bs[0]; const r = await h.create(); await h.connect();
    for (const b of bs.slice(1)) { await b.join(r.code); await b.connect(); }
    await h.act({ type: 'start' });
    await Promise.all(bs.map((b) => b.waitPhase('night')));
    const mf = bs.find((b) => b.view.me.role === 'mafia');
    const others = bs.filter((b) => b !== mf);
    await mf.act({ type: 'nightPick', target: others[0].id });
    await Promise.all(bs.map((b) => b.waitPhase('nightResult')));
    await Promise.all(bs.map((b) => b.waitPhase('discussion')));
    await Promise.all(bs.map((b) => b.waitPhase('voting')));
    const alive = bs.filter((b) => b.view.players.find((p) => p.id === b.id).alive);
    // تعادل: 4 أحياء - صوتان لكل من مافيا وآخر
    const mf2 = alive.find((b) => b === mf);
    const x = alive.find((b) => b !== mf && b.view.me.role !== 'mafia');
    const rest = alive.filter((b) => b !== mf2 && b !== x);
    await mf2.act({ type: 'vote', target: x.id });
    await rest[0].act({ type: 'vote', target: x.id });
    await x.act({ type: 'vote', target: mf2.id });
    await rest[1].act({ type: 'vote', target: mf2.id });
    await Promise.all(bs.map((b) => b.waitPhase('voteResult')));
    ok(bs[0].view.lastResult.outcome === 'tie', 'التعادل لا يستبعد أحدًا');
    await Promise.all(bs.map((b) => b.waitPhase('night')));
    // ليلة 2: لا أحد يفعل شيئًا
    await Promise.all(bs.map((b) => b.waitPhase('nightResult')));
    ok(bs[0].view.lastResult.outcome === 'none', 'ليلة بدون اختيار لا تُخرج أحدًا');
    await Promise.all(bs.map((b) => b.waitPhase('discussion')));
    await Promise.all(bs.map((b) => b.waitPhase('voting')));
    for (const b of alive) await b.act({ type: 'vote', target: b === mf2 ? x.id : mf2.id });
    await Promise.all(bs.map((b) => b.waitPhase('voteResult')));
    ok(bs[0].view.lastResult.id === mf2.id, 'المافيا استبعدت بالتصويت');
    await Promise.all(bs.map((b) => b.waitPhase('ended', 10000)));
    ok(bs[0].view.winner === 'citizens', 'فاز المواطنون عند استبعاد كل المافيا');
    // لا أحد صوّت
  }

  console.log(`\nالنتيجة: ${pass} نجح، ${failN} فشل`);
  process.exit(failN ? 1 : 0);
})().catch((e) => { console.error('TEST CRASH', e); process.exit(2); });
