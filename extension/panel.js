// Shared UI: mounted both in the X page (content.js) and in the toolbar popup (popup.js).
const XDL_QUALITIES = [["best", "Best"], ["1080", "1080p"], ["720", "720p"],
                       ["480", "480p"], ["360", "360p"]];

// X's three themes, copied from x.com. Status colours are ours: X's own red and green fail AA
// for small text on white. Every one below clears 4.5:1 on its panel background.
const XDL_THEMES = {
  light: { "--xdl-bg": "#fff", "--xdl-text": "#0f1419", "--xdl-text2": "#536471",
           "--xdl-border": "#eff3f4", "--xdl-line": "#cfd9de", "--xdl-err": "#c4161c", "--xdl-ok": "#0b7a4f",
           "--xdl-shadow": "rgba(101,119,134,.2) 0 0 15px, rgba(101,119,134,.15) 0 0 3px 1px" },
  dim:   { "--xdl-bg": "#15202b", "--xdl-text": "#f7f9f9", "--xdl-text2": "#8b98a5",
           "--xdl-border": "#38444d", "--xdl-line": "#38444d", "--xdl-err": "#ff8a80", "--xdl-ok": "#5cc98a",
           "--xdl-shadow": "rgba(255,255,255,.2) 0 0 15px, rgba(255,255,255,.15) 0 0 3px 1px" },
  dark:  { "--xdl-bg": "#000", "--xdl-text": "#e7e9ea", "--xdl-text2": "#71767b",
           "--xdl-border": "#2f3336", "--xdl-line": "#333639", "--xdl-err": "#ff8a80", "--xdl-ok": "#5cc98a",
           "--xdl-shadow": "rgba(255,255,255,.2) 0 0 15px, rgba(255,255,255,.15) 0 0 3px 1px" },
};

