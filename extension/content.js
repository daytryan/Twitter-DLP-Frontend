// Puts a download icon in the action row of every post with a video, GIF or photo (left of
// Share), and in the media viewer's row, with a dropdown panel under it. Checked against x.com,
// 2026-12-02.
//
// Built to survive X moving things around. Nothing here depends on X's test ids or class names:
//   - a row is an ARIA group of 4+ icon buttons, and if X drops the group role, any element
//     with 4+ icon cells side by side;
//   - Share is the row's last cell (or the menu button among its last two);
//   - our icon is a clone of Share, so it matches whatever X's buttons look like that day;
//   - after placing it we check it lines up, and if no row can be found or trusted, a small
//     button goes on the video or photo itself.
// The toolbar popup works without any of this.
const PLAYER = '[data-testid="videoPlayer"],[data-testid="videoComponent"]';
// photos by where they are served from: the address outlives X's markup. util.js checks it fully.
const PHOTO = 'img[src*="pbs.twimg.com/media/"]';
const SEL = {
  row: '[role="group"]',
  media: `video,${PLAYER},${PHOTO}`,
  menu: 'button[aria-haspopup="menu"]',
  link: 'a[href*="/status/"]',
};

// X's hovers are applied by script (no :hover rules on the page), so a clone never lights up
// on its own. These give ours the same treatment: accent icon and a 10% accent circle.
const XDL_BTN_CSS = `
.xdl-btn:hover [dir],.xdl-btn:focus-visible [dir],.xdl-btn[aria-expanded="true"] [dir]{
  color:var(--xdl-accent,#1d9bf0)!important}
.xdl-btn:hover [dir]>div>div:first-child,.xdl-btn:focus-visible [dir]>div>div:first-child,
.xdl-btn[aria-expanded="true"] [dir]>div>div:first-child{
  background-color:color-mix(in srgb,var(--xdl-accent,#1d9bf0) 10%,transparent)!important}
.xdl-btn:focus-visible{outline:none}
.xdl-btn:focus-visible [dir]>div>div:first-child{box-shadow:0 0 0 2px var(--xdl-accent,#1d9bf0)}
.xdl-plain{display:flex;align-items:center;justify-content:center;width:34px;height:34px;margin:-8px;
  padding:0;border:0;border-radius:9999px;background:none;cursor:pointer;
  color:color-mix(in srgb,currentColor 55%,transparent)}
.xdl-plain svg,.xdl-float svg{width:20px;height:20px}
.xdl-plain:hover,.xdl-plain:focus-visible,.xdl-plain[aria-expanded="true"]{color:var(--xdl-accent,#1d9bf0);
  background:color-mix(in srgb,var(--xdl-accent,#1d9bf0) 10%,transparent);outline:none}
.xdl-float{position:absolute;top:8px;right:8px;z-index:2;display:flex;align-items:center;
  justify-content:center;width:34px;height:34px;padding:0;border:0;border-radius:9999px;cursor:pointer;
  color:#fff;background:rgba(15,20,25,.75);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}
.xdl-float:hover,.xdl-float:focus-visible,.xdl-float[aria-expanded="true"]{background:rgba(39,44,48,.9);
  outline:none;box-shadow:0 0 0 2px var(--xdl-accent,#1d9bf0)}
`;
xdlSheet("xdl-btn-style", XDL_BTN_CSS);

let panel = null, anchor = null, href = location.href, accent = null, themeAt = -Infinity;
const distrusted = new WeakSet();  // rows where our icon would not line up: use the float instead

// ---------------------------------------------------------------- theme

// Read when a panel opens, and in idle time after load until the accent is known - never inside
// a scan: computed styles force a style recalculation, and scans run on every batch of new posts.
function readTheme() {
  const tab = document.querySelector('[role="tab"][aria-selected="true"]');
  const bar = tab && [...tab.querySelectorAll("div")].map(d => getComputedStyle(d).backgroundColor)
    .find(c => c !== "rgba(0, 0, 0, 0)");
  const link = document.querySelector('[data-testid="tweetText"] a');
  const found = bar || (link && getComputedStyle(link).color);
  if (found && found !== accent) {
    accent = found;
    document.documentElement.style.setProperty("--xdl-accent", accent);  // every icon, at once
  }
  // X styles its text elements, not <body>, whose font is the browser's serif default
  const text = document.querySelector('[data-testid="tweetText"],[role="tab"] span,article [dir]');
  return { name: xdlThemeName(getComputedStyle(document.body).backgroundColor), accent,
           font: text ? getComputedStyle(text).fontFamily : undefined };
}

// ---------------------------------------------------------------- finding things

