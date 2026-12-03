// Tests the extension's pure logic (extension/util.js).   run: node test.js
const assert = require("node:assert");
const u = require("./extension/util.js");

// permalink: always the canonical x.com status URL, whatever form the link took
assert.deepEqual(u.xdlPermalink("https://twitter.com/Foo/status/123/video/2?s=20"),
                 { url: "https://x.com/Foo/status/123", tweet: "123" });
assert.deepEqual(u.xdlPermalink("/Foo/status/123/photo/1"), { url: "https://x.com/Foo/status/123", tweet: "123" });
assert.equal(u.xdlPermalink("https://mobile.x.com/Foo/status/9").tweet, "9");
assert.equal(u.xdlPermalink("https://x.com/i/web/status/77").url, "https://x.com/i/web/status/77");
assert.equal(u.xdlPermalink("https://x.com/home"), null);
assert.equal(u.xdlPermalink("https://example.com/Foo/status/1"), null);
assert.equal(u.xdlPermalink(""), null);

// kind: one entry per <video> in the card, its poster and src joined by a space
assert.equal(u.xdlKindOf(["https://pbs.twimg.com/tweet_video_thumb/a.jpg blob:https://x.com/x"]), "gif",
             "a GIF played from a blob: is still a GIF");
assert.equal(u.xdlKindOf(["https://pbs.twimg.com/tweet_video_thumb/a.jpg"]), "gif");
assert.equal(u.xdlKindOf(["https://video.twimg.com/tweet_video/a.mp4"]), "gif");
assert.equal(u.xdlKindOf(["https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/a.jpg", "blob:https://x.com/x"]), "video");
assert.equal(u.xdlKindOf(["https://pbs.twimg.com/tweet_video_thumb/a.jpg",
                          "https://pbs.twimg.com/amplify_video_thumb/1/img/b.jpg"]), "mixed");
assert.equal(u.xdlKindOf(["blob:https://x.com/x"]), "video", "unknown media counts as video");
assert.equal(u.xdlKindOf(["", null]), null);
assert.equal(u.xdlKindOf([]), null);

// what the panel shows and sends, per kind
assert.deepEqual(u.xdlFormatFor("gif", {}), { showFormat: true, showQuality: false, fmt: "gif" });
assert.equal(u.xdlFormatFor("gif", { fmtGif: "mp4" }).fmt, "mp4");
assert.deepEqual(u.xdlFormatFor("video", {}), { showFormat: true, showQuality: true, fmt: "mp4" });
assert.equal(u.xdlFormatFor("video", { fmtVideo: "gif" }).fmt, "gif");
assert.deepEqual(u.xdlFormatFor("mixed", { fmtGif: "mp4" }), { showFormat: false, showQuality: true, fmt: "keep" });
assert.equal(u.xdlFormatFor("gif", { fmtGif: "bogus" }).fmt, "gif", "a corrupt pref falls back");

// photos: any size X shows becomes the original-size URL; nothing else on the CDN is a photo
const ORIG = "https://pbs.twimg.com/media/GaBc-_12?format=jpg&name=orig";
assert.equal(u.xdlImageOf("https://pbs.twimg.com/media/GaBc-_12?format=jpg&name=small"), ORIG);
assert.equal(u.xdlImageOf("https://pbs.twimg.com/media/GaBc-_12?format=png&name=900x900"),
             "https://pbs.twimg.com/media/GaBc-_12?format=png&name=orig");
assert.equal(u.xdlImageOf("https://pbs.twimg.com/media/GaBc-_12?format=webp&name=medium"), ORIG,
             "webp is only how X shows it: the upload was a jpg or png, and jpg is always served");
assert.equal(u.xdlImageOf("https://pbs.twimg.com/media/GaBc-_12.jpg:large"), ORIG, "X's old spelling");
assert.equal(u.xdlImageOf("https://pbs.twimg.com/media/GaBc-_12.png"),
             "https://pbs.twimg.com/media/GaBc-_12?format=png&name=orig");