const XDL_CSS = `
.xdl-panel{width:320px;box-sizing:border-box;padding:12px 16px 16px;border-radius:16px;
  background:var(--xdl-bg);color:var(--xdl-text);box-shadow:var(--xdl-shadow);text-align:left;
  font:400 15px/20px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  -webkit-font-smoothing:antialiased}
/* X's page styles reach into anything we add, so reset what they touch */
.xdl-panel *{box-sizing:border-box;font-family:inherit;letter-spacing:normal;margin:0}
.xdl-panel button{font-family:inherit;text-align:center;-webkit-appearance:none;appearance:none}
.xdl-ico{display:flex;align-items:center;justify-content:center;flex:0 0 auto;padding:0;border:0;
  border-radius:9999px;background:transparent;color:var(--xdl-text);cursor:pointer}
.xdl-ico svg{display:block;fill:currentColor}
.xdl-ico:hover{background:color-mix(in srgb,var(--xdl-text) 10%,transparent)}
.xdl-head{display:flex;align-items:center;justify-content:space-between;min-height:36px;margin-bottom:12px}
.xdl-title{font-weight:700;font-size:20px;line-height:24px}
.xdl-x{width:36px;height:36px;margin-right:-8px}
.xdl-x svg{width:20px;height:20px}
.xdl-row{display:flex;gap:12px;margin-bottom:12px}
.xdl-row>.xdl-field{flex:1;min-width:0}
/* X's own form field: a bordered box with the label inside, top-left, and the value under it */
.xdl-field{position:relative;display:block;height:56px;border:1px solid var(--xdl-line);
  border-radius:4px;cursor:pointer}
.xdl-field:focus-within{border-color:var(--xdl-accent);box-shadow:inset 0 0 0 1px var(--xdl-accent)}
.xdl-flabel{position:absolute;top:8px;left:8px;right:32px;font-size:13px;line-height:16px;
  color:var(--xdl-text2);pointer-events:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.xdl-field:focus-within .xdl-flabel{color:var(--xdl-accent)}
.xdl-field select,.xdl-field input{position:absolute;inset:0;width:100%;height:100%;padding:24px 34px 0 8px;
  border:0;outline:0;border-radius:4px;background:transparent;color:var(--xdl-text);font-size:17px;
  line-height:24px;cursor:pointer;-webkit-appearance:none;appearance:none;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.xdl-field input{padding-right:8px}
.xdl-field input::placeholder{color:var(--xdl-text);opacity:1}
/* the native option list does not inherit the control's colours */
.xdl-field select option{background:var(--xdl-bg);color:var(--xdl-text)}
.xdl-chev{position:absolute;right:8px;top:50%;width:22px;height:22px;margin-top:-11px;
  fill:var(--xdl-text2);pointer-events:none}
.xdl-field:focus-within .xdl-chev{fill:var(--xdl-accent)}
.xdl-hint{font-size:13px;line-height:16px;color:var(--xdl-text2);margin:-4px 0 12px}
.xdl-folder{display:flex;align-items:center;gap:8px;margin-bottom:16px}
.xdl-folder>.xdl-field{flex:1;min-width:0}
.xdl-folder .xdl-field.custom input{padding-right:36px}
.xdl-reset{position:absolute;right:4px;top:50%;width:28px;height:28px;margin-top:-14px;
  color:var(--xdl-text2)}
.xdl-reset svg{width:16px;height:16px}
.xdl-pill{display:flex;align-items:center;justify-content:center;flex:0 0 auto;height:36px;
  padding:0 16px;border-radius:9999px;font-size:15px;font-weight:700;line-height:20px;cursor:pointer;
  white-space:nowrap;background:transparent;color:var(--xdl-text);border:1px solid var(--xdl-line)}
.xdl-pill:hover{background:color-mix(in srgb,var(--xdl-text) 10%,transparent)}
.xdl-go{display:flex;align-items:center;justify-content:center;width:100%;height:44px;padding:0 24px;
  border:1px solid transparent;border-radius:9999px;font-size:17px;font-weight:700;line-height:20px;
  cursor:pointer;background:var(--xdl-text);color:var(--xdl-bg)}
.xdl-go:hover{background:color-mix(in srgb,var(--xdl-text) 90%,var(--xdl-bg))}
.xdl-go.cancel{background:transparent;color:var(--xdl-err);border-color:var(--xdl-line)}
.xdl-go.cancel:hover{background:color-mix(in srgb,var(--xdl-err) 10%,transparent)}
.xdl-panel button:focus-visible{outline:2px solid var(--xdl-accent);outline-offset:2px}
.xdl-prog{margin-top:14px;display:none}
.xdl-bar{height:4px;border-radius:9999px;overflow:hidden;background:var(--xdl-border)}
.xdl-fill{height:100%;width:0;border-radius:9999px;transition:width .25s ease;background:var(--xdl-accent)}
.xdl-fill.busy{animation:xdl-pulse 1.1s ease-in-out infinite}
@keyframes xdl-pulse{50%{opacity:.45}}
.xdl-stat{display:flex;justify-content:space-between;gap:8px;margin-top:8px;font-size:13px;line-height:16px;
  color:var(--xdl-text2);font-variant-numeric:tabular-nums;white-space:nowrap}
.xdl-stat b{color:var(--xdl-text);font-weight:700}
/* long file names: two lines then an ellipsis, the full text in the tooltip */
.xdl-msg{margin-top:12px;font-size:13px;line-height:16px;color:var(--xdl-text2);overflow-wrap:anywhere;
  display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.xdl-msg:empty{display:none}
.xdl-msg.err{color:var(--xdl-err)}
.xdl-msg.ok{color:var(--xdl-ok)}
/* dropdown in document coordinates, so it scrolls with the page like X's own menus */
.xdl-pop{position:absolute;z-index:2147483000;animation:xdl-in .15s ease-out}
@keyframes xdl-in{from{opacity:0;transform:scale(.96)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.xdl-pop,.xdl-fill.busy{animation:none}.xdl-fill{transition:none}}
`;

// theme = { name: "light"|"dim"|"dark", accent?, font? } - read live off the page by content.js and
// replayed from storage by the popup.
function xdlPaint(el, theme) {
  const name = XDL_THEMES[theme?.name] ? theme.name : "dark";
  for (const [k, v] of Object.entries(XDL_THEMES[name])) el.style.setProperty(k, v);
  el.style.setProperty("--xdl-accent", theme?.accent || "#1d9bf0");
  if (theme?.font) el.style.fontFamily = theme.font;  // X's live font, whatever it is this year
  el.style.colorScheme = name === "light" ? "light" : "dark";  // native selects follow suit
  return name;
}

function xdlSheet(id, css) {
  if (!document.getElementById(id)) document.head.appendChild(h("style", { id, textContent: css }));
}

function h(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.flat());
  return e;
}

// X draws its action icons as filled 24x24 paths; this is its Share tray with the arrow turned
// down, so it reads as a sibling of Share rather than a copy of it
const XDL_ICON = "M12 16.41l-5.7-5.7 1.41-1.42L11 12.59V3h2v9.59l3.3-3.3 1.41 1.42L12 16.41zM21 15l-.02 3.51" +
  "c0 1.38-1.12 2.49-2.5 2.49H5.5C4.11 21 3 19.88 3 18.5V15h2v3.5c0 .28.22.5.5.5h12.98c.28 0 .5-.22.5-.5L19 15h2z";

