'use strict';
/**
 * اختبار متصفح حقيقي: Chrome بدون واجهة يلعب كلاعب حقيقي عبر الواجهة نفسها،
 * مع 4 لاعبين آليين على أجهزة منفصلة. يلتقط صورًا لكل مرحلة ويسجّل أي أخطاء JavaScript.
 * التشغيل: node test/browser-e2e.js   (يتطلب google-chrome)
 */
process.env.TIME_SCALE = process.env.TIME_SCALE || '0.5';
process.env.PORT = '0';
const http = require('http');
const fs = require('fs');
const { spawn } = require('child_process');
const { server } = require('../server.js');

const OUT = process.env.SHOTS || '/tmp/shots';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let base;
const post = (path, body) => new Promise((resolve) => {
  const d = JSON.stringify(body);
  const rq = http.request(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(d) } }, (res) => { let s = ''; res.on('data', (c) => (s += c)); res.on('end', () => resolve(JSON.parse(s))); });
  rq.end(d);
});
class Bot {
  constructor(n) { this.name = n; this.view = null; }
  async join(code) { Object.assign(this, await post('/api/join', { code, name: this.name, gender: Math.random() < .5 ? 'm' : 'f', look: Math.floor(Math.random() * 4) })); }
  connect() { http.get(`${base}/events?code=${this.code}&token=${this.token}`, (res) => { let b = ''; res.on('data', (c) => { b += c; let i; while ((i = b.indexOf('\n\n')) >= 0) { const ch = b.slice(0, i); b = b.slice(i + 2); if (ch.startsWith('data: ')) this.view = JSON.parse(ch.slice(6)); } }); }); }
  act(o) { return post('/api/action', { code: this.code, token: this.token, ...o }); }
}

