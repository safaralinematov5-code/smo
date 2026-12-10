'use strict';
/*
 * SMO Coin — bot serveri (Node.js 18+, hech qanday paket o'rnatish shart emas)
 *
 * Nima qiladi:
 *   1) Telegram initData imzosini tekshiradi (kim so'rov yuborayotganini ishonchli biladi)
 *   2) Majburiy obuna: getChatMember orqali kanallarga obunani HAQIQATAN tekshiradi
 *   3) Reklama: soniya va kunlik limitni serverda tekshiradi, mukofotni faqat serverda beradi
 *   4) Adsgram server-to-server tasdig'i (ixtiyoriy)
 *   5) Admin: statistika va kanal/reklama ro'yxatini saqlash (faqat ADMIN_TG_ID uchun)
 *
 * Ishga tushirish:
 *   BOT_TOKEN=123:ABC ADMIN_TG_ID=123456789 node server.js
 */
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const BOT_TOKEN = process.env.BOT_TOKEN || '';
const PORT = +process.env.PORT || 3000;
const ORIGIN = process.env.ALLOWED_ORIGIN || '*';            // masalan https://sizning-domen.uz
const TG_API = process.env.TG_API || 'https://api.telegram.org';
const ADMIN_TG_ID = +process.env.ADMIN_TG_ID || 0;
const ADSGRAM_SECRET = process.env.ADSGRAM_SECRET || '';
const ADSGRAM_REQUIRE = process.env.ADSGRAM_REQUIRE === '1';  // blockId li reklamada Adsgram tasdig'i shart
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'db.json');
const TZ = 5 * 3600 * 1000;                                   // Toshkent UTC+5

if (!BOT_TOKEN) { console.error('BOT_TOKEN yozilmagan'); process.exit(1); }

const readJson = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8'));
let CHANNELS = readJson('channels.json');   // [{id,title,handle,url,chat}]
let ADS = readJson('ads.json');             // [{id,title,reward,sec,limit,url,block}]

/* ---------- ADMIN SOZLAMALARI (hamma telefonga tarqaladi) ---------- */
const CONFIG_FILE = process.env.CONFIG_FILE || path.join(__dirname, 'config.json');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const PUBLIC_KEYS = ['sub', 'tasks', 'auction', 'chest', 'pack', 'skin', 'card', 'bot', 'app', 'ref', 'notice'];
let cfg = { rev: 1, data: {}, images: {} };
try { cfg = Object.assign(cfg, JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))); } catch (e) { /* birinchi ishga tushish */ }
function saveCfg() { cfg.rev++; fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg)); }
// kanallar va reklamalar admin paneldagi ro'yxatdan olinadi (bo'lmasa channels.json / ads.json)
function syncFromCfg() {
  if (Array.isArray(cfg.data.sub)) CHANNELS = cfg.data.sub.filter((o) => o && o.id && o.handle)
    .map((o) => ({ id: String(o.id), title: o.title, handle: o.handle, url: o.url, chat: String(o.handle).trim() }));
  if (Array.isArray(cfg.data.tasks)) ADS = cfg.data.tasks.filter((o) => o && o.type === 'ads' && o.id)
    .map((o) => ({ id: String(o.id), title: o.title, reward: Math.max(0, +o.reward || 0), sec: Math.max(5, +o.sec || 15), limit: Math.max(1, +o.limit || 10), url: o.url || '', block: o.block || '' }));
}
syncFromCfg();
const MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

/* ---------- oddiy fayl bazasi (keyin PostgreSQL/SQLite ga almashtirsa bo'ladi) ---------- */
let db = { users: {}, sessions: {}, adsgram: {} };
try { db = Object.assign(db, JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))); } catch (e) { /* birinchi ishga tushish */ }
let saveT = null;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => fs.writeFile(DB_FILE, JSON.stringify(db), () => {}), 300);
}
const dayKey = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
function getUser(tg) {
  const id = String(tg.id);
  const u = db.users[id] || (db.users[id] = { balance: 0, joined: Date.now(), ad: { day: dayKey(), n: {} } });
  u.name = ((tg.first_name || '') + ' ' + (tg.last_name || '')).trim();
  u.username = tg.username || '';
  u.seen = Date.now();
  if (u.ad.day !== dayKey()) u.ad = { day: dayKey(), n: {} };
  return u;
}