const XDL_CLOSE = "M10.59 12L4.54 5.96l1.42-1.42L12 10.59l6.04-6.05 1.42 1.42L13.41 12l6.05 6.04-1.42 1.42L12 13.41" +
  "l-6.04 6.05-1.42-1.42L10.59 12z";
const XDL_CHEVRON = "M3.543 8.96l1.414-1.42L12 14.59l7.043-7.05 1.414 1.42L12 17.41 3.543 8.96z";

function xdlIcon(d = XDL_ICON, cls) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  if (cls) svg.setAttribute("class", cls);
  p.setAttribute("d", d);
  p.setAttribute("fill", "currentColor");
  svg.appendChild(p);
  return svg;
}

// Saved choices, loaded with the page and kept current, so opening a panel never waits on
// storage. Every panel and the popup write through chrome.storage, which reports back here.
let XDL_PREFS = null;
if (globalThis.chrome?.storage) {
  chrome.storage.local.get("prefs", r => { XDL_PREFS ??= r.prefs || {}; });
  chrome.storage.onChanged?.addListener((c, area) => {
    if (area === "local" && c.prefs) XDL_PREFS = c.prefs.newValue || {};
  });
}

// target = { url, tweet, kind: "gif"|"video"|"mixed"|"image", images?: [original-size photo
// URLs], items?: take only the post's first N videos }. onClose adds a close button.
function buildPanel(target, onClose) {
  xdlSheet("xdl-panel-style", XDL_CSS);  // first open pays for the panel's CSS, not page load
  let prefs = {};
  let running = false;
  const fmtSel = h("select"), qSel = h("select");
  const fill = (sel, items) => sel.replaceChildren(...items.map(([v, t]) => h("option", { value: v, textContent: t })));
  fill(fmtSel, [["mp4", "MP4"], ["gif", "GIF"]]);
  fill(qSel, XDL_QUALITIES);
  const field = (label, control, ...extra) =>
    h("label", { className: "xdl-field" }, control, h("span", { className: "xdl-flabel", textContent: label }), ...extra);
  const fmtLbl = field("Format", fmtSel, xdlIcon(XDL_CHEVRON, "xdl-chev"));
  const qLbl = field("Quality", qSel, xdlIcon(XDL_CHEVRON, "xdl-chev"));
  const images = target.images || [];
  const row = h("div", { className: "xdl-row" }, fmtLbl, qLbl);
  const hint = h("div", { className: "xdl-hint", textContent: xdlHint(target.kind, images.length) });
  const msg = h("div", { className: "xdl-msg", role: "status", ariaLive: "polite" });
  const go = h("button", { className: "xdl-go", textContent: "Download" });
  const barFill = h("div", { className: "xdl-fill" });
  const statL = h("span"), statR = h("span");
  // a readOnly input never fires click from the keyboard; Browse is the reachable route
  const destIn = h("input", { placeholder: "Desktop", readOnly: true, tabIndex: -1,
                              title: "Click to choose a folder" });
  const browse = h("button", { className: "xdl-pill", textContent: "Browse", title: "Choose a folder" });
  const reset = h("button", { className: "xdl-ico xdl-reset", title: "Back to Desktop", ariaLabel: "Back to Desktop" },
                  xdlIcon(XDL_CLOSE));
  const destField = h("div", { className: "xdl-field" }, destIn,
                      h("span", { className: "xdl-flabel", textContent: "Save to" }), reset);
  const prog = h("div", { className: "xdl-prog" },
    h("div", { className: "xdl-bar" }, barFill), h("div", { className: "xdl-stat" }, statL, statR));

  // a post's kind never changes while its panel is open, so a field it does not need can go
  // entirely and let the other one take the row
  const sync = () => {
    const f = xdlFormatFor(target.kind, prefs);
    fmtLbl.style.display = f.showFormat ? "" : "none";
    qLbl.style.display = f.showQuality ? "" : "none";
    row.style.display = f.showFormat || f.showQuality ? "" : "none";  // photos have neither
    if (f.showFormat) fmtSel.value = f.fmt;
  };
  const fmtKey = target.kind === "gif" ? "fmtGif" : "fmtVideo";
  const save = () => chrome.storage.local.set({ prefs });

  fmtSel.onchange = () => { prefs[fmtKey] = fmtSel.value; save(); };
  qSel.onchange = () => { prefs.quality = qSel.value; save(); };

  // The box shows the folder's name - the end of a path is the part that tells folders apart,
  // and the start is what an overflowing box would show. The full path is in the tooltip.
  // quiet: restoring what storage just handed us is not a change, so do not write it back
  let dest = "";
  const setDest = (v, quiet) => {
    dest = (v || "").trim();
    destIn.value = dest ? folder(dest) : "";
    destIn.title = dest || "Click to choose a folder";
    reset.style.display = dest ? "" : "none";
    destField.classList.toggle("custom", !!dest);
    if (!quiet) { prefs.dest = dest; save(); }
  };

  const size = b => b == null ? "" : b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB`
    : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`;
  const clock = t => `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, "0")}`;
  const folder = p => (p || "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "Desktop";

  // show() runs on every progress frame (4/sec): skip DOM writes when nothing moved
  const set = (el, prop, v) => { if (el["_" + prop] !== v) el[prop] = el["_" + prop] = v; };

  const show = s => {
    if (s.state === "picked") {
      if (s.dest) setDest(s.dest);  // empty means the dialog was cancelled: keep what we had
      return;
    }
    const st = xdlStatusFor(s, target.tweet);
    if (!st.mine && !st.running) s = { state: "idle" };  // another post's finished job: not ours
    running = st.running;
    set(go, "textContent", running ? "Cancel" : "Download");
    go.classList.toggle("cancel", running);
    const live = running && s.pct != null;
    if (prog._live !== live) prog.style.display = (prog._live = live) ? "block" : "none";
    barFill.classList.toggle("busy", live && s.stage === "processing");
    if (live) {
      const pct = `${s.pct}%`;
      if (barFill._pct !== pct) barFill.style.width = barFill._pct = pct;
      const whole = `${Math.round(s.pct)}%`, rest = s.total ? ` of ${size(s.total)}` : "";
      if (statL._txt !== whole + rest) {
        statL._txt = whole + rest;
        statL.replaceChildren(h("b", { textContent: whole }), rest);
      }
      set(statR, "textContent",
        [s.speed && `${size(s.speed)}/s`, s.eta != null && `${clock(s.eta)} left`].filter(Boolean).join("  ·  "));
    }
    set(msg, "className", "xdl-msg" + (s.state === "done" ? " ok" : s.state === "error" ? " err" : ""));
    set(msg, "title", s.state === "done" || s.state === "error" ? s.msg || "" : "");
    set(msg, "textContent", s.state === "idle" ? ""
      : running && !st.mine ? "Another download is running"
      : s.state === "done" ? `Saved to ${folder(s.dir)}: ${s.msg}`
      : live ? s.label || "Downloading" : s.msg || "");
  };

  let port = null;
  const connect = () => {
    port = chrome.runtime.connect({ name: "xdl" });
    port.onMessage.addListener(show);
    port.onDisconnect.addListener(() => (port = null));
    return port;
  };
  connect();

  // the background worker sleeps when idle; reconnect if this port died with it.
  // shortcut: no destroyed flag - every post() caller is a handler on a node a closed panel has
  // already detached. Add one if anything ever posts from a timer.
  const post = m => {
    try { (port || connect()).postMessage(m); } catch { connect().postMessage(m); }
  };

  destIn.onclick = browse.onclick = () => post({ cmd: "pick" });
  reset.onclick = () => setDest("");

  go.onclick = () => {
    if (running) return post({ cmd: "cancel" });
    set(msg, "className", "xdl-msg");    // through set(), or the cache goes stale and a
    set(msg, "textContent", "starting..."); // repeat of the last message would be skipped
    barFill.style.width = barFill._pct = "0%";
    post({ url: target.url, tweet: target.tweet, fmt: xdlFormatFor(target.kind, prefs).fmt,
           quality: qSel.value, dest, images, video: target.kind !== "image", items: target.items || 0 });
  };

  sync();
  const apply = p => {
    prefs = { ...p };
    if (prefs.quality) qSel.value = prefs.quality;
    setDest(prefs.dest, true);
    sync();
  };
  // warm cache: the panel's first frame already shows your choices, no flash of defaults
  if (XDL_PREFS) apply(XDL_PREFS);
  else chrome.storage.local.get("prefs", ({ prefs: p }) => apply(p || {}));

  const el = h("div", { className: "xdl-panel", role: "dialog", ariaLabel: "Download media" },
    h("div", { className: "xdl-head" },
      h("span", { className: "xdl-title", textContent: "Download" }),
      onClose ? h("button", { className: "xdl-ico xdl-x", title: "Close", ariaLabel: "Close",
                              onclick: onClose }, xdlIcon(XDL_CLOSE)) : []),
    row,
    hint.textContent ? hint : [],
    h("div", { className: "xdl-folder" }, destField, browse),
    go, prog, msg);
  // a closed panel must drop its port, or the service worker never goes idle again
  el.xdlDestroy = () => { port?.disconnect(); port = null; };
  return el;
}
