import { DurableObject } from 'cloudflare:workers';

// Nur diese App darf den Dienst nutzen, und nur echte Push-Dienste werden angesprochen
const APP = 'https://albo62.github.io', KONTAKT = APP + '/dreiuebungen/';
const PUSH = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
const TAG = 864e5, MAX_GERAETE = 1000, MAX_TERMINE = 64;

const te = new TextEncoder();
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const roh = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const zusammen = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length } return o };
const EC = { name: 'ECDH', namedCurve: 'P-256' }, SIG = { name: 'ECDSA', namedCurve: 'P-256' };

const hkdf = async (salt, ikm, info, len) => {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
};

/** Verschlüsselt nach RFC 8291 (aes128gcm). Nur das Gerät kann den Text lesen. */
export async function verschluesseln(text, p256dh, auth) {
  const ua = roh(p256dh), paar = await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', paar.publicKey));
  const geheim = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', ua, EC, false, []) }, paar.privateKey, 256));
  const ikm = await hkdf(roh(auth), geheim, zusammen(te.encode('WebPush: info\0'), ua, as), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const iv = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const k = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, zusammen(te.encode(text), new Uint8Array([2]))));
  return zusammen(salt, new Uint8Array([0, 0, 16, 0, as.length]), as, c);
}

/** Absendernachweis nach RFC 8292 (VAPID) */
export async function ausweis(endpoint, schluessel) {
  const k = await crypto.subtle.importKey('jwk', schluessel.privat, SIG, false, ['sign']);
  const t = b64(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))) + '.' + b64(te.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: KONTAKT })));
  return `vapid t=${t}.${b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, te.encode(t)))}, k=${schluessel.offen}`;
}

// Format „Declarative Web Push“: Das iPhone zeigt die Mitteilung auch ohne Service Worker an
const nachricht = x => JSON.stringify({ web_push: 8030, notification: { title: x.a, body: x.b, lang: 'de', tag: 'training', navigate: KONTAKT, silent: false, app_badge: '1' } });

export class Post extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS abo(id TEXT PRIMARY KEY, sub TEXT NOT NULL, liste TEXT NOT NULL, n INTEGER NOT NULL, f INTEGER NOT NULL DEFAULT 0)');
  }
  async schluessel() {
    return this.ctx.blockConcurrencyWhile(async () => {
      let s = await this.ctx.storage.get('vapid');
      if (!s) {
        const p = await crypto.subtle.generateKey(SIG, true, ['sign', 'verify']);
        s = { offen: b64(await crypto.subtle.exportKey('raw', p.publicKey)), privat: await crypto.subtle.exportKey('jwk', p.privateKey) };
        await this.ctx.storage.put('vapid', s);
      }
      return s;
    });
  }
  async offen() { return (await this.schluessel()).offen }
  async wecker() {
    const [r] = this.sql.exec('SELECT MIN(n) AS n FROM abo').toArray();
    if (r?.n) await this.ctx.storage.setAlarm(Math.max(r.n, Date.now() + 500)); else await this.ctx.storage.deleteAlarm();
  }
  async sichern(id, sub, liste) {
    if (!liste.length) return this.loeschen(id);
    const neu = !this.sql.exec('SELECT 1 FROM abo WHERE id=?', id).toArray().length;
    if (neu && this.sql.exec('SELECT COUNT(*) AS c FROM abo').one().c >= MAX_GERAETE) return false;
    this.sql.exec('INSERT OR REPLACE INTO abo(id,sub,liste,n,f) VALUES(?,?,?,?,0)', id, JSON.stringify(sub), JSON.stringify(liste), liste[0].t);
    await this.wecker();
    return true;
  }
  async loeschen(id) { this.sql.exec('DELETE FROM abo WHERE id=?', id); await this.wecker(); return true }
  async probe(id) {
    const [r] = this.sql.exec('SELECT * FROM abo WHERE id=?', id).toArray();
    if (!r) return 404;
    return this.senden(JSON.parse(r.sub), { a: 'Mitteilungen sind an', b: 'So meldet sich die App, wenn ein Training ansteht.' });
  }
  async senden(sub, x) {
    try {
      const a = await fetch(sub.endpoint, { method: 'POST', signal: AbortSignal.timeout(15000), headers: { TTL: '43200', Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: await ausweis(sub.endpoint, await this.schluessel()) }, body: await verschluesseln(nachricht(x), sub.keys.p256dh, sub.keys.auth) });
      return a.status;
    } catch { return 503 }
  }
  async alarm() {
    const jetzt = Date.now();
    for (const r of this.sql.exec('SELECT * FROM abo WHERE n<=? ORDER BY n LIMIT 40', jetzt).toArray()) {
      const l = JSON.parse(r.liste), faellig = l.filter(x => x.t <= jetzt), x = faellig[faellig.length - 1];
      // Mehr als drei Stunden zu spät: nicht mehr stören
      const s = x && jetzt - x.t < 108e5 ? await this.senden(JSON.parse(r.sub), x) : 201;
      // Hat die App die Liste während des Versands erneuert, gilt die neue
      const [n] = this.sql.exec('SELECT liste FROM abo WHERE id=?', r.id).toArray();
      if (!n || n.liste !== r.liste) continue;
      const rest = l.filter(x => x.t > jetzt);
      if (s === 404 || s === 410) this.sql.exec('DELETE FROM abo WHERE id=?', r.id);
      else if ((s === 429 || s >= 500) && r.f < 4) this.sql.exec('UPDATE abo SET n=?, f=f+1 WHERE id=?', jetzt + 6e4 * 3 ** r.f, r.id);
      else if (!rest.length) this.sql.exec('DELETE FROM abo WHERE id=?', r.id);
      else this.sql.exec('UPDATE abo SET liste=?, n=?, f=0 WHERE id=?', JSON.stringify(rest), rest[0].t, r.id);
    }
    await this.wecker();
  }
}

