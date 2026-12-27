// Web handlers shared by the local server and Vercel.
import { createHash, timingSafeEqual } from 'node:crypto';
import { UserError, isVideoFile, openVideo, resolve } from './core.mjs';

const KEY = process.env.XGRAB_KEY;
const digest = (s) => createHash('sha256').update(String(s)).digest();
const same = (a, b) => timingSafeEqual(digest(a), digest(b));

// Local use needs no key. Online, a missing key locks everything.
function allowed(req) {
  if (!KEY) return !process.env.VERCEL;
  const cookie = req.headers.get('cookie')?.match(/(?:^|;\s*)xgrab=([0-9a-f]+)/)?.[1];
  return same(req.headers.get('x-key') ?? '', KEY) || same(cookie ?? '', digest(KEY).toString('hex'));
}

const guard = (fn) => async (req) => {
  try {
    if (!allowed(req)) {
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
  if (!same((await req.text()).trim(), KEY)) return Response.json({ error: 'That key didn’t match.' }, { status: 401 });
  const secure = new URL(req.url).protocol === 'https:' || process.env.VERCEL ? '; Secure' : '';
  return new Response(null, {
    status: 204,
    headers: { 'set-cookie': `xgrab=${digest(KEY).toString('hex')}; Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000${secure}` },
  });
}

export const routes = {
  '/api/resolve': { GET: resolveRoute },
  '/api/download': { GET: downloadRoute },
  '/api/best': { GET: bestRoute },
  '/api/login': { POST: loginRoute },
};
