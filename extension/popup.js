// The toolbar popup: the same panel, for the post open in this tab. It is the fallback for when
// X's layout hides the in-page icon. It cannot read the page's theme, so content.js saves the
// last one it painted; before any visit to X it follows the OS.
const apply = (el, theme) => {
  const name = xdlPaint(el, theme);
  document.body.style.background = getComputedStyle(el).getPropertyValue("--xdl-bg");
  document.documentElement.style.colorScheme = name === "light" ? "light" : "dark";
};

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const link = xdlPermalink(tab?.url);
  let el;
  if (link) {
    // the page knows whether it is a GIF; without an answer (icon script not running) assume video
    const target = await chrome.tabs.sendMessage(tab.id, { cmd: "target" }).catch(() => null);
    el = buildPanel(target || { ...link, kind: "video" });
  } else {
    xdlSheet("xdl-panel-style", XDL_CSS);
    el = h("div", { className: "xdl-panel" },
      h("div", { className: "xdl-msg", textContent: "Open a post with a video, GIF or image to download it." }));
  }
  apply(el, { name: matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark" });
  document.body.appendChild(el);
  chrome.storage.local.get("theme", ({ theme }) => theme && apply(el, theme));
})();