const text = (x, n) => typeof x === 'string' && x.length > 0 && x.length <= n;
const pruefSub = (s, lokal) => {
  if (!s || !text(s.endpoint, 1000) || !/^[\w-]{80,100}$/.test(s.keys?.p256dh) || !/^[\w-]{16,40}$/.test(s.keys?.auth)) return null;
  let u; try { u = new URL(s.endpoint) } catch { return null }
  if (!(u.protocol === 'https:' && !u.port && PUSH.test(u.hostname)) && !(lokal && u.hostname === '127.0.0.1')) return null;
  return { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } };
};

export default {
  async fetch(req, env) {
    // TEST wird nur beim lokalen Prüfen gesetzt
    const o = req.headers.get('Origin'), lokal = env.TEST === '1', darf = o === APP || lokal && !!o;
    const kopf = { 'Access-Control-Allow-Origin': darf ? o : APP, 'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin', 'Cache-Control': 'no-store' };
    const antwort = (s, t = '') => new Response(s === 204 ? null : t, { status: s, headers: kopf });
    const p = new URL(req.url).pathname;
    if (req.method === 'GET' && p === '/') return antwort(200, 'Mitteilungen für „Drei Übungen“ laufen.');
    if (req.method === 'OPTIONS') return antwort(204);
    if (!darf) return antwort(403);
    const post = env.POST.get(env.POST.idFromName('post'));
    if (req.method === 'GET' && p === '/schluessel') return antwort(200, await post.offen());
    if (+req.headers.get('Content-Length') > 20000) return antwort(413);
    let d; try { const t = await req.text(); if (t.length > 20000) return antwort(413); d = JSON.parse(t) } catch { return antwort(400) }
    const sub = pruefSub(d?.sub, lokal); if (!sub) return antwort(400);
    const id = b64(await crypto.subtle.digest('SHA-256', te.encode(sub.endpoint)));
    if (req.method === 'DELETE' && p === '/abo') { await post.loeschen(id); return antwort(204) }
    if (req.method === 'POST' && p === '/probe') { const s = await post.probe(id); return antwort(s >= 200 && s < 300 ? 204 : 502, String(s)) }
    if (req.method === 'PUT' && p === '/abo') {
      const jetzt = Date.now();
      if (!Array.isArray(d.liste) || d.liste.length > MAX_TERMINE || !d.liste.every(x => Number.isInteger(x?.t) && x.t < jetzt + 100 * TAG && text(x.a, 80) && text(x.b, 160))) return antwort(400);
      const l = d.liste.filter(x => x.t > jetzt).map(({ t, a, b }) => ({ t, a, b })).sort((x, y) => x.t - y.t);
      return antwort(await post.sichern(id, sub, l) ? 204 : 507);
    }
    return antwort(404);
  }
};
