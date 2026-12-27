// Finds and fetches the best MP4 for an X post.
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';

export class UserError extends Error {}

const asUrl = (s) => {
  try { return new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
};
// Only ever fetch video files from X's own video host.
export const isVideoFile = (s) => {
  const u = asUrl(s);
  return !!u && u.protocol === 'https:' && u.host === 'video.twimg.com' && u.pathname.endsWith('.mp4');
};

export function tweetId(link) {
  const u = asUrl(link);
  if (!u || !/^(www\.|mobile\.|m\.)?(x|twitter|fxtwitter|vxtwitter|fixupx)\.com$/i.test(u.hostname)) return null;
  return u.pathname.match(/\/status(?:es)?\/(\d+)/)?.[1] ?? null;
}

// Most pixels wins; bitrate breaks ties. Dimensions are part of X's file path.
export function pickBest(variants) {
  return variants
    .filter((v) => v?.url && isVideoFile(v.url))
    .map((v) => {
      const [, w = 0, h = 0] = v.url.match(/\/(\d+)x(\d+)\//) ?? [];
      return { url: v.url, width: +w, height: +h, bitrate: v.bitrate ?? 0 };
    })
    .sort((a, b) => b.width * b.height - a.width * a.height || b.bitrate - a.bitrate)[0];
}

async function getJson(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.json();
}

// 1. The endpoint behind X's embedded tweets.
async function fromEmbed(id) {
  const token = ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
  const t = await getJson(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${token}`);
  const read = (tw) => (tw?.mediaDetails ?? [])
    .filter((m) => m.video_info)
    .map((m) => ({ best: pickBest(m.video_info.variants ?? []), thumb: m.media_url_https, user: tw.user?.screen_name }));
  const own = read(t);
  return own.length ? own : read(t.quoted_tweet);
}

// 2. FxTwitter's public API, for posts X won't embed (e.g. marked sensitive).
async function fromFx(id) {
  const { tweet } = await getJson(`https://api.fxtwitter.com/status/${id}`);
  const read = (tw) => (tw?.media?.videos ?? []).map((v) => ({
    best: pickBest([...(v.variants ?? []), ...(v.formats ?? []), { url: v.url }]),
    thumb: v.thumbnail_url,
    user: tw.author?.screen_name,
  }));
  const own = read(tweet);
  return own.length ? own : read(tweet?.quote);
}

export async function resolve(link) {
  link = String(link ?? '').trim();
  if (isVideoFile(link)) {
    const best = pickBest([{ url: asUrl(link).href }]);
    return [{ ...best, name: `x_${asUrl(link).pathname.split('/').pop()}` }];
  }
  const id = tweetId(link);
  if (!id) throw new UserError('That isn’t a link to a post. It should look like x.com/name/status/123…');

  const failures = [];
  for (const source of [fromEmbed, fromFx]) {
    try {
      const found = (await source(id)).filter((v) => v.best);
      if (found.length) {
        return found.map((v, i) => ({
          ...v.best,
          thumb: v.thumb,
          name: `${(v.user || 'x').replace(/\W/g, '')}_${id}${found.length > 1 ? `_${i + 1}` : ''}.mp4`,
        }));
      }
    } catch (e) {
      failures.push(e.cause?.code ? `${e.message} (${e.cause.code})` : e.message);
    }
  }
  if (failures.length === 2) throw new UserError(`Couldn’t look up that post: ${failures.join('; ')}.`);
  throw new UserError('No video found. The post may have no video, or be private, deleted or age-restricted.');
}

export async function openVideo(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA }, redirect: 'error' });
  if (!res.ok || !res.body) throw new UserError(`X’s video server answered ${res.status}.`);
  return res;
}
