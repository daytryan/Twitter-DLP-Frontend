"""Chrome native-messaging host: one X download per process, exits when the job ends.

Chrome starts this on demand (extension/background.js connects) and reaps it when the
port closes, so nothing has to be running in the background.  Register it: install.bat
"""
# Chrome spawns a whole process per connection, so every import here is paid on a folder pick too.
import json, os, re, struct, sys, threading, time

DESKTOP = os.path.join(os.path.expanduser("~"), "Desktop")

# The protocol owns real stdout — anything yt-dlp or a library prints would corrupt a frame.
PIPE = sys.stdout.buffer
sys.stdout = sys.stderr

SENT = [0.0]
LOCK = threading.Lock()
TWEET = [None]  # every frame names its tweet, so a panel can tell its job from another's


def send(**obj):
    data = json.dumps({"tweet": TWEET[0], **obj}).encode()
    with LOCK:  # two threads write here; a torn frame would desync the protocol
        SENT[0] = time.monotonic()
        PIPE.write(struct.pack("@I", len(data)) + data)
        PIPE.flush()


def recv(stream=None):
    stream = stream or sys.stdin.buffer
    head = stream.read(4)
    if len(head) < 4:
        return None
    return json.loads(stream.read(struct.unpack("@I", head)[0]))


STAGE = ["Working"]  # last named step, so the keepalive can repeat it
STOP = threading.Event()  # only check_opts sets this; a real job runs to os._exit

# yt-dlp's shapes for "X changed and my extractor is stale" — the one failure a user can
# actually fix, and it reads like a random error unless we say so.
# "Error(s) while querying API" is left out on purpose: X sends it for rate limits too.
STALE = re.compile(r"unable to extract|requested format is not available", re.I)

# yt-dlp's wording for "this post has nothing for us": a photo-only post, or one whose card links
# off X (which the twitter-only extractor list then refuses)
NOTHING = re.compile(r"no video could be found|no suitable extractor found", re.I)


NONE_FOUND = "No video, GIF or image found in this post"


def friendly(msg):
    return NONE_FOUND if NOTHING.search(msg) else msg


# The one thing fetched besides the post itself: X's photo CDN, at original size. The list comes
# from the page, so nothing else gets through - no other host, no file:, no extra parameters.
IMAGE = re.compile(r"https://pbs\.twimg\.com/media/[A-Za-z0-9_-]+\?format=(jpg|png)&name=orig")


def images_of(job):
    urls = job.get("images")
    if not isinstance(urls, list):
        return []
    return list(dict.fromkeys(u for u in urls if isinstance(u, str) and IMAGE.fullmatch(u)))


def post_name(job):
    """<account> [<post id>]: names a post's photos, and the folder several of them go in.
    Built only from checked pieces of the job, so nothing from the page reaches a path."""
    user = re.match(r"https://x\.com/([A-Za-z0-9_]{1,15})/status/", str(job.get("url")))
    tweet = str(job.get("tweet"))
    return f"{user.group(1) if user else 'X'} [{tweet if re.fullmatch('[0-9]+', tweet) else 'post'}]"


def image_name(job, i, n, url):
    """<post name> <n>.<ext>: a folder of them sorts by account, then post, then order."""
    return f"{post_name(job)}{f' {i}' if n > 1 else ''}.{IMAGE.fullmatch(url).group(1)}"


def build_opts(quality, items=0):
    # "b" is a progressive mp4 with audio in it; X's GIFs have no audio, which "b*" catches.
    # res is yt-dlp's shorter side, so a 720x1280 phone video counts as 720p.
    cap = [] if quality == "best" else [f"res:{quality}"]
    opts = {"format": "b/bv*+ba/b*", "format_sort": [*cap, "proto:https"],
            "merge_output_format": "mp4", "allowed_extractors": ["twitter.*"]}
    if type(items) is int and items > 0:
        # For a post that quotes another, yt-dlp lists the post's own videos first and the quoted
        # post's after them (read in its twitter extractor, 2026.11.23). The first N are its own.
        # shortcut: by position, not by id - if yt-dlp ever reorders this, match on media ids.
        opts["playlist_items"] = f"1:{items}"
    return opts


def media_kind(url):
    # yt-dlp does not keep X's animated_gif type; the CDN path is the tell
    return "gif" if "/tweet_video/" in (url or "") else "video"


def target_ext(kind, fmt):
    return fmt if fmt in ("mp4", "gif") else ("gif" if kind == "gif" else "mp4")


