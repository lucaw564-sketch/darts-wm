// Supabase Edge Function "push": verschickt Benachrichtigungen (Web Push, RFC 8291/8292).
// Sie speichert nichts. Empfänger, Text und Schlüssel bekommt sie bei jedem Aufruf von der Datenbank.
// Prüfsumme des Zugangsschlüssels. Den Schlüssel selbst kennt nur die Datenbank (tipp.einstellung, push_zugang).
const ZUGANG = 'fea8d8598ec049572a3f8b724ccd2174995e4d81d851705b966bc1ce34a59688';
const enc = new TextEncoder();
const b64 = u => btoa(String.fromCharCode(...new Uint8Array(u))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const un64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const ABSENDER = 'https://lucaw564-sketch.github.io/darts-wm/';
// Nur die Push-Dienste der Browserhersteller, damit niemand die Funktion für andere Adressen benutzt
const ERLAUBT = /^https:\/\/(fcm\.googleapis\.com|web\.push\.apple\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)\//;

export async function neueSchluessel() {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { oeffentlich: b64(await crypto.subtle.exportKey('raw', k.publicKey)), privat: (await crypto.subtle.exportKey('jwk', k.privateKey)).d };
}

async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}

export async function verschluesseln(text, p256dh, auth) {
  const ua = un64(p256dh), salt = crypto.getRandomValues(new Uint8Array(16));
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const ikm = await hkdf(un64(auth), secret, cat(enc.encode('WebPush: info\0'), ua, as), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, as.length]), as, body);
}

export async function ausweis(endpoint, s, jetzt = Date.now()) {
  const pub = un64(s.oeffentlich);
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: b64(pub.slice(1, 33)), y: b64(pub.slice(33)), d: s.privat },
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const t = b64(enc.encode('{"typ":"JWT","alg":"ES256"}')) + '.' +
    b64(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(jetzt / 1000) + 43200, sub: ABSENDER })));
  return `vapid t=${t}.${b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(t)))}, k=${s.oeffentlich}`;
}

async function senden(m, s) {
  if (!ERLAUBT.test(m.endpoint)) return { id: m.id, art: m.art, status: 400 };
  try {
    const r = await fetch(m.endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Authorization: await ausweis(m.endpoint, s), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '3600', Urgency: 'high' },
      body: await verschluesseln(JSON.stringify({ titel: m.titel, text: m.text, tag: m.art }), m.p256dh, m.auth)
    });
    await r.body?.cancel();
    return { id: m.id, art: m.art, status: r.status };
  } catch (e) { return { id: m.id, art: m.art, status: 0, grund: String(e).slice(0, 120) }; }
}

const hex = u => [...new Uint8Array(u)].map(b => b.toString(16).padStart(2, '0')).join('');
export async function bearbeiten(req, zugang = ZUGANG) {
  const antwort = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  if (hex(await crypto.subtle.digest('SHA-256', enc.encode(req.headers.get('x-zugang') || ''))) !== zugang) return antwort({ fehler: 'kein Zugang' }, 401);
  try {
    const j = await req.json();
    if (j.aktion === 'schluessel') return antwort(await neueSchluessel());
    if (j.aktion === 'senden' && Array.isArray(j.nachrichten) && j.nachrichten.length <= 50)
      return antwort({ ergebnis: await Promise.all(j.nachrichten.map(m => senden(m, j.schluessel))) });
  } catch { /* unten */ }
  return antwort({ fehler: 'ungültig' }, 400);
}

if (globalThis.Deno?.serve) Deno.serve(req => bearbeiten(req));
