// Web handlers shared by the local server and Vercel.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { UserError, isVideoFile, openVideo, resolve } from './core.mjs';

const KEY = process.env.XGRAB_KEY;
const digest = (s) => createHash('sha256').update(String(s)).digest();
const same = (a, b) => timingSafeEqual(digest(a), digest(b));

const ownerCookie = () => digest(KEY).toString('hex');

// Extra keys are signed with the main key, so there is nothing to store.
// Changing XGRAB_KEY cancels all of them.
const sign = (id) => createHmac('sha256', KEY).update(`extra-key:${id}`).digest('hex').slice(0, 32);
const newKey = () => { const id = randomBytes(6).toString('hex'); return `k${id}${sign(id)}`; };
function isExtraKey(s) {
  const [, id, mac] = String(s).match(/^k([0-9a-f]{12})([0-9a-f]{32})$/) ?? [];
  return !!id && same(mac, sign(id));
}

// 'owner', 'guest' or null. Local use needs no key. Online, a missing key locks everything.
function roleOf(req) {
  if (!KEY) return process.env.VERCEL ? null : 'local';
  const header = req.headers.get('x-key') ?? '';
  const cookie = req.headers.get('cookie')?.match(/(?:^|;\s*)xgrab=(\w+)/)?.[1] ?? '';
  if (same(header, KEY) || same(cookie, ownerCookie())) return 'owner';
  return isExtraKey(header) || isExtraKey(cookie) ? 'guest' : null;
}

const guard = (fn) => async (req) => {
  try {
    if (!roleOf(req)) {
      return Response.json({ error: KEY ? 'Wrong or missing key.' : 'XGRAB_KEY isn’t set on the server.' }, { status: 401 });
    }
    return await fn(new URL(req.url).searchParams);
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 422 });
    console.error(e);
    return Response.json({ error: 'Something went wrong reaching X.' }, { status: 502 });
  }
};

async function send(url, name) {
  const up = await openVideo(url);
  const headers = {
    'content-type': 'video/mp4',
    'content-disposition': `attachment; filename="${name.replace(/[^\w.-]/g, '_')}"`,
    'cache-control': 'private, no-store',
  };
  const len = up.headers.get('content-length');
  if (len) headers['content-length'] = len;
  return new Response(up.body, { headers });
}

export const resolveRoute = guard(async (q) =>
  Response.json({ videos: await resolve(q.get('url')) }, { headers: { 'cache-control': 'no-store' } }));

export const downloadRoute = guard(async (q) => {
  if (!isVideoFile(q.get('url') ?? '')) throw new UserError('Not an X video file.');
  return send(q.get('url'), q.get('name') || 'video.mp4');
});

// Post link in, video file out. Used by the iPhone Shortcut.
export const bestRoute = guard(async (q) => {
  const [v] = await resolve(q.get('url'));
  return send(v.url, v.name);
});

export async function loginRoute(req) {
  if (!KEY) return Response.json({ error: 'XGRAB_KEY isn’t set on the server.' }, { status: 401 });
  const given = (await req.text()).trim();
  const role = same(given, KEY) ? 'owner' : isExtraKey(given) ? 'guest' : null;
  if (!role) return Response.json({ error: 'That key didn’t match.' }, { status: 401 });
  const secure = new URL(req.url).protocol === 'https:' || process.env.VERCEL ? '; Secure' : '';
  const value = role === 'owner' ? ownerCookie() : given;
  return Response.json({ role }, {
    headers: { 'set-cookie': `xgrab=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000${secure}` },
  });
}

const noStore = { headers: { 'cache-control': 'no-store' } };

// Who is this device?
export const roleRoute = async (req) => Response.json({ role: roleOf(req) }, noStore);

// Make another key. Only the main key can do this.
export async function createKeyRoute(req) {
  if (roleOf(req) !== 'owner') return Response.json({ error: 'Only the main key can create keys.' }, { status: 403 });
  return Response.json({ key: newKey() }, noStore);
}

export const routes = {
  '/api/resolve': { GET: resolveRoute },
  '/api/download': { GET: downloadRoute },
  '/api/best': { GET: bestRoute },
  '/api/key': { GET: roleRoute, POST: createKeyRoute },
  '/api/login': { POST: loginRoute },
};