FFMPEG = "ffmpeg"
# browsers stretch GIF frame delays under 2/100s, so faster sources are capped at 50fps
FPS = "fps='min(source_fps,50)'"


def gif_args(src, palette, dst):
    """Two passes, so memory stays flat: a one-pass split/palettegen graph buffers every frame
    until the palette exists - ~107 MB per second of 720p, gigabytes for a two-minute clip."""
    base = [FFMPEG, "-y", "-v", "error", "-i", src]
    return ([*base, "-vf", f"{FPS},palettegen=stats_mode=diff", palette],
            [*base, "-i", palette, "-lavfi", f"{FPS}[x];[x][1:v]paletteuse=dither=sierra2_4a",
             "-loop", "0", dst])


def keepalive():
    """Long ffmpeg steps send nothing for minutes.

    Chrome evicts an idle MV3 service worker after ~30s, and that tears down this port —
    which reads here as EOF, i.e. a cancel, deleting parts of an all-but-finished download.
    A trickle of traffic keeps the worker awake; the panel ignores repeats.
    """
    while not STOP.wait(5):
        if time.monotonic() - SENT[0] >= 15:
            send(state="running", stage="processing", label=STAGE[0], pct=100)


def pick_folder():
    """Native folder dialog. tkinter is stdlib, so this costs no extra dependency."""
    import tkinter
    from tkinter import filedialog
    root = tkinter.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    try:
        return filedialog.askdirectory(title="Download folder", initialdir=DESKTOP)
    finally:
        root.destroy()


LAST = [0.0]
CANCEL = threading.Event()
CONV = [None]  # the running ffmpeg pass, so cancel can kill it
JAR = [None]   # the session-cookie file of a login retry, removed on every way out


UPDATING = threading.Event()  # pip is replacing yt-dlp: a cancel must wait, not kill it mid-install


class Cancelled(Exception):
    pass


def wants_update(msg, job):
    """X changed and yt-dlp's extractor is stale: update once, then let the extension retry."""
    return bool(STALE.search(msg)) and not job.get("updated")


def update_ytdlp():
    """True only if a newer yt-dlp actually landed: pip exits 0 when there was nothing to get,
    and a retry on the same version would just fail the same way."""
    import subprocess
    from importlib.metadata import version
    UPDATING.set()
    try:
        before = version("yt-dlp")
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "-U", "yt-dlp"],
                       stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, timeout=180)
        return version("yt-dlp") != before  # read from disk again, not the module in memory
    except Exception:
        return False
    finally:
        UPDATING.clear()


def kill_tree(proc):
    """Kill a child and everything it started. `ffmpeg` on PATH can be a launcher shim
    (Chocolatey's is): killing only the shim leaves the real ffmpeg writing into the user's folder."""
    if os.name == "nt":
        import subprocess
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    proc.kill()  # no-op if taskkill already got it; the whole job off Windows
    proc.wait()


def remove(path, tree=False):
    """Windows keeps a file locked for a moment after its process dies, so retry briefly."""
    import shutil
    for _ in range(20):
        try:
            shutil.rmtree(path) if tree else os.remove(path)
            return
        except FileNotFoundError:
            return
        except OSError:
            time.sleep(0.1)


def label(info):
    n, i = (info or {}).get("n_entries"), (info or {}).get("playlist_index")
    return f"Downloading {i} of {n}" if n and n > 1 and i else "Downloading"


def hook(d):
    """yt-dlp calls this many times a second; send structured numbers, throttled."""
    if CANCEL.is_set():
        raise Cancelled  # unwinds yt-dlp from inside its own loop, which closes the .part file
    if d["status"] == "downloading":
        now = time.monotonic()
        if now - LAST[0] < 0.25:
            return
        LAST[0] = now
        total = d.get("total_bytes") or d.get("total_bytes_estimate")
        done = d.get("downloaded_bytes") or 0
        send(state="running", stage="downloading", label=label(d.get("info_dict")),
             done=done, total=total, pct=round(done / total * 100, 1) if total else None,
             speed=d.get("speed"), eta=d.get("eta"))
    elif d["status"] == "finished":
        LAST[0] = 0.0
        send(state="running", stage="downloading", label=label(d.get("info_dict")), pct=100)


def pp_hook(d):
    if d.get("postprocessor") == "Merger" and d["status"] == "started":  # HLS fallback only
        STAGE[0] = "Merging video + audio"
        send(state="running", stage="processing", label=STAGE[0], pct=100)