/* ---------- Telegram initData tekshiruvi ---------- */
function verifyInitData(initData) {
  if (!initData || typeof initData !== 'string' || initData.length > 4096) return null;
  const p = new URLSearchParams(initData);
  const hash = p.get('hash');
  if (!hash) return null;
  p.delete('hash');
  const check = [...p.entries()].map(([k, v]) => k + '=' + v).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const calc = crypto.createHmac('sha256', secret).update(check).digest('hex');
  const a = Buffer.from(calc, 'hex'), b = Buffer.from(hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const age = Date.now() / 1000 - (+p.get('auth_date') || 0);
  if (age > 86400) return null;                               // 24 soatdan eski bo'lsa rad
  try { const u = JSON.parse(p.get('user')); return u && u.id ? u : null; } catch (e) { return null; }
}

/* ---------- Majburiy obuna ---------- */
const memCache = new Map();                                    // "chat:uid" -> {t, ok}
async function isMember(chat, uid) {
  const key = chat + ':' + uid, c = memCache.get(key);
  if (c && Date.now() - c.t < 20000) return c.ok;
  const url = `${TG_API}/bot${BOT_TOKEN}/getChatMember?chat_id=${encodeURIComponent(chat)}&user_id=${uid}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || 'getChatMember xato');   // bot kanalda admin emas va hokazo
  const st = j.result.status;
  const ok = st === 'creator' || st === 'administrator' || st === 'member' || (st === 'restricted' && j.result.is_member === true);
  memCache.set(key, { t: Date.now(), ok });
  return ok;
}
async function subStatus(uid) {
  const done = [];
  for (const ch of CHANNELS) {
    if (!ch.chat) continue;
    if (await isMember(ch.chat, uid)) done.push(ch.id);
  }
  return { done, all: CHANNELS.filter((c) => c.chat).every((c) => done.includes(c.id)) };
}

/* ---------- yordamchilar ---------- */
const rate = new Map();                                        // uid -> [vaqtlar]
function limited(uid) {
  const now = Date.now(), a = (rate.get(uid) || []).filter((t) => now - t < 10000);
  a.push(now); rate.set(uid, a);
  return a.length > 30;
}
function send(res, code, obj) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': ORIGIN,
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  });
  res.end(JSON.stringify(obj));
}
function readBody(req, max) {
  return new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => { d += c; if (d.length > (max || 200000)) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(d || '{}')); } catch (e) { resolve({}); } });
  });
}
const pubChannels = () => CHANNELS.map(({ id, title, handle, url, icon }) => ({ id, title, handle, url, icon }));
const pubTasks = () => ADS.map(({ id, title, reward, sec, limit, url, block }) => ({ id, title, reward, sec, limit, url, block }));

/* ---------- API ---------- */
async function handle(req, res) {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') return send(res, 204, {});

  // ilovaning o'zi (index.html) shu serverdan ochiladi: bitta manzil hammasiga yetadi
  if (req.method === 'GET' && (u.pathname === '/' || u.pathname === '/index.html')) {
    const f = path.join(__dirname, 'index.html');
    if (!fs.existsSync(f)) return send(res, 404, { error: 'index.html topilmadi' });
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    return fs.createReadStream(f).pipe(res);
  }
  if (req.method === 'GET' && u.pathname === '/health') return send(res, 200, { ok: true });
  // ochiq ro'yxatlar
  if (req.method === 'GET' && u.pathname === '/api/config') {
    if (+u.searchParams.get('rev') === cfg.rev) return send(res, 200, { rev: cfg.rev, same: true });
    return send(res, 200, { rev: cfg.rev, data: cfg.data, images: cfg.images });
  }
  if (req.method === 'GET' && u.pathname.startsWith('/img/')) {
    const name = path.basename(u.pathname), ext = name.split('.').pop(), f = path.join(UPLOAD_DIR, name);
    if (!/^[A-Za-z0-9_]{1,60}\.(png|jpg|webp|gif)$/.test(name) || !fs.existsSync(f)) return send(res, 404, { error: 'topilmadi' });
    res.writeHead(200, { 'Content-Type': MIME[ext], 'Cache-Control': 'public, max-age=31536000', 'Access-Control-Allow-Origin': ORIGIN });
    return fs.createReadStream(f).pipe(res);
  }
  if (req.method === 'GET' && u.pathname === '/api/channels') return send(res, 200, { channels: pubChannels() });
  if (req.method === 'GET' && u.pathname === '/api/tasks') return send(res, 200, { tasks: pubTasks() });

  // Adsgram server-to-server tasdig'i: Adsgram kabinetida Reward URL ga shuni yozing:
  //   https://SIZNING-DOMEN/adsgram/reward?userid=[userId]&secret=SIZNING_MAXFIY_SOZ
  // (parametr nomlarini Adsgram hujjatidan tekshirib oling)
  if (req.method === 'GET' && u.pathname === '/adsgram/reward') {
    if (ADSGRAM_SECRET && u.searchParams.get('secret') !== ADSGRAM_SECRET) return send(res, 403, { error: 'secret' });
    const uid = u.searchParams.get('userid');
    if (uid) { db.adsgram[uid] = Date.now(); save(); }
    return send(res, 200, { ok: true });
  }

  if (req.method !== 'POST') return send(res, 404, { error: 'topilmadi' });
  const body = await readBody(req, u.pathname === '/api/admin/image' ? 8000000 : u.pathname === '/api/admin/config' ? 1500000 : 200000);
  const tg = verifyInitData(body.initData);
  if (!tg) return send(res, 401, { error: 'Telegram orqali kiring' });
  if (limited(tg.id)) return send(res, 429, { error: "Juda tez-tez so'rov" });
  const user = getUser(tg);
  const isAdmin = ADMIN_TG_ID && tg.id === ADMIN_TG_ID;

  if (u.pathname === '/api/check-sub') {
    try { return send(res, 200, await subStatus(tg.id)); }
    catch (e) { return send(res, 502, { done: [], all: false, error: "Obunani tekshirib bo'lmadi: " + e.message }); }
  }

  if (u.pathname === '/api/ad/start') {
    const t = ADS.find((x) => x.id === body.taskId);
    if (!t) return send(res, 200, { ok: false, error: 'Vazifa topilmadi' });
    try { if (!(await subStatus(tg.id)).all) return send(res, 200, { ok: false, error: "Avval kanallarga obuna bo'ling" }); }
    catch (e) { return send(res, 200, { ok: false, error: "Obunani tekshirib bo'lmadi" }); }
    if ((user.ad.n[t.id] || 0) >= (t.limit || 10)) return send(res, 200, { ok: false, error: 'Bugungi limit tugadi' });
    db.sessions[tg.id + ':' + t.id] = { at: Date.now() };
    save();
    return send(res, 200, { ok: true, sec: t.sec });
  }

  if (u.pathname === '/api/ad/claim') {
    const t = ADS.find((x) => x.id === body.taskId), key = tg.id + ':' + body.taskId, ses = db.sessions[key];
    if (!t || !ses) return send(res, 200, { ok: false, error: 'Reklama boshlanmagan' });
    const el = Date.now() - ses.at;
    if (el < t.sec * 1000 - 500) return send(res, 200, { ok: false, error: 'Reklama hali tugamadi' });
    if (el > 15 * 60 * 1000) { delete db.sessions[key]; return send(res, 200, { ok: false, error: 'Vaqt tugagan, qayta boshlang' }); }
    if (t.block && ADSGRAM_REQUIRE && !(db.adsgram[tg.id] >= ses.at)) return send(res, 200, { ok: false, error: 'Reklama tasdiqlanmadi' });
    if ((user.ad.n[t.id] || 0) >= (t.limit || 10)) return send(res, 200, { ok: false, error: 'Bugungi limit tugadi' });
    delete db.sessions[key];                                   // bitta sessiya = bitta mukofot
    user.ad.n[t.id] = (user.ad.n[t.id] || 0) + 1;
    user.balance += t.reward;
    save();
    return send(res, 200, { ok: true, reward: t.reward, balance: user.balance });
  }

  /* ----- admin ----- */
  if (u.pathname.startsWith('/api/admin/')) {
    if (!isAdmin) return send(res, 403, { error: 'Faqat admin' });
    if (u.pathname === '/api/admin/stats') {
      const all = Object.entries(db.users), now = Date.now();
      const users = all.sort((a, b) => b[1].seen - a[1].seen).slice(0, 200)
        .map(([id, x]) => ({ id, name: x.name + (x.username ? ' @' + x.username : ''), coins: x.balance, online: now - x.seen < 300000 }));
      return send(res, 200, { online: all.filter(([, x]) => now - x.seen < 300000).length, total: all.length, income: 0, users });
    }
    if (u.pathname === '/api/admin/config') {
      if (!PUBLIC_KEYS.includes(body.key)) return send(res, 400, { error: 'Noto\'g\'ri kalit' });
      if (body.key === 'notice' || body.key === 'card' || ['bot', 'app', 'ref'].includes(body.key)) cfg.data[body.key] = body.value;
      else if (Array.isArray(body.value)) cfg.data[body.key] = body.value;
      else return send(res, 400, { error: "Ro'yxat bo'lishi kerak" });
      saveCfg(); syncFromCfg();
      return send(res, 200, { ok: true, rev: cfg.rev });
    }
    if (u.pathname === '/api/admin/image') {
      const key = String(body.key || '');
      if (!/^[A-Za-z0-9_]{1,50}$/.test(key)) return send(res, 400, { error: 'Noto\'g\'ri kalit' });
      if (body.remove) {
        const old = cfg.images[key]; if (old) { try { fs.unlinkSync(path.join(UPLOAD_DIR, old.split('?')[0].split('/').pop())); } catch (e) {} }
        delete cfg.images[key]; saveCfg(); return send(res, 200, { ok: true, rev: cfg.rev });
      }
      const m = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(String(body.data || ''));
      if (!m) return send(res, 400, { error: 'Rasm formati noto\'g\'ri' });
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > 5 * 1024 * 1024) return send(res, 400, { error: 'Rasm 5 MB dan katta' });
      const ext = m[1] === 'jpeg' ? 'jpg' : m[1], file = key + '.' + ext;
      const old = cfg.images[key]; if (old) { const of = old.split('?')[0].split('/').pop(); if (of !== file) { try { fs.unlinkSync(path.join(UPLOAD_DIR, of)); } catch (e) {} } }
      fs.writeFileSync(path.join(UPLOAD_DIR, file), buf);
      cfg.images[key] = '/img/' + file + '?v=' + Date.now();
      saveCfg();
      return send(res, 200, { ok: true, rev: cfg.rev, url: cfg.images[key] });
    }
    if (u.pathname === '/api/admin/save') {
      if (Array.isArray(body.channels)) { CHANNELS = body.channels; fs.writeFileSync(path.join(__dirname, 'channels.json'), JSON.stringify(CHANNELS, null, 2)); }
      if (Array.isArray(body.ads)) { ADS = body.ads; fs.writeFileSync(path.join(__dirname, 'ads.json'), JSON.stringify(ADS, null, 2)); }
      return send(res, 200, { ok: true });
    }
  }
  return send(res, 404, { error: 'topilmadi' });
}

http.createServer((req, res) => {
  handle(req, res).catch((e) => { console.error(e); send(res, 500, { error: 'Server xatosi' }); });
}).listen(PORT, () => console.log('SMO Coin server: port ' + PORT));
