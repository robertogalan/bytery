#!/usr/bin/env python3
"""Generate Bytery logo candidates with Gemini into brand/candidates/. Usage: gen_logo.py [name ...]"""
import base64, json, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from gen_avatars import key, MODEL

OUT = Path(__file__).resolve().parent.parent / "brand" / "candidates"
BASE = ("App icon, pixel art in the style of a 1980s 8-bit home computer, drawn on a coarse 16 by 16 pixel grid with large crisp square pixels, "
        "hard edges, no anti-aliasing, no gradients, no shading, flat colors only. {subject} "
        "Palette limited to hot pink (#ff5c93), near-black (#17181a) and off-white (#ecebe6). "
        "The background is solid near-black (#17181a) and fills the whole square frame edge to edge. Centered, generous margin. "
        "No text besides what is described, no watermark, no border, no extra objects.")
C = {
    "b-mono": "Subject: a single bold capital letter B built from square pixels, hot pink, with one off-white pixel as a highlight.",
    "b-byte": "Subject: a capital letter B built from square pixels in off-white, sitting above a row of eight small square pixels like the bits of a byte, some hot pink and some dark grey.",
    "keyboard": "Subject: a tiny chunky home computer keyboard seen from the front, off-white body, dark keys, and exactly one hot pink key.",
    "chip": "Subject: a small square microchip with short pins on its left and right sides, off-white pins, hot pink body with a single dark pixel notch.",
    "cursor": "Subject: a capital letter B built from square pixels in off-white followed by a solid hot pink block cursor, like a command prompt.",
    "floppy": "Subject: a tiny 3.5 inch floppy disk, hot pink body, off-white label, dark shutter.",
}

def gen(n, k):
    body = {"contents": [{"parts": [{"text": BASE.format(subject=C[n])}]}], "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": {"aspectRatio": "1:1"}}}
    req = urllib.request.Request(f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent", data=json.dumps(body).encode(), headers={"x-goog-api-key": k, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=240) as r: d = json.load(r)
    except Exception as e:
        return n, "FAILED " + (e.read().decode()[:200] if hasattr(e, "read") else str(e))
    for p in d.get("candidates", [{}])[0].get("content", {}).get("parts", []):
        if "inlineData" in p:
            (OUT / f"{n}.png").write_bytes(base64.b64decode(p["inlineData"]["data"])); return n, "ok"
    return n, "FAILED no image"

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True); k = key()
    with ThreadPoolExecutor(6) as ex:
        for n, r in ex.map(lambda x: gen(x, k), sys.argv[1:] or list(C)): print(n, r, flush=True)