def finished(info):
    """(filepath, kind) for every file yt-dlp wrote, in tweet order."""
    for e in info.get("entries") or [info]:
        for d in (e or {}).get("requested_downloads") or []:
            url = d.get("url") or next((f.get("url") for f in d.get("requested_formats") or []), "")
            yield d["filepath"], media_kind(url)


def convert(src, dst):
    """src -> dst as a palette GIF. Both live in the job's temp folder: the caller moves the
    finished GIF into place, so a failed or cancelled one never touches the user's folder."""
    import subprocess
    # a fixed palette name: ffmpeg reads "%d" in an image file's name as a frame-number pattern,
    # so a post title must never be part of it ("100%done" broke the conversion)
    for args in gif_args(src, os.path.join(os.path.dirname(dst), "palette.png"), dst):
        try:
            CONV[0] = subprocess.Popen(args, stdin=subprocess.DEVNULL,
                                       stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        except FileNotFoundError:
            raise RuntimeError("ffmpeg not found - install it (winget install Gyan.FFmpeg), "
                               "then restart the browser") from None
        # main() sets CANCEL then kills CONV; we set CONV then check CANCEL - one of us sees it
        if CANCEL.is_set():
            kill_tree(CONV[0])
        err = CONV[0].communicate()[1]
        if CANCEL.is_set():
            raise Cancelled
        if CONV[0].returncode:
            raise RuntimeError("GIF conversion failed: " + err.decode(errors="replace").strip()[-150:])


def fetch(url, dst, i, n):
    """One photo to dst, reporting progress the way a video download does."""
    import urllib.error, urllib.request
    label = "Downloading image" + (f" {i} of {n}" if n > 1 else "")
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}),
                                    timeout=30) as r, open(dst, "wb") as f:
            total, done = int(r.headers.get("Content-Length") or 0), 0
            while chunk := r.read(65536):
                if CANCEL.is_set():
                    raise Cancelled
                f.write(chunk)
                done += len(chunk)
                send(state="running", stage="downloading", label=label, done=done, total=total or None,
                     pct=round(done / total * 100, 1) if total else None)
    except urllib.error.URLError as e:
        why = f"HTTP {e.code}" if hasattr(e, "code") else e.reason
        raise RuntimeError(f"Image {i} could not be downloaded: {why}") from None


