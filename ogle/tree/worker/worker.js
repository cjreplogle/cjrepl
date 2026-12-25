// Cloudflare Worker: password check for cjre.pl/ogle/tree
// The page in this repo is encrypted. This Worker returns its key for the right password.
// Secrets, both set by setup.mjs: TREE_PASSWORD, TREE_KEY.
// POST { password } → { key } | 401 wrong password | 429 too many wrong guesses

import { DurableObject } from 'cloudflare:workers';

const HOUR = 3600e3;
const PER_VISITOR = 10;   // wrong guesses per IP address per hour
const PER_DAY = 200;      // wrong guesses from everyone per day

export class Guesses extends DurableObject {
  // Takes a slot before the password is compared, so parallel guesses can't slip past the limit.
  async take(ip) {
    const now = Date.now(), s = this.ctx.storage;
    const v = await this.window(`ip:${ip}`, now, HOUR), all = await this.window('all', now, 24 * HOUR);
    if (v.n >= PER_VISITOR || all.n >= PER_DAY) return false;
    await s.put({ [`ip:${ip}`]: { ...v, n: v.n + 1 }, all: { ...all, n: all.n + 1 } });
    if (!(await s.getAlarm())) await s.setAlarm(now + 25 * HOUR);
    return true;
  }
  // A right password doesn't count as a guess.
  async giveBack(ip) {
    for (const k of [`ip:${ip}`, 'all']) {
      const w = await this.ctx.storage.get(k);
      if (w && w.n > 0) await this.ctx.storage.put(k, { ...w, n: w.n - 1 });
    }
  }
  async window(k, now, length) {
    const w = await this.ctx.storage.get(k);
    return w && now - w.t < length ? w : { t: now, n: 0 };
  }
  async alarm() {
    const now = Date.now();
    for (const [k, w] of await this.ctx.storage.list())
      if (now - w.t >= (k === 'all' ? 24 : 1) * HOUR) await this.ctx.storage.delete(k);
    if ((await this.ctx.storage.list({ limit: 1 })).size) await this.ctx.storage.setAlarm(now + 25 * HOUR);
  }
}

const hash = s => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));

export default {
  async fetch(request, env) {
    const headers = {
      'Access-Control-Allow-Origin': env.ORIGIN,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'no-store',
    };
    const reply = (o, status = 200) => Response.json(o, { status, headers });
    if (request.method === 'OPTIONS') return new Response(null, { headers });
    if (request.method !== 'POST') return reply({ error: 'method not allowed' }, 405);
    if (!env.TREE_PASSWORD || !env.TREE_KEY) return reply({ error: 'not set up' }, 503);

    let password;
    try { ({ password } = await request.json()); } catch { return reply({ error: 'bad request' }, 400); }
    if (typeof password !== 'string' || password.length > 500) return reply({ error: 'bad request' }, 400);

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const guesses = env.GUESSES.get(env.GUESSES.idFromName('tree'));
    if (!(await guesses.take(ip))) return reply({ error: 'too many guesses' }, 429);
    const [a, b] = await Promise.all([hash(password), hash(env.TREE_PASSWORD)]);
    if (!crypto.subtle.timingSafeEqual(a, b)) return reply({ error: 'wrong password' }, 401);
    await guesses.giveBack(ip);
    return reply({ key: env.TREE_KEY });
  },
};