const iconCells = row => [...row.children].filter(c => c.querySelector("button svg, a svg"));
const isRow = el => el.children.length >= 4 && iconCells(el).length >= 4;
const rowChild = (row, el) => { for (let n = el; n; n = n.parentElement) if (n.parentElement === row) return n; };
const isViewer = owner => owner.tagName !== "ARTICLE";
// the media viewer also lists replies, each its own article; only what is outside them is its own
const ownsNode = (owner, el) => (isViewer(owner) ? !el.closest("article") : el.closest("article") === owner);

// A quoted post is drawn inside the post as a box that is one big link with its own timestamp.
// Its media is not this post's: the button saves the post that was clicked (see xdlMediaFor).
function inQuote(el) {
  const post = el.closest("article");
  for (let q = el.closest('div[role="link"]'); q && post?.contains(q); q = q.parentElement.closest('div[role="link"]')) {
    if (q.querySelector("time")) return true;
  }
  return false;
}

function mediaOf(owner) {
  return [...owner.querySelectorAll(SEL.media)].filter(m => ownsNode(owner, m));
}

// If X ever drops role=group, find the row by shape: the last element in the post with 4+
// icon cells on one line. Layout outlives attributes. Only runs for a post with no group row.
function discoverRow(post) {
  let best = null;
  for (const el of post.querySelectorAll("div")) {
    if (!isRow(el) || el.closest("article") !== post) continue;
    const tops = iconCells(el).map(c => c.getBoundingClientRect().top);
    if (Math.max(...tops) - Math.min(...tops) <= 8) best = el;
  }
  return best;
}

function rowOf(owner) {
  const rows = [...owner.querySelectorAll(SEL.row)].filter(g => isRow(g) && ownsNode(owner, g));
  return rows.pop() || (isViewer(owner) ? null : discoverRow(owner));  // the action row is the last
}

function targetOf(owner) {
  let link;
  if (isViewer(owner)) {
    link = xdlPermalink(location.href);  // the viewer is about the post in the address bar
  } else {
    // the views link in the row is /<user>/status/<id>/analytics: always the post itself
    const own = [...owner.querySelectorAll(`${SEL.row} ${SEL.link}`)].find(a => ownsNode(owner, a));
    // quoted posts sit in a div[role=link] inside ours; their timestamp is not this post's
    const time = [...owner.querySelectorAll(SEL.link)]
      .find(a => a.querySelector("time") && !a.closest('div[role="link"]') && ownsNode(owner, a));
    link = xdlPermalink(own?.getAttribute("href")) || xdlPermalink(time?.getAttribute("href")) ||
           xdlPermalink(location.href);
  }
  if (!link) return null;
  // The viewer draws a post's photos itself, but its video sits in the post's own article beside
  // it, and the same post is usually still in the timeline behind. Read all of them as one post:
  // whatever the viewer has not drawn (a photo strip X only half renders) is found there.
  const scopes = isViewer(owner)
    ? [owner, ...[...document.querySelectorAll("article")].filter(a => targetOf(a)?.tweet === link.tweet)] : [owner];
  // what the page shows outside (quoted = false) or inside (true) the quoted post's box
  const side = quoted => {
    const find = (s, sel) => [...s.querySelectorAll(sel)].filter(n => ownsNode(s, n) && inQuote(n) === quoted);
    const videos = scopes.flatMap(s => find(s, "video"));
    return { videos: videos.map(v => `${v.poster} ${v.currentSrc || v.src}`), posters: videos.map(v => v.poster),
             photos: scopes.flatMap(s => find(s, PHOTO)).filter(i => !i.closest(PLAYER)).map(i => i.currentSrc || i.src),
             // How many videos this side has. A player whose <video> has not loaded still counts
             // (one player test id sits inside the other: count the outer ones). The viewer shows
             // the same post in more than one place, so take the fullest, not the sum.
             count: Math.max(...scopes.map(s => Math.max(
               find(s, "video").length, find(s, PLAYER).filter(p => !p.parentElement.closest(PLAYER)).length))) };
  };
  return { ...link, ...xdlMediaFor(side(false), side(true), isViewer(owner) && /\/video\/\d+/.test(location.pathname)) };
}

// ---------------------------------------------------------------- the icon

// The post's own click handler opens the post, and X's key handler opens it on Enter. Stop both
// at our button; React listens at the root, so stopping here is early enough.
const swallow = e => e.stopPropagation();