def download(job, dest):
    import shutil, tempfile

    tmp = None
    threading.Thread(target=keepalive, daemon=True).start()
    try:
        images, files = images_of(job), []
        tmp = tempfile.mkdtemp(prefix="xdl-")  # nothing is built in the user's folder
        if job.get("video", True):  # the panel sends False for a post that is only photos
            import yt_dlp  # ~225ms; inside the try so a broken install reports instead of hanging
            opts = {**build_opts(job.get("quality", "best"), job.get("items")),
                    "outtmpl": os.path.join(tmp, "%(title).80B [%(id)s].%(ext)s"),
                    "progress_hooks": [hook], "postprocessor_hooks": [pp_hook],
                    "noprogress": True, "quiet": True, "no_warnings": True}
            if job.get("cookies"):
                # The extension sends its live cookie jar: the browser's own DB is locked while it
                # runs and app-bound encrypted on Windows, so cookiesfrombrowser fails.
                fd, JAR[0] = tempfile.mkstemp(prefix="xdl-cookies-", suffix=".txt")
                with os.fdopen(fd, "w", encoding="utf8") as f:
                    f.write(job["cookies"])
                opts["cookiefile"] = JAR[0]
            try:
                with yt_dlp.YoutubeDL(opts) as ydl:
                    files = list(finished(ydl.extract_info(job["url"])))
            except Exception as e:
                # a post taken for a video one that turns out to hold only photos still saves those
                if not images or CANCEL.is_set() or not NOTHING.search(str(e)):
                    raise
        out = []
        for i, (src, kind) in enumerate(files, 1):
            stem = os.path.splitext(os.path.basename(src))[0]
            if target_ext(kind, job.get("fmt", "mp4")) == "gif":
                STAGE[0] = "Converting to GIF" + (f" ({i} of {len(files)})" if len(files) > 1 else "")
                send(state="running", stage="processing", label=STAGE[0], pct=100)
                convert(src, os.path.join(tmp, stem + ".gif"))
                shutil.move(os.path.join(tmp, stem + ".gif"), os.path.join(dest, stem + ".gif"))
                out.append(stem + ".gif")
            else:
                shutil.move(src, os.path.join(dest, os.path.basename(src)))
                out.append(os.path.basename(src))
        # every photo first, then all of them into place: a failed one leaves no half set behind
        names = [image_name(job, i, len(images), u) for i, u in enumerate(images, 1)]
        for i, (u, name) in enumerate(zip(images, names), 1):
            fetch(u, os.path.join(tmp, name), i, len(images))
        # several photos get a folder of their own, so a post's set stays together and the
        # chosen folder stays tidy (the user's call, 2026-12-02); one photo stays loose
        into = os.path.join(dest, post_name(job)) if len(names) > 1 else dest
        os.makedirs(into, exist_ok=True)
        for name in names:
            shutil.move(os.path.join(tmp, name), os.path.join(into, name))
        if not out + names:
            raise RuntimeError(NONE_FOUND)
        if len(names) > 1 and not out:
            saved = f"{post_name(job)} ({len(names)} images)"
        else:
            saved = (out + names)[0] if len(out + names) == 1 else f"{len(out + names)} files"
        send(state="done", msg=saved, dir=dest)
    except Exception as e:
        if CANCEL.is_set() or isinstance(e, Cancelled) or "Cancelled" in type(e).__name__:
            return  # main() is waiting to clean up and exit; the extension reports the cancel
        clean = re.sub(r"\x1b\[[0-9;]*m", "", str(e)).replace("ERROR: ", "")  # yt-dlp colours these
        if JAR[0]:
            remove(JAR[0])  # not on disk through a minutes-long update
        updated = False
        if wants_update(clean, job):
            STAGE[0] = "X changed something - updating yt-dlp"
            send(state="running", stage="processing", label=STAGE[0], pct=100)
            updated = update_ytdlp()
        if updated:
            # this process already imported the old yt-dlp; a fresh host loads the new one
            send(state="error", msg=clean[:200], retry=True)
        else:
            hint = " - yt-dlp is probably out of date: run install.bat again" if STALE.search(clean) else ""
            send(state="error", msg=friendly(clean)[:200] + hint)
    finally:
        if JAR[0]:
            remove(JAR[0])  # session cookies must not linger in temp
        if tmp:
            remove(tmp, tree=True)
    if not CANCEL.is_set():
        os._exit(0)  # frames are flushed as they are sent


def main():
    job = recv()
    if not job:
        return
    if job.get("cmd") == "pick":
        return send(state="picked", dest=pick_folder() or "")
    TWEET[0] = job.get("tweet")
    if job.get("dest"):
        # normpath: the folder dialog hands back forward slashes on Windows
        dest = os.path.normpath(os.path.expanduser(job["dest"]))
        if not os.path.isdir(dest):
            return send(state="error", msg=f"Folder not found: {dest}")
    else:
        dest = DESKTOP
        os.makedirs(dest, exist_ok=True)
    worker = threading.Thread(target=download, args=(job, dest), daemon=True)
    worker.start()
    # main thread stays free to hear "cancel", or EOF when the browser drops the port
    recv()
    CANCEL.set()
    if CONV[0]:
        kill_tree(CONV[0])  # the worker sees Cancelled and cleans its temp folder
    # let it close its files first: Windows will not delete open ones. An update in progress is
    # waited out: killing pip mid-install would break yt-dlp for every download after this one.
    worker.join(timeout=None if UPDATING.is_set() else 15)
    if worker.is_alive() and os.name == "nt":
        # stuck in a network read, or yt-dlp's own ffmpeg is running: take the whole tree down.
        # taskkill skips the worker's finally, so the cookie file goes first; yt-dlp has read it.
        if JAR[0]:
            remove(JAR[0])
        import subprocess
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(os.getpid())],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    os._exit(1)


