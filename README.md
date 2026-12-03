# X video, GIF & image downloader (Chrome extension)

Adds a **download icon** to every post on X (x.com / twitter.com) that has a video, a GIF or
photos, between Bookmark and Share, and to the full-screen video and photo viewers. Click it,
pick a format and quality (photos need neither), and the file lands on your Desktop or in a
folder you choose. The icon and panel follow X's own look: Default, Dim or
Lights out, your accent colour, X's font.

It's a thin UI over [yt-dlp](https://github.com/yt-dlp/yt-dlp) + ffmpeg running on your own
machine (photos come straight from X's image server): nothing is uploaded anywhere, and
there's no server or account.

## How it works

```
X page  ──►  extension  ──►  Chrome native messaging  ──►  native_host.py  ──►  yt-dlp + ffmpeg
(icon)       (background.js)                               (one process per download)
```

- The **extension** puts the icon in each post's action row and draws the panel.
- **`background.js`** relays your choices to a local helper via Chrome's native messaging.
  Chrome starts the helper on demand and stops it when the download ends, so nothing runs in
  the background between downloads.
- **`native_host.py`** downloads with yt-dlp into a temp folder, then moves each MP4 into your
  folder or converts it to a GIF with ffmpeg, and streams progress back to the panel.
- **Photos** skip yt-dlp: the helper fetches each one from X's image server
  (`pbs.twimg.com`) at its original size. It refuses any other address.
- If a post needs you to be logged in (NSFW, protected accounts you follow), the extension
  retries once with this browser's X cookies. They're written to a temp file only for that
  download and deleted right after.
- If X changes something and yt-dlp can't read posts any more, the helper updates yt-dlp
  (`pip install -U yt-dlp`) and retries once on its own. It only counts as fixed if a newer
  version actually arrived.
- The icon is placed by the page's structure (an action row of icon buttons, with Share as its
  last menu), not by X's internal names, so it survives most redesigns. If no usable row is
  found, a small download button appears on the video or photo itself instead.

## Requirements

- **Windows** (the installer registers via the Windows registry)
- **Python 3.8+** with the `py` launcher (<https://www.python.org/downloads/>; the installer adds
  `py` by default; also tick "Add python.exe to PATH")
- **ffmpeg** on your PATH: `winget install Gyan.FFmpeg`, then open a new terminal. GIF
  downloads need it.
- Chrome, Edge, Brave or Chromium

`yt-dlp` is installed for you by the setup script.

## Setup

1. **Run `install.bat`** (double-click it). It will:
   - `pip install -U yt-dlp`
   - write `host.bat` and `com.xdl.bridge.json` pointing at this folder
   - register the native host for every Chromium browser it finds
   - warn you if ffmpeg is missing
2. **Load the extension:** `chrome://extensions` → turn on **Developer mode** → **Load
   unpacked** → select the `extension/` folder inside this directory.
3. Open X (reload any X tabs that were already open). Posts with a video, GIF or photo now
   have a download icon next to Share. The toolbar
   popup (click the extension's icon) also works on a post's own page, and is the fallback if
   X's layout ever hides the in-page icon.

Don't move this folder after installing: the registered paths point here. If you move it, run
`install.bat` again.

This is separate from the YouTube downloader extension: its own helper (`com.xdl.bridge`), its
own settings. Installing or updating one never touches the other.

## Using it

- **Format**: `MP4` or `GIF`. GIF posts start on GIF, video posts on MP4, and your choice
  is remembered separately for each.
  - X stores GIFs as silent MP4s. Choosing **GIF** converts to a real, looping `.gif` at the
    original size and frame rate (capped at 50 fps, the fastest browsers play GIFs). Real
    GIFs are bigger than the MP4.
  - A post with **both** a GIF and a video (often a GIF quoting a video) has no Format
    choice: GIFs save as `.gif`, videos as `.mp4`.
- **Quality**: Best, 1080p, 720p, 480p, 360p. It's measured on the video's shorter side, so a
  720×1280 phone video counts as 720p. You get the best version at or below your pick (or
  the nearest one above it if the video has nothing smaller). Hidden on GIF posts, which X
  keeps in one size.
- **Save to**: click the box or **Browse** to pick a folder; the **×** resets to Desktop.
  Remembered.
- A post with several videos downloads **all** of them, with progress showing "2 of 3".
- **Quote posts**: the icon saves the post you clicked, not what is inside the quoted post's
  box. If the post has no video, GIF or photo of its own, it saves the quoted post's, since
  that is all there is.
- **Photos** save at the size they were uploaded, as `.jpg` or `.png`, named
  `<account> [<post id>].jpg`. The icon saves **every** photo in the post. Several photos go into a folder of their own inside your Save-to folder, named
  `<account> [<post id>]`, with the files numbered ` 1`, ` 2`, ... in post order; a single photo
  is saved loose. A post with photos and a video saves both, and the panel says so.
- One download at a time. Opening another post's panel while one runs says so, and its
  Cancel button stops the running one.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Native host not installed" | Run `install.bat`. Make sure you loaded the extension from *this* folder's `extension/`. |
| Downloads fail with "yt-dlp is probably out of date" | The automatic update didn't help (no newer yt-dlp yet, or pip couldn't reach the internet). Try again later, or run `install.bat`. |
| "ffmpeg not found" | Install it (`winget install Gyan.FFmpeg`), then restart the browser so it sees the new PATH. |
| "No video, GIF or image found in this post" | The post is text only, or links to a video on another site. |
| "Log in to X in this browser" | The post needs an account: sign in to X in this browser and try again. |
| Icon missing on a post | Reload the tab. If it's still missing, use the toolbar popup on the post's own page; it doesn't depend on X's layout. |
| Nothing happens after moving the folder | Re-run `install.bat` from the new location. |

## What's in this folder

| File | Purpose |
| --- | --- |
| `install.bat` / `install.py` | One-time setup: installs yt-dlp, registers the native host |
| `native_host.py` | The download helper Chrome runs per job (`python native_host.py --check-opts` / `--selftest` to test it) |
| `extension/` | The unpacked Chrome extension (load this at `chrome://extensions`) |
| `extension-id.txt` | The pinned extension ID, used to lock the native host to this extension |
| `test.js` | Tests for the extension's logic: `node test.js` |

`host.bat` and `com.xdl.bridge.json` are generated by the installer on each PC.

## Uninstall

1. Remove the extension at `chrome://extensions`.
2. Delete the registry key `HKCU\Software\<browser>\NativeMessagingHosts\com.xdl.bridge` for
   each browser (e.g. `...\Google\Chrome\...`).
3. Delete this folder.