function wire(btn, owner) {
  for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup", "touchstart"]) {
    btn.addEventListener(t, swallow);
  }
  btn.addEventListener("keydown", e => (e.key === "Enter" || e.key === " ") && e.stopPropagation());
  btn.addEventListener("click", e => {
    e.preventDefault();
    e.stopPropagation();
    panel && anchor === btn ? closePanel() : openPanel(btn, owner);
  });
  btn.classList.add("xdl-btn");
  btn.setAttribute("aria-label", "Download media");
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");
  btn.title = "Download";
  return btn;
}

// Clone Share's cell so ours matches by construction: same box, spacing and hover circle, and
// X's own theme classes, so it recolours itself when X's theme changes. Share never shows a
// count; anything with text in a fallback donor (Bookmark shows one on a post's page) is dropped.
function makeCell(donor) {
  if (!donor) {
    const btn = h("button", { className: "xdl-plain", type: "button" }, xdlIcon());
    return h("div", { className: "xdl-cell" }, btn);
  }
  const cell = donor.cloneNode(true);  // plain DOM: React has no fiber on it, so no stray handlers
  const btn = cell.querySelector("button");
  const svg = btn.querySelector("svg"), icon = xdlIcon();
  icon.setAttribute("class", svg.getAttribute("class") || "");
  svg.replaceWith(icon);
  for (const el of [...cell.querySelectorAll("*")]) {
    // cell.contains, not isConnected: the clone is not in the page yet, so nothing in it is connected
    if (cell.contains(el) && !el.contains(icon) && !el.querySelector("svg") && el.textContent.trim()) el.remove();
  }
  for (const el of [cell, ...cell.querySelectorAll("*")]) {
    for (const a of ["data-testid", "id", "aria-pressed", "aria-describedby"]) el.removeAttribute(a);
  }
  cell.classList.add("xdl-cell");
  return cell;
}

// Same line as the cell it sits beside, and laid out at all.
function linedUp(cell, ref) {
  const a = cell.getBoundingClientRect(), b = ref.getBoundingClientRect();
  return a.width > 0 && a.height > 0 && Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) <= 4;
}

// Share is the row's last cell - its place is steadier than any label, which X localises.
// The one exception: if X ever adds a cell after Share, Share is still the menu button among
// the last two cells. (Repost is a menu too, but sits second, so it never qualifies.)
function shareOf(row) {
  const cells = [...row.children].filter(c => !c.classList.contains("xdl-cell"));
  const tail = cells.slice(-2).reverse().find(c => c.querySelector(SEL.menu));
  return tail || cells[cells.length - 1] || null;
}

// true: placed. false: this row cannot take an icon (use the float). null: not laid out yet, so
// there is nothing to measure against - try again on a later scan rather than judge it now.
function inject(row, owner) {
  const share = shareOf(row);
  if (!share?.getBoundingClientRect().height) return null;
  // donor: Share, else the right-most icon-only button cell (never a link: a clone would navigate)
  const donor = share?.querySelector("button svg") ? share
    : iconCells(row).reverse().find(c => c.querySelector("button svg") && !c.textContent.trim());
  let cell = makeCell(donor);
  row.insertBefore(cell, share);
  if (!linedUp(cell, share)) {  // X's markup no longer suits a clone: try our own plain button
    const plain = makeCell(null);
    cell.replaceWith(plain);
    cell = plain;
  }
  if (!linedUp(cell, share)) {  // this row is not what it looks like: do not leave a stray icon
    cell.remove();
    distrusted.add(row);
    return false;
  }
  wire(cell.querySelector("button"), owner);
  return true;
}

// Last resort, when a post has media but no row we can use: a button on the video or photo itself.
function float(owner) {
  const media = mediaOf(owner)[0];
  const box = media?.closest('[data-testid="videoComponent"]') || media?.parentElement;
  // no post to name (a thumbnail in a notification): a button there could do nothing
  if (!box || box.querySelector(".xdl-float") || !targetOf(owner)) return;
  if (getComputedStyle(box).position === "static") box.style.position = "relative";
  box.appendChild(wire(h("button", { className: "xdl-float", type: "button" }, xdlIcon()), owner));
}

// ---------------------------------------------------------------- the panel

function closePanel() {
  anchor?.setAttribute("aria-expanded", "false");
  panel?.xdlDestroy?.();
  panel?.remove();
  panel = anchor = null;
}

// absolute + page coordinates: scrolls with the post, like X's own menus. Right edges line up
// with the icon, which sits at the right of the row.
function place() {
  if (!panel || !anchor?.isConnected) return;
  const r = anchor.getBoundingClientRect();
  const w = panel.offsetWidth || 320, ph = panel.offsetHeight || 300;
  const left = Math.max(8, Math.min(r.right + 8 - w, innerWidth - w - 8));
  // open upwards when there is no room below, as X's menus do
  const top = r.bottom + 8 + ph > innerHeight && r.top - 8 - ph > 0 ? r.top - 8 - ph : r.bottom + 8;
  panel.style.left = `${left + scrollX}px`;
  panel.style.top = `${top + scrollY}px`;
}

