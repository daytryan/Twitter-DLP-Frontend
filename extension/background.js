// Relays panel ports <-> the native host. Chrome starts the host process on connect and reaps
// it when the port closes, so nothing is running between downloads.
importScripts("util.js");  // XDL_NEEDS_LOGIN

const HOST = "com.xdl.bridge";
const NOT_INSTALLED = "Native host not installed — run install.bat";
const ui = new Set();
let host = null;
let cancelling = false;
let last = { state: "idle", msg: "" };

function broadcast(m) {
  if (xdlRemember(m)) last = m;  // a folder pick is not state to replay to the next panel
  for (const p of ui) try { p.postMessage(m); } catch { ui.delete(p); }
}

chrome.runtime.onConnect.addListener(port => {
  ui.add(port);
  port.onDisconnect.addListener(() => ui.delete(port));
  port.postMessage(last);  // catch up a panel that was just opened mid-download
  port.onMessage.addListener(m => (m.cmd === "cancel" ? cancel() : start(m, port)));
});

// The host cleans up its temp folder and exits on its own, so ask rather than kill the port.
function cancel() {
  if (!host) return;
  cancelling = true;
  broadcast({ ...last, state: "running", msg: "cancelling..." });
  try { host.postMessage({ cmd: "cancel" }); } catch { host.disconnect(); }
}

// yt-dlp cannot read this browser's cookies itself: the DB is locked while the browser runs and
// app-bound encrypted on Windows. In here the live jar is just an API call.
async function xCookies() {
  const rows = [];
  for (const domain of ["x.com", "twitter.com"]) {
    for (const c of await chrome.cookies.getAll({ domain })) {
      rows.push([c.domain, c.hostOnly ? "FALSE" : "TRUE", c.path, c.secure ? "TRUE" : "FALSE",
                 Math.floor(c.expirationDate || 0), c.name, c.value].join("\t"));
    }
  }
  return rows.length ? "# Netscape HTTP Cookie File\n" + rows.join("\n") + "\n" : "";
}

// shortcut: cookies are fetched only after a login-shaped failure, so ordinary downloads never
// put session cookies on disk. Always attach them if the extra round trip ever matters.
async function retryWithLogin(job, failure) {
  broadcast({ state: "running", tweet: job.tweet, msg: "needs your login - retrying with cookies..." });
  const cookies = await xCookies();
  // not signed in here: say what fixes it, not yt-dlp's advice about command-line flags
  if (!cookies) return broadcast({ ...failure, msg: "Log in to X in this browser to download this post." });
  start({ ...job, cookies });
}

function start(job, port) {
  // shortcut: one download at a time; give `host` a Map keyed by tweet if a queue is wanted
  if (host) {
    // answer only the panel that asked; the host may be busy with a folder window, not a job
    const busy = last.state === "running" ? { ...last, msg: "another download is running" }
      : { state: "error", msg: "Close the folder window first" };
    return port ? port.postMessage(busy) : broadcast(busy);
  }
  cancelling = false;
  const retried = !!job.cookies;  // read now: the jar is dropped off `job` below
  const h = chrome.runtime.connectNative(HOST);
  host = h;
  h.onMessage.addListener(m => {
    if (!cancelling && xdlRetryAfterUpdate(m, job)) {  // yt-dlp was just updated: try once more
      host = null;
      h.disconnect();
      return start({ ...job, updated: true });
    }
    if (m.state === "error" && !job.cmd && XDL_NEEDS_LOGIN.test(m.msg)) {
      if (!retried) {
        host = null;
        h.disconnect();
        return retryWithLogin(job, m);
      }
      m = { ...m, msg: "X won't share this post even with your login - it may be from a protected account." };
    }
    broadcast(m);
    if (m.state !== "running") { host = null; h.disconnect(); }  // done: let Chrome reap the host
  });
  h.onDisconnect.addListener(() => {
    if (host !== h) return;  // we hung up on purpose after a finished job
    host = null;
    if (cancelling) {
      cancelling = false;
      return broadcast({ state: "cancelled", tweet: job.tweet, msg: "Cancelled" });
    }
    const err = chrome.runtime.lastError?.message || "";
    broadcast({ state: "error", tweet: job.tweet,
                msg: /not found|forbidden|Access/i.test(err) ? NOT_INSTALLED
                     : err || "download host stopped unexpectedly" });
  });
  h.postMessage(job);
  // postMessage already serialised the jar to the host, but the listener above pins `job` for the
  // whole download - so session secrets would sit in the worker until it ends.
  job.cookies = null;
  if (!job.cmd) broadcast({ state: "running", tweet: job.tweet, msg: "starting..." });  // a folder pick is not a job
}
