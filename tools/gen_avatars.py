#!/usr/bin/env python3
"""Generate Bytery agent avatars with Gemini.

Reads GEMINI_API_KEY from ~/.hermes/credentials/gemini.env (never stored here).
Usage: gen_avatars.py [id ...]   (no ids = every avatar that has no file yet)
Output: mockup/avatars/src/<id>.png (original) and mockup/avatars/<id>.webp (256 px).
"""
import base64, json, os, subprocess, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "mockup" / "avatars"
MODEL = os.environ.get("BYTERY_IMAGE_MODEL", "gemini-3-pro-image")

STYLE = (
    "Square avatar icon. A single vintage machine on its own, centered, three-quarter front view from slightly above, "
    "filling about 80 percent of the frame. Clean stylized 3D illustration with soft studio shading, "
    "slightly chunky friendly proportions, faithful to the real hardware's shape, colors and key layout. "
    "{scope}"
    "{extra}"
    "Flat solid {bg} background, soft contact shadow under the machine. "
    "No text, no letters, no brand logos, no badges, no watermark, no border, no people, no face."
)

NO_SCREEN = "Only the keyboard or console unit itself: no monitor, no television, no separate screen, no cables to other devices. "
# The one avatar that shows a screen, because he asked for it. Every other row uses NO_SCREEN.
SCOPE = {"planner": "Its matching boxy beige monochrome monitor sits on top of the system unit, switched on, the screen glowing warm amber with a few rows of small blocky unreadable glyphs. No other devices, no cables to other devices. "}
# id: (machine description, extra sentence, background)
A = {
    "chief": ("Commodore 64 'breadbin' home computer: beige-brown case with dark brown keys and four wide function keys on the right", "", "warm mustard yellow"),
    "planner": ("original IBM PC 5150: beige system unit with two black full-height 5.25 inch floppy drives side by side on the right of its front panel, with its heavy beige keyboard in front", "", "slate blue"),
    "builder": ("original 1984 Apple Macintosh 128K: beige upright all-in-one computer with a floppy slot on the front, small beige keyboard in front", "Its small built-in screen is switched off, plain dark grey. ", "terracotta orange"),
    "security": ("Sinclair ZX Spectrum 48K: small flat black computer with grey rubber keys and a diagonal four-color rainbow stripe on its lower right corner", "", "deep crimson red"),
    "tester": ("Talent MSX DPC-200 home computer from Argentina: black wedge-shaped keyboard computer with light grey keys, a cartridge slot on the top right and a cursor-key cluster on the right", "", "forest green"),
    "shipper": ("US Robotics Courier external modem from the late 1980s: a flat black rectangular metal box with a row of small red LED indicator lights glowing across its front panel", "", "royal purple"),
    "qa": ("Commodore Amiga 500: cream wedge-shaped keyboard computer with a numeric keypad and a floppy drive slot on its right side", "", "teal"),
    "gates": ("Atari 520ST: light grey wedge-shaped keyboard computer with a row of slanted diamond-shaped function keys along the top", "", "cool grey"),
    "explorer": ("TRS-80 Model 100 portable computer from 1983: a slim cream-white slab the size of a notebook with black keys", "Its small built-in LCD strip across the top is blank pale grey-green. ", "sandy khaki"),
    "reviewer": ("Amstrad CPC 464: long dark charcoal-grey keyboard computer with a built-in cassette tape deck with a clear lid and a row of tape buttons on its right side, grey keys with a few bright red, green and blue keys among them (red ESC key, green small Enter key, blue Enter and Control keys)", "It has a cassette tape deck and no floppy disk drive. ", "oxblood maroon"),
    "scribe": ("Amstrad CPC 464: long dark grey keyboard computer with a built-in cassette tape deck on its right side and red, green and blue colored keys among the grey ones", "", "olive green"),
    "designer": ("Tandy TRS-80 Color Computer 2: compact white keyboard computer with a ventilation grille across the top and a cartridge slot on its right side", "", "magenta pink"),
    "dispatcher": ("Commodore 128: wide flat light-beige computer with a full keyboard, a numeric keypad on the right and a top row of grey function keys", "", "indigo"),
    # spares for custom roles
    "spare-ti99": ("Texas Instruments TI-99/4A: silver brushed-aluminium and black home computer with black keys and a cartridge slot on the right", "", "steel blue"),
    "spare-ts1000": ("Timex Sinclair 1000: a tiny flat black computer with a flat membrane keyboard", "", "charcoal grey"),
    "spare-c16": ("Commodore 16: dark charcoal 'breadbin' home computer with light grey keys", "", "dusty violet"),
    "spare-plus4": ("Commodore Plus/4: slim dark charcoal computer with white keys and four arrow keys arranged in a diamond on the right", "", "burnt sienna"),
}


def key():
    for line in (Path.home() / ".hermes/credentials/gemini.env").read_text().splitlines():
        if line.startswith("GEMINI_API_KEY="):
            return line.split("=", 1)[1].strip().strip("'\"")
    sys.exit("GEMINI_API_KEY not found")


def prompt(i):
    machine, extra, bg = A[i]
    return f"The machine: {machine}. " + STYLE.format(scope=SCOPE.get(i, NO_SCREEN), extra=extra, bg=bg)


def gen(i, k):
    body = {"contents": [{"parts": [{"text": prompt(i)}]}],
            "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": {"aspectRatio": "1:1"}}}
    req = urllib.request.Request(
        f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent",
        data=json.dumps(body).encode(), headers={"x-goog-api-key": k, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=240) as r:
            d = json.load(r)
    except Exception as e:  # report and move on; rerun with the id to retry
        detail = e.read().decode()[:900] if hasattr(e, "read") else str(e)
        return i, f"FAILED {detail}"
    for part in d.get("candidates", [{}])[0].get("content", {}).get("parts", []):
        if "inlineData" in part:
            src = OUT / "src" / f"{i}.png"
            src.write_bytes(base64.b64decode(part["inlineData"]["data"]))
            subprocess.run(["magick", str(src), "-resize", "256x256", "-quality", "86", str(OUT / f"{i}.webp")], check=True)
            return i, "ok"
    return i, f"FAILED no image in response: {json.dumps(d)[:300]}"


if __name__ == "__main__":
    (OUT / "src").mkdir(parents=True, exist_ok=True)
    ids = sys.argv[1:] or [i for i in A if not (OUT / f"{i}.webp").exists()]
    k = key()
    with ThreadPoolExecutor(4) as ex:
        for i, res in ex.map(lambda x: gen(x, k), ids):
            print(i, res, flush=True)
