// Simulated X responses; nothing here touches the network.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.XGRAB_KEY = 'secret';
const { resolve, pickBest, tweetId, isVideoFile } = await import('../lib/core.mjs');
const { bestRoute, downloadRoute, loginRoute, createKeyRoute, roleRoute } = await import('../lib/routes.mjs');

const file = (s) => `https://video.twimg.com/amplify_video/1/vid/avc1/${s}x${s}/v${s}.mp4?tag=29`;
const variants = [
  { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/amplify_video/1/pl/a.m3u8' },
  ...[[320, 432000], [1080, 8768000], [540, 1280000], [720, 2176000]]
    .map(([s, bitrate]) => ({ bitrate, content_type: 'video/mp4', url: file(s) })),
];
const video = { video_info: { variants } };
const user = { screen_name: 'someone' };
const embed = {
  1: { user, mediaDetails: [video] },
  2: { user, mediaDetails: [video, { type: 'photo' }, video] },
  3: { user, quoted_tweet: { user: { screen_name: 'quoted' }, mediaDetails: [video] } },
  4: { __typename: 'TweetTombstone' },
  5: { user },
};
const fx = {
  4: { tweet: { author: { screen_name: 'fx' }, media: { videos: [{ url: file(320), variants }] } } },
  5: { tweet: {} },
};
globalThis.fetch = async (url) => {
  const u = new URL(url);
  const reply = (body) => (body ? Response.json(body) : new Response('', { status: 500 }));
  if (u.host === 'cdn.syndication.twimg.com') return reply(embed[u.searchParams.get('id')]);
  if (u.host === 'api.fxtwitter.com') return reply(fx[u.pathname.split('/').pop()]);
  if (u.host === 'video.twimg.com') return new Response(u.pathname);
  throw new Error(`unexpected request: ${url}`);
};
const post = (id) => `https://x.com/a/status/${id}?s=46`;
const call = (route, path, headers) => route(new Request(`http://localhost${path}`, { headers }));

test('picks the highest resolution, then bitrate', () => {
  assert.equal(pickBest(variants).width, 1080);
  assert.equal(pickBest([{ url: file(720), bitrate: 1 }, { url: file(720), bitrate: 9 }]).bitrate, 9);
});

test('recognises post links and rejects others', () => {
  assert.equal(tweetId('x.com/i/status/123/video/1'), '123');
  assert.equal(tweetId('https://twitter.com/a/status/123?s=20'), '123');
  assert.equal(tweetId('https://evil.com/a/status/123'), null);
});

test('only X video files can be fetched', () => {
  assert.ok(isVideoFile(file(1080)));
  for (const bad of ['http://169.254.169.254/a.mp4', 'https://video.twimg.com@evil.com/a.mp4', 'https://video.twimg.com.evil.com/a.mp4']) {
    assert.ok(!isVideoFile(bad), bad);
  }
});

test('finds own, multiple, quoted and fallback videos', async () => {
  assert.deepEqual((await resolve(post(1))).map((v) => v.name), ['someone_1.mp4']);
  assert.deepEqual((await resolve(post(2))).map((v) => v.name), ['someone_2_1.mp4', 'someone_2_2.mp4']);
  assert.equal((await resolve(post(3)))[0].name, 'quoted_3.mp4');
  assert.equal((await resolve(post(4)))[0].name, 'fx_4.mp4');
});

test('explains failures', async () => {
  await assert.rejects(resolve(post(5)), /No video found/);
  await assert.rejects(resolve(post(6)), /Couldn’t look up/);
  await assert.rejects(resolve('hello'), /isn’t a link/);
});

test('routes need the key', async () => {
  const path = `/api/best?url=${post(1)}`;
  assert.equal((await call(bestRoute, path)).status, 401);
  assert.equal((await call(bestRoute, path, { 'x-key': 'nope' })).status, 401);
  const ok = await call(bestRoute, path, { 'x-key': 'secret' });
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /1080x1080/);
});

test('login sets a cookie that works', async () => {
  const login = (body) => loginRoute(new Request('https://h/api/login', { method: 'POST', body }));
  assert.equal((await login('nope')).status, 401);
  const cookie = (await login('secret')).headers.get('set-cookie');
  assert.match(cookie, /HttpOnly.*Secure/);
  const res = await call(downloadRoute, `/api/download?url=${encodeURIComponent(file(1080))}&name=a.mp4`, { cookie: cookie.split(';')[0] });
  assert.equal(res.status, 200);
});

test('the main key creates working keys, and those cannot create more', async () => {
  const create = (key) => createKeyRoute(new Request('https://h/api/key', { method: 'POST', headers: { 'x-key': key } }));
  assert.equal((await create('')).status, 403);
  const { key } = await (await create('secret')).json();
  assert.equal((await call(bestRoute, `/api/best?url=${post(1)}`, { 'x-key': key })).status, 200);
  assert.equal((await create(key)).status, 403);
  const forged = key.slice(0, -1) + (key.endsWith('0') ? '1' : '0');
  assert.equal((await call(bestRoute, `/api/best?url=${post(1)}`, { 'x-key': forged })).status, 401);
  const login = await loginRoute(new Request('https://h/api/login', { method: 'POST', body: key }));
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await call(roleRoute, '/api/key', { cookie })).json()).role, 'guest');
});