for (const notPhoto of ["https://pbs.twimg.com/profile_images/1/a_normal.jpg",
                        "https://pbs.twimg.com/tweet_video_thumb/a.jpg",
                        "https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/a.jpg",
                        "https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg",
                        "https://pbs.twimg.com/card_img/1/a?format=jpg&name=small",
                        "https://pbs.twimg.com/media/a/b?format=jpg&name=small",
                        "https://pbs.twimg.com.evil.example/media/a?format=jpg&name=small",
                        "https://evil.example/media/a?format=jpg&name=small",
                        "blob:https://x.com/1", "", null, undefined]) {
  assert.equal(u.xdlImageOf(notPhoto), null, String(notPhoto));
}

// a post's photos: one per image whatever size each <img> loaded, in page order, and never a
// video's own poster (some videos keep theirs under /media/ too)
assert.deepEqual(u.xdlImages(["https://pbs.twimg.com/media/A?format=jpg&name=small",
                              "https://pbs.twimg.com/profile_images/1/a.jpg",
                              "https://pbs.twimg.com/media/B?format=png&name=small",
                              "https://pbs.twimg.com/media/A?format=jpg&name=large",
                              "https://pbs.twimg.com/media/V?format=jpg&name=small"],
                             ["https://pbs.twimg.com/media/V.jpg", "https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/a.jpg"]),
                 ["https://pbs.twimg.com/media/A?format=jpg&name=orig", "https://pbs.twimg.com/media/B?format=png&name=orig"]);
assert.deepEqual(u.xdlImages([], []), []);

// what kind of post it is: a video beats photos; photos alone are "image"; nothing known is a video
assert.equal(u.xdlPostKind("gif", 2, false), "gif");
assert.equal(u.xdlPostKind(null, 2, false), "image");
assert.equal(u.xdlPostKind(null, 2, true), "video", "a player that has not loaded its video yet");
assert.equal(u.xdlPostKind(null, 0, false), "video");

// A post that quotes another post: the button saves the post that was clicked, not what sits in
// the quoted post's box - unless the post has nothing of its own (the user's call, 2026-12-02).
// Each side is what the page shows outside / inside the quoted box.
// count: how many videos that side has, loaded or not
const side = (videos = [], photos = [], count = videos.length) => ({ videos, photos, posters: [], count });
const VID = "https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/a.jpg blob:https://x.com/1";
const GIF = "https://pbs.twimg.com/tweet_video_thumb/a.jpg blob:https://x.com/2";
const P1 = "https://pbs.twimg.com/media/A?format=jpg&name=small", P2 = "https://pbs.twimg.com/media/B?format=jpg&name=small";
const O1 = "https://pbs.twimg.com/media/A?format=jpg&name=orig", O2 = "https://pbs.twimg.com/media/B?format=jpg&name=orig";
assert.deepEqual(u.xdlMediaFor(side([VID]), side([], [P1])), { kind: "video", images: [], items: 0 },
                 "its own video, not the quoted post's photo");
assert.deepEqual(u.xdlMediaFor(side([VID]), side([VID])), { kind: "video", images: [], items: 1 },
                 "both have a video: only the first, which is its own");
assert.deepEqual(u.xdlMediaFor(side([GIF]), side([VID])), { kind: "gif", images: [], items: 1 }, "a GIF quoting a video is a GIF");
assert.equal(u.xdlMediaFor(side([VID], [], 2), side([GIF])).items, 2, "two of its own, one not loaded yet");
assert.deepEqual(u.xdlMediaFor(side([], [], 1), side([GIF])), { kind: "video", images: [], items: 1 }, "its own player, not loaded yet");
assert.deepEqual(u.xdlMediaFor(side([], [P1]), side([VID], [P2])), { kind: "image", images: [O1], items: 0 },
                 "its own photo, and no trip to the quoted post's video");
assert.deepEqual(u.xdlMediaFor(side([VID], [P1]), side([], [P2])), { kind: "video", images: [O1], items: 0 });
// nothing of its own: the quoted post's media is all there is, so that is what the button saves
assert.deepEqual(u.xdlMediaFor(side(), side([VID], [P2])), { kind: "video", images: [O2], items: 0 });
assert.deepEqual(u.xdlMediaFor(side(), side([], [P1, P2])), { kind: "image", images: [O1, O2], items: 0 });
// nothing found at all: a video, as before (the popup, or a viewer at /video/<n>)
assert.deepEqual(u.xdlMediaFor(side(), side()), { kind: "video", images: [], items: 0 });
assert.equal(u.xdlMediaFor(side([], [P1]), side(), true).kind, "video");

