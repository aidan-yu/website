"""Crop the transparent 5764x4300 frame number overlays to their tiny shared bounding box.

Keeps 100% full native resolution (even inside the 4x loupe!) while shrinking
decoded RAM from ~99 MB per digit down to < 1 MB per digit so scrubbing is instant.

Usage:
  python crop_numbers.py
"""

from __future__ import annotations

import re
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent
ASSETS_DIR = ROOT / "assets"
NUM_RE = re.compile(r"^(00|[0-9])\.(png|webp)$", re.IGNORECASE)


def find_sources() -> list[tuple[str, Path]]:
    found: dict[str, Path] = {}
    for p in ASSETS_DIR.iterdir():
        if not p.is_file():
            continue
        m = NUM_RE.match(p.name)
        if not m:
            continue
        key = m.group(1)
        ext = m.group(2).lower()
        # Prefer lossless .png source if both .png and .webp exist
        if key not in found or ext == "png":
            found[key] = p
    keys = sorted(found.keys(), key=lambda k: (-1 if k == "00" else int(k)))
    return [(k, found[k]) for k in keys]


def main() -> None:
    sources = find_sources()
    if not sources:
        print("No 00 / 0-9 number overlays found in assets/.")
        return

    # 1. Compute shared union bounding box across all digits
    union_box: list[int] | None = None
    canvas_w = canvas_h = 0

    for key, src in sources:
        with Image.open(src) as im:
            rgba = im.convert("RGBA")
            canvas_w, canvas_h = rgba.size
            bbox = rgba.getchannel("A").getbbox()
            if not bbox:
                print(f"  [skip] {src.name} is completely transparent")
                continue
            if union_box is None:
                union_box = list(bbox)
            else:
                union_box[0] = min(union_box[0], bbox[0])
                union_box[1] = min(union_box[1], bbox[1])
                union_box[2] = max(union_box[2], bbox[2])
                union_box[3] = max(union_box[3], bbox[3])

    if union_box is None:
        print("All overlays were transparent; nothing written.")
        return

    # Small padding around the shared bbox so no glow/edge clips
    pad = 8
    x0 = max(0, union_box[0] - pad)
    y0 = max(0, union_box[1] - pad)
    x1 = min(canvas_w, union_box[2] + pad)
    y1 = min(canvas_h, union_box[3] + pad)
    crop_box = (x0, y0, x1, y1)
    cw, ch = x1 - x0, y1 - y0

    out_dir = ASSETS_DIR / "numbers"
    out_dir.mkdir(exist_ok=True)

    for key, src in sources:
        dst = out_dir / f"{key}.webp"
        with Image.open(src) as im:
            cropped = im.convert("RGBA").crop(crop_box)
            cropped.save(dst, format="WEBP", quality=92, alpha_quality=95, method=6)
        print(f"{src.name:<8} -> numbers/{dst.name:<8}  {dst.stat().st_size / 1024:5.1f} KB")

    old_ram = (canvas_w * canvas_h * 4) / (1024 * 1024)
    new_ram = (cw * ch * 4) / (1024 * 1024)
    print("-" * 64)
    print(f"Canvas:  {canvas_w}x{canvas_h} ({old_ram:.1f} MB decoded each)")
    print(f"Cropped: {cw}x{ch} ({new_ram:.2f} MB decoded each — {old_ram / new_ram:.0f}x lighter!)")
    print("\nCSS placement inside .film-frame:")
    print(f"  left:   {x0 / canvas_w * 100:.4f}%;")
    print(f"  top:    {y0 / canvas_h * 100:.4f}%;")
    print(f"  width:  {cw / canvas_w * 100:.4f}%;")
    print(f"  height: {ch / canvas_h * 100:.4f}%;")


if __name__ == "__main__":
    main()
