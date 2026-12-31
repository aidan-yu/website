"""Convert assets/00(.png), 00filled.png, and 0-9(filled).png to smaller WebP files.

Usage:
  python convert_frames.py                              # keeps original 5764x4300 size
  python convert_frames.py --max-width 2400 --quality 82
  python convert_frames.py --delete-originals           # delete PNGs after verifying WebPs
"""

from __future__ import annotations

import argparse
import re
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent
ASSETS_DIR = ROOT / "assets"
FRAME_RE = re.compile(r"^(00|[0-9])(filled)?\.png$", re.IGNORECASE)


def sort_key(path: Path) -> tuple[int, int, str]:
    m = FRAME_RE.match(path.name)
    assert m is not None
    num = -1 if m.group(1) == "00" else int(m.group(1))
    filled = 1 if m.group(2) else 0
    return (num, filled, path.name.lower())


def has_transparency(img: Image.Image) -> bool:
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        alpha = img.convert("RGBA").getchannel("A")
        return alpha.getextrema()[0] < 255
    return False


def convert_one(src: Path, max_width: int, quality: int, lossless: bool) -> tuple[int, int, tuple[int, int], bool]:
    dst = src.with_suffix(".webp")
    orig_bytes = src.stat().st_size

    with Image.open(src) as im:
        transparent = has_transparency(im)
        # Convert before resizing (crucial for indexed palette "P" PNGs)
        work = im.convert("RGBA" if transparent else "RGB")

        if max_width > 0 and work.width > max_width:
            new_height = round(work.height * (max_width / work.width))
            work = work.resize((max_width, new_height), Image.Resampling.LANCZOS)

        save_kwargs = {
            "format": "WEBP",
            "method": 6,
        }
        if lossless:
            save_kwargs["lossless"] = True
        else:
            save_kwargs["quality"] = quality
            if transparent:
                save_kwargs["alpha_quality"] = 90

        work.save(dst, **save_kwargs)
        final_size = work.size

    return orig_bytes, dst.stat().st_size, final_size, transparent


def main() -> None:
    parser = argparse.ArgumentParser(description="Convert numbered frame PNGs in assets/ to WebP.")
    parser.add_argument("--max-width", type=int, default=0, help="Max output width in px (0 = keep original). Default: 0")
    parser.add_argument("--quality", type=int, default=82, help="WebP quality (1-100). Default: 82")
    parser.add_argument("--lossless", action="store_true", help="Save lossless WebP (ignores --quality)")
    parser.add_argument("--delete-originals", action="store_true", help="Delete source PNGs after conversion")
    args = parser.parse_args()

    files = sorted(
        (p for p in ASSETS_DIR.iterdir() if p.is_file() and FRAME_RE.match(p.name)),
        key=sort_key,
    )
    if not files:
        print(f"No matching frame PNGs found in {ASSETS_DIR}")
        return

    total_before = 0
    total_after = 0

    for src in files:
        before, after, (w, h), transparent = convert_one(src, args.max_width, args.quality, args.lossless)
        total_before += before
        total_after += after
        mode = "RGBA" if transparent else "RGB"
        pct = (1 - after / before) * 100 if before else 0
        print(
            f"{src.name:<14} -> {src.with_suffix('.webp').name:<15} "
            f"{w}x{h} {mode:<4}  {before/1e6:6.2f} MB -> {after/1e6:5.2f} MB ({pct:4.1f}% smaller)"
        )
        if args.delete_originals:
            src.unlink()

    saved_pct = (1 - total_after / total_before) * 100 if total_before else 0
    print("-" * 78)
    print(f"Converted {len(files)} file(s): {total_before/1e6:.2f} MB -> {total_after/1e6:.2f} MB ({saved_pct:.1f}% smaller)")


if __name__ == "__main__":
    main()