function openPanel(btn, owner) {
  closePanel();
  const target = targetOf(owner);
  if (!target) return;
  const theme = readTheme();
  anchor = btn;
  panel = buildPanel(target, closePanel);
  panel.classList.add("xdl-pop");
  xdlPaint(panel, theme);
  chrome.storage.local.set({ theme });  // the popup has no page to read, so it reuses this one
  // X's single-key shortcuts (l = like, ...) must not fire while using our panel
  panel.addEventListener("keydown", e => {
    e.stopPropagation();
    if (e.key === "Escape") { closePanel(); btn.focus(); }
  });
  document.body.appendChild(panel);
  place();
  btn.setAttribute("aria-expanded", "true");
  panel.querySelector(".xdl-go").focus();  // Enter downloads; Tab reaches the rest
}

addEventListener("click", e => {
  if (panel && !panel.contains(e.target) && !e.target.closest?.(".xdl-btn")) closePanel();
}, true);
addEventListener("keydown", e => e.key === "Escape" && closePanel());
addEventListener("resize", place);

// ---------------------------------------------------------------- watching the page

function handle(owner) {
  // the viewer's video sits inside the post's article, so trust its address: /video/<n>, /photo/<n>
  if (isViewer(owner) ? !viewerOpen() : !mediaOf(owner).length) return;
  const row = rowOf(owner);
  const cell = row?.querySelector(":scope > .xdl-cell");
  if (cell) {
    // X sometimes renders a cell (Bookmark) after ours is in, and React puts it straight before
    // Share - behind us. Step back next to Share; it is our own node, so moving it is free.
    const share = shareOf(row);
    if (share !== cell && cell.nextElementSibling !== share) row.insertBefore(cell, share);
  }
  const placed = row && !distrusted.has(row) ? cell || inject(row, owner) : false;
  if (placed) owner.querySelector(".xdl-float")?.remove();  // a row that rendered late beats the stand-in
  else if (placed === false) float(owner);
}

// The media viewer is a dialog at /<user>/status/<id>/video/<n> or /photo/<n>. Other dialogs,
// like the compose box with a video attached, must never get an icon.
const viewerOpen = () => /\/status\/\d+\/(video|photo)\/\d+/.test(location.pathname);

// X renders, recycles and re-renders posts while scrolling. A scan only does real work for a
// post with media and no icon yet; for everything else it is a couple of scoped queries.
function scan() {
  if (href !== location.href) {
    href = location.href;
    closePanel();  // a client-side navigation: our anchor belongs to the old page
  }
  if (panel && !anchor?.isConnected) closePanel();  // the post scrolled out and X dropped it
  // X renders its tabs after we load, so the accent may not be readable yet: retry while idle
  if (!accent && performance.now() - themeAt > 2000) {
    themeAt = performance.now();
    (window.requestIdleCallback || setTimeout)(() => readTheme());
  }
  for (const post of document.querySelectorAll("article")) handle(post);
  if (viewerOpen()) for (const viewer of document.querySelectorAll('[role="dialog"]')) handle(viewer);
}

// Wake only for nodes being added (new posts, re-rendered rows) or for our own icon being taken
// away; X's constant text and attribute churn costs nothing. At most one scan per frame.
let queued = false;
// our icon, or anything that held it (X removing a whole row takes the icon along)
const ours = n => n.nodeType === 1 && (n.matches(".xdl-cell,.xdl-float") || !!n.querySelector(".xdl-cell,.xdl-float"));
new MutationObserver(records => {
  if (queued) return;
  for (const r of records) {
    if (r.addedNodes.length || [...r.removedNodes].some(ours)) {
      queued = true;
      requestAnimationFrame(() => { queued = false; scan(); });
      return;
    }
  }
}).observe(document.body, { childList: true, subtree: true });
scan();

// The toolbar popup asks which post this page is about.
chrome.runtime.onMessage.addListener((m, _sender, reply) => {
  if (m?.cmd !== "target") return;
  const id = xdlPermalink(location.href)?.tweet;
  const owners = [...(viewerOpen() ? document.querySelectorAll('[role="dialog"]') : []),
                  ...document.querySelectorAll("article")];
  reply(owners.filter(o => isViewer(o) || mediaOf(o).length).map(targetOf).find(t => t?.tweet === id) || null);
});