def check_opts():
    """The half of selftest needing no network: option building and classification.

    Run alone with:  python native_host.py --check-opts
    """
    global FFMPEG, PIPE
    o = build_opts("720")
    assert o["format"] == "b/bv*+ba/b*", o["format"]
    assert o["format_sort"] == ["res:720", "proto:https"], o  # beats the extractor's proto:m3u8
    assert build_opts("best")["format_sort"] == ["proto:https"]
    assert o["merge_output_format"] == "mp4"
    assert o["allowed_extractors"] == ["twitter.*"]  # never follow a tweet's link off X
    assert "noplaylist" not in o  # a multi-video tweet downloads every item
    # a post that quotes another: yt-dlp lists its own videos first, then the quoted post's, so
    # "the first N" keeps the download to the post that was clicked
    assert build_opts("best", 2)["playlist_items"] == "1:2"
    for none in (0, None, -1, "2", True, 1.5):
        assert "playlist_items" not in build_opts("best", none), none
    assert "playlist_items" not in build_opts("best")

    assert media_kind("https://video.twimg.com/tweet_video/AbC.mp4") == "gif"
    assert media_kind("https://video.twimg.com/ext_tw_video/1/pu/vid/320x568/x.mp4") == "video"
    assert media_kind("https://video.twimg.com/amplify_video/1/vid/x.mp4") == "video"
    assert media_kind("") == "video"  # unknown: treat as video, so nothing is silently gif'd

    for kind, fmt, want in [("gif", "gif", "gif"), ("gif", "mp4", "mp4"), ("video", "gif", "gif"),
                            ("video", "mp4", "mp4"), ("gif", "keep", "gif"), ("video", "keep", "mp4")]:
        assert target_ext(kind, fmt) == want, (kind, fmt)

    # two passes: a one-pass split/palettegen graph holds every frame in RAM until the palette
    # exists (measured ~107 MB per second of 720p), so a 2-minute clip could exhaust memory
    p1, p2 = gif_args("in.mp4", "pal.png", "out.gif")
    assert p1[0] == FFMPEG and p1[p1.index("-i") + 1] == "in.mp4" and p1[-1] == "pal.png", p1
    assert "fps='min(source_fps,50)'" in p1[p1.index("-vf") + 1] and "palettegen" in p1[p1.index("-vf") + 1]
    assert p2[0] == FFMPEG and p2.count("-i") == 2 and p2[-1] == "out.gif", p2
    assert p2[p2.index("-i") + 1] == "in.mp4" and "pal.png" in p2 and p2[p2.index("-loop") + 1] == "0", p2
    lavfi = p2[p2.index("-lavfi") + 1]
    assert "fps='min(source_fps,50)'" in lavfi and "paletteuse" in lavfi, lavfi

    # a missing ffmpeg must say so, not "[WinError 2] The system cannot find the file specified"
    real_ff, FFMPEG = FFMPEG, "ffmpeg-not-installed-xdl"
    try:
        convert("in.mp4", "out.gif")
        raise AssertionError("convert() ran without ffmpeg")
    except RuntimeError as e:
        assert "ffmpeg not found" in str(e), e
    finally:
        FFMPEG = real_ff

    # a real conversion with the file names real posts produce. "%d" is the trap: ffmpeg reads
    # it as a frame-number pattern in image file names, which broke the palette for "100%done".
    import shutil, subprocess, tempfile
    if shutil.which(FFMPEG):
        d = tempfile.mkdtemp(prefix="xdl-check-")
        try:
            base = os.path.join(d, "base.mp4")
            subprocess.run([FFMPEG, "-y", "-v", "error", "-f", "lavfi", "-i",
                            "testsrc=rate=30:duration=1:size=160x120", "-pix_fmt", "yuv420p", base], check=True)
            for stem in ("100%done and 50%d off [1]", "jamming \U0001F62D 小皮 [2]"):
                src = os.path.join(d, stem + ".mp4")
                shutil.copy(base, src)
                convert(src, os.path.join(d, stem + ".gif"))
                with open(os.path.join(d, stem + ".gif"), "rb") as fh:
                    assert fh.read(6) == b"GIF89a", stem.encode("ascii", "replace")
        finally:
            shutil.rmtree(d, ignore_errors=True)

    # what the panel shows: plain words for the failures a person can understand
    assert friendly("No suitable extractor found for URL https://youtu.be/x") == "No video, GIF or image found in this post"
    assert friendly("[twitter] 1: No video could be found in this tweet") == "No video, GIF or image found in this post"
    assert friendly("Video unavailable") == "Video unavailable"
    # a rate limit is X saying "slow down", not a stale yt-dlp: no update, no install.bat advice
    assert not STALE.search("Error(s) while querying API: Rate limit exceeded")

    assert STALE.search("Unable to extract guest token")
    assert STALE.search("Requested format is not available")
    assert not STALE.search("NSFW tweet requires authentication")  # a login problem, not stale
    # a stale extractor updates yt-dlp once and asks for a retry; a second failure is final
    assert wants_update("Unable to extract guest token", {})
    assert not wants_update("Unable to extract guest token", {"updated": True})
    assert not wants_update("NSFW tweet requires authentication", {})

    # photos: the list comes from the page, so only X's own original-size photo URLs get through
    ok = "https://pbs.twimg.com/media/GaBc-_12?format=jpg&name=orig"
    png = ok.replace("=jpg", "=png")
    assert images_of({"images": [ok, png, "https://evil.example/media/a?format=jpg&name=orig", ok + "&x=1",
                                 "https://pbs.twimg.com/media/../x?format=jpg&name=orig", "file:///C:/x.jpg",
                                 "http://pbs.twimg.com/media/a?format=jpg&name=orig", 5, None, ok]}) == [ok, png]
    assert images_of({}) == [] and images_of({"images": "nope"}) == [] and images_of({"images": None}) == []

    # named after the post, so a folder of them sorts by account, then post, then order.
    # Several photos from one post go in a folder of their own, named the same way.
    assert post_name({"url": "https://x.com/NASA/status/123", "tweet": "123"}) == "NASA [123]"
    assert post_name({"url": "https://x.com/..%5Cevil/status/9", "tweet": "../9"}) == "X [post]"
    post = {"url": "https://x.com/NASA/status/123", "tweet": "123"}
    assert image_name(post, 1, 1, ok) == "NASA [123].jpg", image_name(post, 1, 1, ok)
    assert image_name(post, 2, 3, png) == "NASA [123] 2.png"
    assert image_name({"url": "https://x.com/i/web/status/9", "tweet": "9"}, 1, 1, ok) == "X [9].jpg"
    # nothing from the job reaches the file name unchecked
    assert image_name({"url": "https://x.com/..%5Cevil/status/9", "tweet": "..\\9"}, 1, 2, ok) == "X [post] 1.jpg"

    # a real fetch, from a local server: the bytes land intact, progress names the photo, a missing
    # one says so, and a cancel stops it
    import http.server, io as _io
    body = bytes(range(256)) * 1200  # several chunks

    class Photos(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            hit = self.path == "/ok"
            self.send_response(200 if hit else 404)
            self.send_header("Content-Length", str(len(body) if hit else 0))
            self.end_headers()
            if hit:
                self.wfile.write(body)

        def log_message(self, *a):
            pass

    srv = http.server.HTTPServer(("127.0.0.1", 0), Photos)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    d = tempfile.mkdtemp(prefix="xdl-check-")
    real, PIPE = PIPE, _io.BytesIO()
    try:
        site = f"http://127.0.0.1:{srv.server_port}"
        fetch(site + "/ok", os.path.join(d, "a.jpg"), 2, 3)
        with open(os.path.join(d, "a.jpg"), "rb") as fh:
            assert fh.read() == body
        PIPE.seek(0)
        frames = []
        while (f := recv(PIPE)) is not None:
            frames.append(f)
        assert frames and all(f["label"] == "Downloading image 2 of 3" for f in frames), frames[:1]
        assert frames[-1]["pct"] == 100 and frames[-1]["total"] == len(body), frames[-1]
        try:
            fetch(site + "/gone", os.path.join(d, "b.jpg"), 1, 1)
            raise AssertionError("a missing photo was reported as saved")
        except RuntimeError as e:
            assert "404" in str(e), e
        CANCEL.set()
        try:
            fetch(site + "/ok", os.path.join(d, "c.jpg"), 1, 1)
            raise AssertionError("fetch() ignored a cancel")
        except Cancelled:
            pass
    finally:
        CANCEL.clear()
        PIPE = real
        srv.shutdown()
        srv.server_close()
        shutil.rmtree(d, ignore_errors=True)

    # the keepalive must stay quiet while progress frames are flowing, and speak up once the
    # pipe has gone silent for 15s - that is the whole point of it
    real, PIPE = PIPE, _io.BytesIO()
    try:
        send(state="running", pct=1)
        assert PIPE.tell() and time.monotonic() - SENT[0] < 1  # send() stamps SENT
        t = threading.Thread(target=keepalive, daemon=True)
        t.start()
        n = PIPE.tell()
        time.sleep(7)
        assert PIPE.tell() == n, "keepalive spoke while the pipe was still fresh"
        SENT[0] -= 20  # pretend a long conversion has been silent
        time.sleep(7)
        assert PIPE.tell() > n, "keepalive stayed silent through a 20s gap"
    finally:
        STOP.set()
        t.join(timeout=6)
        PIPE = real
    print("check_opts ok")


def selftest():
    """Live: drives real host processes against X. Run with:  python native_host.py --selftest"""
    import glob, shutil, subprocess, tempfile

    check_opts()

    def run(job, cancel_on=None, delay=0):
        """Drive a real child the way Chrome does: the pipe stays open for the whole job.

        cancel_on(frame) picks the moment to cancel; delay waits that long after it, from a timer,
        because a running conversion sends no frames to react to."""
        proc = subprocess.Popen([sys.executable, "-u", __file__], stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        b = json.dumps(job).encode()
        proc.stdin.write(struct.pack("@I", len(b)) + b)
        proc.stdin.flush()
        frames, asked = [], False
        while (f := recv(proc.stdout)) is not None:
            frames.append(f)
            if cancel_on and not asked and cancel_on(f):
                asked = True
                c = json.dumps({"cmd": "cancel"}).encode()

                def ask():
                    try:
                        proc.stdin.write(struct.pack("@I", len(c)) + c)
                        proc.stdin.flush()
                    except OSError:
                        pass  # it already finished
                threading.Timer(delay, ask).start()
        proc.wait(timeout=120)
        return frames

    url = "https://x.com/CTVJLaidlaw/status/1600649710662213632"  # two videos, verified 2026-12-02
    tweet = "1600649710662213632"
    ids = ("1600649511827038209", "1600649511827013632")
    job = {"url": url, "tweet": tweet, "quality": "360"}
    tmp_pat = os.path.join(tempfile.gettempdir(), "xdl-*")

    def orphans():
        """ffmpeg processes still working on one of our temp files, after the host is gone."""
        ps = ("@(Get-CimInstance Win32_Process -Filter \"Name='ffmpeg.exe'\" | "
              "Where-Object { $_.CommandLine -match 'xdl-' }).Count")
        return int(subprocess.run(["powershell", "-NoProfile", "-Command", ps],
                                  capture_output=True, text=True).stdout.strip() or 0)

    # photos: straight from X's image CDN at original size, named after the post. A URL that is
    # not one of X's photos is never fetched. Verified 2026-12-02.
    photo_post = {"url": "https://x.com/NASA/status/2125349905409438136", "tweet": "2125349905409438136"}
    photo = "https://pbs.twimg.com/media/HX7CUMOXQAA-L62?format=jpg&name=orig"
    saved = "NASA [2125349905409438136].jpg"
    # the second job leaves "video" out: a post taken for a video one that holds only photos
    for extra in ({"video": False}, {"quality": "best", "fmt": "mp4"}):
        d = tempfile.mkdtemp()
        frames = run({**photo_post, **extra, "dest": d, "images": [photo, "https://example.com/a.jpg"]})
        assert frames and frames[-1]["state"] == "done", (extra, frames[-1:])
        assert os.listdir(d) == [saved] and frames[-1]["msg"] == saved, (extra, os.listdir(d), frames[-1])
        with open(os.path.join(d, saved), "rb") as fh:
            assert fh.read(3) == b"\xff\xd8\xff", "not a JPEG"
        shutil.rmtree(d)
    d = tempfile.mkdtemp()
    frames = run({**photo_post, "video": False, "dest": d, "images": ["https://example.com/a.jpg"]})
    assert frames[-1]["state"] == "error" and frames[-1]["msg"] == NONE_FOUND, frames[-1]
    assert not os.listdir(d), os.listdir(d)
    shutil.rmtree(d)
    # several photos: a folder of their own inside the chosen one, and saving the post again
    # reuses that folder rather than failing on it
    d = tempfile.mkdtemp()
    folder = "NASA [2125349905409438136]"
    two = [photo, "https://pbs.twimg.com/media/HX-4nBaWQAAdImU?format=jpg&name=orig"]
    for _ in range(2):
        frames = run({**photo_post, "video": False, "dest": d, "images": two})
        assert frames and frames[-1]["state"] == "done", frames[-1:]
        assert os.listdir(d) == [folder], os.listdir(d)
        assert sorted(os.listdir(os.path.join(d, folder))) == [folder + " 1.jpg", folder + " 2.jpg"]
        assert frames[-1]["msg"] == folder + " (2 images)" and frames[-1]["dir"] == d, frames[-1]
    shutil.rmtree(d)
    if "photos" in sys.argv:
        return print("selftest photos ok")

    # cancel_mid_download and cancel_mid_gif: nothing in dest, no temp folder, no ffmpeg left
    # the gif case waits 4s so ffmpeg is really running: cancelled at the first frame, a launcher
    # shim (Chocolatey's ffmpeg.exe) dies before it has started the real ffmpeg, hiding orphans
    for name, when, delay in [("download", lambda f: f.get("stage") == "downloading" and f.get("pct"), 0),
                              ("gif", lambda f: f.get("stage") == "processing", 4)]:
        before = set(glob.glob(tmp_pat))
        d = tempfile.mkdtemp()
        started = time.monotonic()
        frames = run({**job, "quality": "best", "fmt": "gif", "dest": d}, cancel_on=when, delay=delay)
        assert any(when(f) for f in frames), f"cancel_mid_{name}: never reached that stage"
        assert time.monotonic() - started < 60, f"cancel_mid_{name}: host did not stop"
        time.sleep(3)  # an orphaned ffmpeg (e.g. under a launcher shim) would write in this window
        assert not orphans(), f"cancel_mid_{name}: ffmpeg still running after cancel"
        assert not os.listdir(d), (name, os.listdir(d))
        assert not set(glob.glob(tmp_pat)) - before, f"cancel_mid_{name}: temp left behind"
        assert frames[-1]["state"] != "done", (name, frames[-1])
        shutil.rmtree(d)
    if "cancel" in sys.argv:
        return print("selftest cancel ok")

    # multi_video: both items, named by media id, progress says which one
    d = tempfile.mkdtemp()
    frames = run({**job, "fmt": "mp4", "dest": d})
    assert frames and frames[-1]["state"] == "done", frames[-1:]
    assert all(f.get("tweet") == tweet for f in frames), "every frame must name its tweet"
    files = sorted(os.listdir(d))
    assert len(files) == 2 and all(f.endswith(".mp4") for f in files), files
    assert all(any(f"[{i}]" in f for f in files) for i in ids), files
    assert any("1 of 2" in (f.get("label") or "") for f in frames), "no 'i of n' progress"
    assert frames[-1]["msg"] == "2 files" and frames[-1]["dir"] == d, frames[-1]
    shutil.rmtree(d)

    # first_only: what a post gets when the quoted post has a video too - only its own, the first
    d = tempfile.mkdtemp()
    frames = run({**job, "fmt": "mp4", "dest": d, "items": 1})
    assert frames and frames[-1]["state"] == "done", frames[-1:]
    files = os.listdir(d)
    assert len(files) == 1 and files[0].endswith(".mp4") and any(f"[{i}]" in files[0] for i in ids), files
    assert frames[-1]["msg"] == files[0], frames[-1]
    shutil.rmtree(d)

    # video_to_gif: real GIFs, no mp4 left behind
    d = tempfile.mkdtemp()
    frames = run({**job, "fmt": "gif", "dest": d})
    assert frames[-1]["state"] == "done", frames[-1:]
    files = sorted(os.listdir(d))
    assert len(files) == 2 and all(f.endswith(".gif") for f in files), files
    for f in files:
        with open(os.path.join(d, f), "rb") as fh:
            assert fh.read(6) == b"GIF89a", f
    shutil.rmtree(d)

    # non_twitter_url: yt-dlp must not wander off X
    d = tempfile.mkdtemp()
    frames = run({"url": "https://example.com/a.mp4", "tweet": "1", "fmt": "mp4",
                  "quality": "best", "dest": d})
    assert frames and frames[-1]["state"] == "error", frames
    assert not os.listdir(d), os.listdir(d)
    shutil.rmtree(d)

    # folder_missing
    bad = run({"url": url, "tweet": tweet, "dest": "Z:/nope/nowhere"})
    assert bad and "Folder not found" in bad[0]["msg"], bad

    # cookie_file_cleanup: session cookies never linger in temp
    pat = os.path.join(tempfile.gettempdir(), "xdl-cookies-*")
    before = set(glob.glob(pat))
    run({"url": "https://x.com/i/status/1", "tweet": "1", "fmt": "mp4", "quality": "best",
         "cookies": "# Netscape HTTP Cookie File\n"})
    assert not set(glob.glob(pat)) - before, "cookie file left behind in temp"

    print("selftest ok")


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        selftest()
    elif "--check-opts" in sys.argv:
        check_opts()
    else:
        main()