// photos have no format or quality to choose: they are saved as uploaded
assert.deepEqual(u.xdlFormatFor("image", { fmtVideo: "gif" }), { showFormat: false, showQuality: false, fmt: "keep" });

// the panel's one line of small print. Each must fit the panel's 288px column on one line:
// measured on x.com, 2026-12-02, with a two-digit count
assert.equal(u.xdlHint("image", 1), "Saves the image at full size");
assert.equal(u.xdlHint("image", 3), "Saves all 3 images at full size, in their own folder");
assert.equal(u.xdlHint("video", 0), "");
assert.equal(u.xdlHint("video", 1), "Also saves the image in this post");
assert.equal(u.xdlHint("gif", 2), "Also saves the 2 images, in their own folder");
assert.equal(u.xdlHint("mixed", 0), "GIFs save as .gif, videos as .mp4");
assert.equal(u.xdlHint("mixed", 1), "GIFs save as .gif, videos as .mp4, plus the image");
assert.equal(u.xdlHint("mixed", 2), "GIFs save as .gif, videos as .mp4, plus 2 images");

// busy_other: a running job for another tweet is not ours
assert.deepEqual(u.xdlStatusFor({ state: "running", tweet: "1" }, "2"), { mine: false, running: true });
assert.deepEqual(u.xdlStatusFor({ state: "running", tweet: "2" }, "2"), { mine: true, running: true });
assert.deepEqual(u.xdlStatusFor({ state: "done", tweet: "1" }, "2"), { mine: false, running: false });
// frames tied to no post (a failed folder pick, the worker's first idle) belong to every panel:
// otherwise "Native host not installed" after Browse would never be shown
assert.deepEqual(u.xdlStatusFor({ state: "error", msg: "Native host not installed" }, "2"), { mine: true, running: false });
assert.deepEqual(u.xdlStatusFor({ state: "idle" }, "2"), { mine: true, running: false });

// theme from body background
assert.equal(u.xdlThemeName("rgb(255, 255, 255)"), "light");
assert.equal(u.xdlThemeName("rgb(21, 32, 43)"), "dim");
assert.equal(u.xdlThemeName("rgb(0, 0, 0)"), "dark");
assert.equal(u.xdlThemeName("rgba(0, 0, 0, 0)"), "dark", "transparent body: X's default is dark");
assert.equal(u.xdlThemeName(""), "dark");

// login-shaped failures get the cookie retry; network noise does not
for (const m of ["NSFW tweet requires authentication. Use --cookies-from-browser or --cookies for the authentication",
                 "You are not authorized to view this protected tweet"]) assert.match(m, u.XDL_NEEDS_LOGIN);
assert.doesNotMatch("Unable to download webpage: HTTP Error 500", u.XDL_NEEDS_LOGIN);
assert.doesNotMatch("No video, GIF or image found in this post", u.XDL_NEEDS_LOGIN);
assert.doesNotMatch(String.raw`Folder not found: C:\Users\me\cookies`, u.XDL_NEEDS_LOGIN, "a folder name is not a login problem");

// a folder pick answers the panel that asked; replaying it to panels opened later would undo a
// reset to Desktop, so the relay never keeps it as the state to catch up on
assert.equal(u.xdlRemember({ state: "picked", dest: "C:/a" }), false);
assert.equal(u.xdlRemember({ state: "running", tweet: "1", pct: 5 }), true);

// after the helper updated yt-dlp it asks for exactly one retry
assert.equal(u.xdlRetryAfterUpdate({ state: "error", retry: true }, {}), true);
assert.equal(u.xdlRetryAfterUpdate({ state: "error", retry: true }, { updated: true }), false, "never loops");
assert.equal(u.xdlRetryAfterUpdate({ state: "error" }, {}), false);

console.log("util ok");