(async () => {
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  const chrome = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=9333', '--window-size=430,900', '--user-data-dir=/tmp/chrome-e2e', 'about:blank'], { stdio: 'ignore' });
  await sleep(2500);
  const targets = await new Promise((resolve) => http.get('http://127.0.0.1:9333/json', (r) => { let s = ''; r.on('data', (c) => (s += c)); r.on('end', () => resolve(JSON.parse(s))); }));
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const pending = new Map(); const errors = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
    else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception ? d.params.exceptionDetails.exception.description : d.params.exceptionDetails.text);
  };
  const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) errors.push('EVAL: ' + r.result.exceptionDetails.text + ' ' + expr.slice(0, 60)); return r.result.result && r.result.result.value; };
  let shotN = 0;
  const shot = async (name) => { const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${OUT}/${String(++shotN).padStart(2, '0')}_${name}.png`, Buffer.from(r.result.data, 'base64')); };
  await cdp('Runtime.enable'); await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 430, height: 900, deviceScaleFactor: 1, mobile: true });
  await cdp('Page.navigate', { url: base + '/' });
  await sleep(1200);

  // الصفحة الرئيسية: اختيار الجنس والاسم وإنشاء غرفة
  await ev(`document.querySelector('.pcard').click()`);
  await ev(`(()=>{const i=document.querySelector('input.input');i.value='المتصفح';})()`);
  await shot('home');
  await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('إنشاء غرفة')).click()`);
  await sleep(300); await shot('pick-character');
  await ev(`document.querySelectorAll('.pcard')[2].click()`);
  await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('تأكيد ودخول')).click()`);
  await sleep(800);
  const code = await ev(`document.querySelector('.codebox .code').textContent`);
  console.log('Room code from UI:', code);
  const bots = ['ليلى', 'عمر', 'جود', 'زياد'].map((n) => new Bot(n));
  for (const b of bots) { await b.join(code); b.connect(); await sleep(150); }
  await sleep(500);
  await shot('lobby-5-players');
  console.log('Players visible in UI:', await ev(`document.querySelectorAll('.prow').length`));

  await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('بدء اللعبة')).click()`);
  const phaseOf = () => ev(`S.view && S.view.phase`);
  let last = '', rounds = 0, tries = 0;
  const seen = new Set();
  while (tries++ < 900) {
    await sleep(120);
    const ph = await phaseOf();
    const seq = await ev(`S.view && S.view.phaseSeq`);
    const key = ph + ':' + seq;
    if (key === last) continue;
    last = key;
    if (ph === 'roles') {
      await sleep(2800); // بعد مرحلة الظرف
      await shot('role-card');
      await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('فهمت'))?.click()`);
    }
    if (ph === 'night') {
      const role = await ev(`S.view.me.role`);
      console.log('Browser role:', role, 'alive:', await ev('S.view.me.alive'));
      // اللاعبون الآليون ينفذون مهامهم
      for (const b of bots) {
        const v = b.view; if (!v || !v.me.alive) continue;
        const alive = v.players.filter((p) => p.alive);
        let t;
        if (v.me.role === 'mafia') { t = alive.find((p) => p.id !== v.me.id && !(v.mafiaMates || []).includes(p.id)); await b.act({ type: 'chat', channel: 'mafia', text: 'نبدأ بهذا الهدف' }); }
        else if (v.me.role === 'doctor') t = alive[Math.floor(Math.random() * alive.length)];
        else if (v.me.role === 'detective') t = alive.find((p) => p.id !== v.me.id);
        if (t) await b.act({ type: 'nightPick', target: t.id });
      }
      await sleep(400);
      if (['mafia', 'doctor', 'detective'].includes(role)) {
        if (role === 'mafia') await ev(`(()=>{const i=document.querySelector('.chat input');i.value='أرسل من المتصفح';document.querySelector('.chat form').requestSubmit();})()`);
        await ev(`document.querySelector('.tbtn:not([disabled])')?.click()`);
        await sleep(400);
      }
      await shot('night-' + role);
    }
    if (ph === 'nightResult') { await sleep(300); await shot('night-result'); }
    if (ph === 'discussion') {
      for (const b of bots) if (b.view && b.view.me.alive) await b.act({ type: 'chat', channel: 'public', text: 'أنا بريء، دعونا نفكر بهدوء!' });
      await sleep(300);
      await ev(`(()=>{const i=document.querySelector('.chat input');if(i&&!i.disabled){i.value='مرحبا من المتصفح 👋';document.querySelector('.chat form').requestSubmit();}})()`);
      await sleep(300); await shot('discussion');
      // الإنهاء المبكر: المتصفح + لاعب آلي
      await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('إنهاء النقاش'))?.click()`);
      const b0 = bots.find((b) => b.view && b.view.me.alive); if (b0) await b0.act({ type: 'endDiscussion' });
    }
    if (ph === 'voting') {
      await sleep(300);
      await shot('voting');
      const target = await ev(`S.view.players.filter(p=>p.alive&&p.id!==S.view.me.id).length`);
      // الآليون يصوتون لاعبًا عشوائيًا
      for (const b of bots) {
        const v = b.view; if (!v || !v.me.alive) continue;
        const c = v.players.filter((p) => p.alive && p.id !== v.me.id);
        await b.act({ type: 'vote', target: c[0].id });
      }
      await ev(`document.querySelector('.tbtn:not([disabled])')?.click()`);
      await sleep(150);
      await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('تأكيد التصويت'))?.click()`);
    }
    if (ph === 'voteResult') { await sleep(300); await shot('vote-result'); }
    if (ph === 'ended') {
      await sleep(500);
      await shot('victory');
      await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('ملخص المباراة')).click()`);
      await sleep(300); await shot('summary');
      await ev(`window.scrollTo(0,document.body.scrollHeight)`); await sleep(150); await shot('summary-bottom');
      await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('كشف جميع الأدوار')).click()`);
      await sleep(300); await shot('reveal-roles');
      break;
    }
  }
  console.log('Final phase:', await phaseOf());
  // اختبار الرجوع بعد تحديث الصفحة
  await cdp('Page.reload'); await sleep(1500);
  console.log('DBG', await ev(`JSON.stringify([localStorage.getItem('mafia.session'), S.session, S.es && S.es.readyState, document.querySelector('#toasts').textContent])`));
  console.log('After reload phase restored:', await phaseOf(), '| role kept:', await ev(`S.view && S.view.me.role`));
  await shot('after-reload');
  console.log('JS errors:', errors.length ? errors : 'none');
  ws.close(); chrome.kill(); server.close();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error('E2E CRASH', e); process.exit(2); });
