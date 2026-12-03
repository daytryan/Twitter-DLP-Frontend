// Pure logic shared by the content script, the panel, the popup and the background worker.
// No DOM at load time: background.js pulls this in with importScripts. Tested by test.js.

// Any link to a post, in any of X's spellings, as the canonical https://x.com/<user>/status/<id>.
// Suffixes like /video/2 or /photo/1 are dropped: the post URL gets every item in it.
function xdlPermalink(href) {
  let u;
  try { u = new URL(href || "", "https://x.com"); } catch { return null; }
  if (!/(^|\.)(x|twitter)\.com$/.test(u.hostname)) return null;
  const m = u.pathname.match(/^\/((?:i\/web)|[^/]+)\/status\/(\d+)/);
  return m ? { url: `https://x.com/${m[1]}/status/${m[2]}`, tweet: m[2] } : null;
}

// One entry per <video> in the card: its poster and src joined. X serves GIFs from tweet_video
// (poster tweet_video_thumb) and videos from ext_tw_video or amplify_video. Judged per element,
// because either half can be a bare blob: URL; anything without a GIF hint counts as a video.
function xdlKindOf(srcs) {
  const kinds = new Set(srcs.filter(Boolean).map(s => (/\/tweet_video(_thumb)?\//.test(s) ? "gif" : "video")));
  return kinds.size === 2 ? "mixed" : kinds.size ? [...kinds][0] : null;
}

// A photo's <img> src, in any size X shows it, as the URL of the original upload; null for
// everything else on the CDN (avatars, video thumbnails, link cards) and for any other host.
// X spells photos /media/<key>?format=jpg&name=small, and used to spell them /media/<key>.jpg:large.
function xdlImageOf(src) {
  let u;
  try { u = new URL(src); } catch { return null; }
  const m = u.hostname === "pbs.twimg.com" && u.pathname.match(/^\/media\/([\w-]+)(?:\.(\w+))?(?::\w+)?$/);
  if (!m) return null;
  // webp is only a display format: uploads are jpg or png, and the CDN serves any photo as jpg
  const ext = (u.searchParams.get("format") || m[2]) === "png" ? "png" : "jpg";
  return `https://pbs.twimg.com/media/${m[1]}?format=${ext}&name=orig`;
}

// A post's photos from its <img> srcs: one per photo, in page order. posters are the post's
// <video> posters: some videos keep theirs under /media/ too, and a poster is not a photo.
function xdlImages(srcs, posters) {
  const skip = new Set(posters.map(xdlImageOf));
  return [...new Set(srcs.map(xdlImageOf))].filter(u => u && !skip.has(u));
}

// videoKind is xdlKindOf's answer. expectsVideo: a player is there but its <video> is not yet.
function xdlPostKind(videoKind, images, expectsVideo) {
  return videoKind || (images && !expectsVideo ? "image" : "video");
}

// What the button on a post saves: that post's own media. What sits in a quoted post's box is
// left out, unless the post has nothing of its own - then the quoted media is all there is
// (the user's call, 2026-12-02). own / quoted are what the page shows outside / inside the box:
//   { videos: [one xdlKindOf entry per <video>], posters, photos: [<img> srcs],
//     count: how many videos that side has, including players whose <video> has not loaded }
// expectsVideo: the address says video (/video/<n>) even if the page shows none yet.
// items: how many of the post's videos to take, counted from the first; 0 means all of them.
// It is only set when the quoted post has a video too - nothing needs leaving out otherwise.
function xdlMediaFor(own, quoted, expectsVideo) {
  const m = own.count || xdlImages(own.photos, own.posters).length ? own : quoted;
  const images = xdlImages(m.photos, m.posters);
  return { kind: xdlPostKind(xdlKindOf(m.videos), images.length, m.count > 0 || !!expectsVideo), images,
           items: m === own && own.count && quoted.count ? own.count : 0 };
}

// The panel's one line of small print: what will be saved that the fields do not already say.
// Several photos from one post land in a folder of their own (the helper makes it).
function xdlHint(kind, images) {
  const n = images === 1 ? "the image" : `${images} images`;
  if (kind === "image") return images === 1 ? "Saves the image at full size" : `Saves all ${n} at full size, in their own folder`;
  if (kind === "mixed") return "GIFs save as .gif, videos as .mp4" + (images ? `, plus ${n}` : "");
  return !images ? "" : images === 1 ? "Also saves the image in this post" : `Also saves the ${n}, in their own folder`;
}

// What the panel offers for a post, and the fmt it sends the host. Mixed posts keep each item's
// own kind (GIFs -> .gif, videos -> .mp4): the user's call, 2026-12-02.
function xdlFormatFor(kind, prefs) {
  const pick = (v, dflt) => (v === "mp4" || v === "gif" ? v : dflt);
  if (kind === "image") return { showFormat: false, showQuality: false, fmt: "keep" };
  if (kind === "mixed") return { showFormat: false, showQuality: true, fmt: "keep" };
  if (kind === "gif") return { showFormat: true, showQuality: false, fmt: pick(prefs.fmtGif, "gif") };
  return { showFormat: true, showQuality: true, fmt: pick(prefs.fmtVideo, "mp4") };
}

// One job runs at a time and every panel hears its frames, so a panel must not pass off
// another post's download as its own. Frames tied to no post (a failed folder pick) are everyone's.
function xdlStatusFor(frame, tweet) {
  return { mine: !frame.tweet || frame.tweet === tweet, running: frame.state === "running" };
}

// X's three themes: Default (white), Dim (#15202b) and Lights out (#000).
function xdlThemeName(rgb) {
  const [r = 0, g = 0, b = 0] = (String(rgb).match(/\d+(\.\d+)?/g) || []).map(Number);
  if ((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5) return "light";
  return r + g + b === 0 ? "dark" : "dim";
}

// yt-dlp's login-shaped failures on X: raise_login_required() appends a "--cookies" hint, and the
// API says "not authorized" for protected accounts. Match phrases, not words like "log".
const XDL_NEEDS_LOGIN = /--cookies|authenticat|not authorized|protected tweet|log ?in required/i;

// What a newly opened panel is caught up with. A folder pick only answers the panel that asked.
function xdlRemember(frame) {
  return frame.state !== "picked";
}

// The helper updated yt-dlp after X broke it, and asks for one retry in a fresh process.
function xdlRetryAfterUpdate(frame, job) {
  return frame.state === "error" && !!frame.retry && !job.updated;
}

if (typeof module !== "undefined") {
  module.exports = { xdlPermalink, xdlKindOf, xdlFormatFor, xdlStatusFor, xdlThemeName, XDL_NEEDS_LOGIN,
                     xdlRetryAfterUpdate, xdlRemember, xdlImageOf, xdlImages, xdlPostKind, xdlHint,
                     xdlMediaFor };
}
