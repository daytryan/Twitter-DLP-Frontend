"""Register the native host with Chrome so it starts on demand. Run: install.bat"""
import json, shutil, subprocess, sys, winreg
from pathlib import Path

HERE = Path(__file__).resolve().parent
NAME = "com.xdl.bridge"
BROWSERS = {"Chrome": r"Software\Google\Chrome", "Edge": r"Software\Microsoft\Edge",
            "Chromium": r"Software\Chromium", "Brave": r"Software\BraveSoftware\Brave-Browser"}

# X changes its API every so often and yt-dlp follows, so always pull the newest one rather than
# only installing when it is missing. Re-running install.bat is the fix for "it stopped working".
print("installing/updating yt-dlp...")
if subprocess.run([sys.executable, "-m", "pip", "install", "-q", "-U", "yt-dlp"]).returncode:
    try:
        import yt_dlp  # noqa: F401
    except ImportError:
        sys.exit("could not install yt-dlp - check your internet connection and retry")
    print("  update failed (offline?) - keeping the version already installed")

bat = HERE / "host.bat"
bat.write_text(f'@echo off\r\n"{sys.executable}" -u "{HERE / "native_host.py"}"\r\n')

manifest = HERE / f"{NAME}.json"
manifest.write_text(json.dumps({
    "name": NAME, "description": "X downloader bridge", "path": str(bat), "type": "stdio",
    "allowed_origins": [f"chrome-extension://{(HERE / 'extension-id.txt').read_text().strip()}/"],
}, indent=2))

found = []
for label, base in BROWSERS.items():
    try:
        winreg.OpenKey(winreg.HKEY_CURRENT_USER, base).Close()  # skip browsers that aren't here
    except FileNotFoundError:
        continue
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, rf"{base}\NativeMessagingHosts\{NAME}") as k:
        winreg.SetValue(k, "", winreg.REG_SZ, str(manifest))
    found.append(label)

print(f"registered for: {', '.join(found) or 'nothing found - is Chrome installed?'}")
print(f"host: {bat}\n\nNow load '{HERE / 'extension'}' at chrome://extensions")
print("(Developer mode -> Load unpacked).")

# GIF conversion and the occasional video/audio merge both shell out to ffmpeg. Without it the
# extension installs fine and then fails on the first GIF, which reads like a bug in the extension.
if not shutil.which("ffmpeg"):
    print("\nWARNING: ffmpeg is not on your PATH. GIF downloads need it.")
    print("  Install it with:  winget install Gyan.FFmpeg   (then reopen your terminal)")
