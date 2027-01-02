"""Rebuild timeline, galleries, and projects data + WebP thumbnails in one command.

Folders scanned:
  - assets/timeline/                -> data/timeline.json & data/timeline.js
                                       (thumbs in assets/timeline-thumbs/)
  - assets/galleries/<category>/    -> data/galleries.json & data/galleries.js
                                       (thumbs in assets/gallery-thumbs/)
  - assets/projects/<title>/        -> data/projects.json & data/projects.js
                                       (thumbs in assets/project-thumbs/)

Preserves across re-runs:
  - Per-month "note" in data/timeline.json
  - Per-project "date", "tags", "excerpt", "body" in data/projects.json
    Allowed project tags: "engineering", "2d art", "3d art", "music", "misc"

Usage:
  python build.py
"""

from __future__ import annotations

import json
import re
import struct
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"

# Public Cloudflare R2 base URL (no trailing slash). Leave "" for local relative paths.
MEDIA_BASE_URL = "https://pub-3cf5d2c9a8e143b59a02296d30ce8c37.r2.dev"


def media_url(path: Path) -> str:
    """Return the public R2 URL for an asset under assets/ when MEDIA_BASE_URL is set."""
    if MEDIA_BASE_URL:
        rel_to_assets = path.relative_to(ROOT / "assets").as_posix()
        return f"{MEDIA_BASE_URL.rstrip('/')}/{rel_to_assets}"
    return path.relative_to(ROOT).as_posix()

TIMELINE_DIR = ROOT / "assets" / "timeline"
TIMELINE_THUMBS_DIR = ROOT / "assets" / "timeline-thumbs"
TIMELINE_JSON = DATA_DIR / "timeline.json"
TIMELINE_JS = DATA_DIR / "timeline.js"

GALLERIES_DIR = ROOT / "assets" / "galleries"
GALLERY_THUMBS_DIR = ROOT / "assets" / "gallery-thumbs"
GALLERIES_JSON = DATA_DIR / "galleries.json"
GALLERIES_JS = DATA_DIR / "galleries.js"

PROJECTS_DIR = ROOT / "assets" / "projects"
PROJECT_THUMBS_DIR = ROOT / "assets" / "project-thumbs"
PROJECTS_JSON = DATA_DIR / "projects.json"
PROJECTS_JS = DATA_DIR / "projects.js"

ALLOWED_TAGS = ("engineering", "2d art", "3d art", "music", "misc")
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"}
VIDEO_EXTS = {".mp4", ".webm", ".mov"}
MEDIA_EXTS = IMAGE_EXTS | VIDEO_EXTS

THUMB_MAX_EDGE = 720
THUMB_QUALITY = 78

MONTH_NAMES = [
    "",
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
]
MONTH_SHORT = [
    "",
    "jan", "feb", "mar", "apr", "may", "jun",
    "jul", "aug", "sep", "oct", "nov", "dec",
]

FULL_DATE_RE = re.compile(
    r"(?<!\d)((?:19|20)\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?!\d)"
)
MONTH_DATE_RE = re.compile(
    r"(?<!\d)((?:19|20)\d{2})[-_.](0[1-9]|1[0-2])(?!\d)"
)

try:
    from PIL import Image, ImageOps
    HAS_PILLOW = True
except ImportError:
    HAS_PILLOW = False


# =========================================================
# SHARED HELPERS (metadata, orientation, WebP thumbnails)
# =========================================================
def _read_exif_ifd(tiff: bytes, endian: str, offset: int) -> dict[int, bytes | int]:
    tags: dict[int, bytes | int] = {}
    if offset < 0 or offset + 2 > len(tiff):
        return tags
    count = struct.unpack_from(endian + "H", tiff, offset)[0]
    pos = offset + 2
    for _ in range(count):
        if pos + 12 > len(tiff):
            break
        tag, field_type, value_count = struct.unpack_from(endian + "HHI", tiff, pos)
        raw_val = tiff[pos + 8 : pos + 12]
        if field_type == 2 and value_count > 0:  # ASCII
            if value_count <= 4:
                tags[tag] = raw_val[:value_count]
            else:
                val_off = struct.unpack_from(endian + "I", raw_val, 0)[0]
                if val_off + value_count <= len(tiff):
                    tags[tag] = tiff[val_off : val_off + value_count]
        elif field_type == 3 and value_count == 1:  # SHORT
            tags[tag] = struct.unpack_from(endian + "H", raw_val, 0)[0]
        elif field_type == 4 and value_count == 1:  # LONG
            tags[tag] = struct.unpack_from(endian + "I", raw_val, 0)[0]
        pos += 12
    return tags


def _parse_exif_datetime(raw: bytes | int | None) -> datetime | None:
    if not isinstance(raw, (bytes, bytearray)):
        return None
    text = raw.split(b"\x00", 1)[0].decode("ascii", errors="ignore").strip()
    if not text or text.startswith("0000:00:00"):
        return None
    for fmt in ("%Y:%m:%d %H:%M:%S", "%Y-%m-%d %H:%M:%S", "%Y:%m:%d"):
        try:
            return datetime.strptime(text, fmt)
        except ValueError:
            continue
    return None


XMP_DATE_TAGS = (
    re.compile(rb'exif:DateTimeOriginal="(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2})'),
    re.compile(rb'photoshop:DateCreated="(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2})?)'),
    re.compile(rb'xmp:CreateDate="(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2})?)'),
    re.compile(rb'xmp:ModifyDate="(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2})?)'),
)
QT_EPOCH_OFFSET = 2082844800  # seconds between 1904-01-01 and 1970-01-01
QT_DATE_STR_RE = re.compile(rb"com\.apple\.quicktime\.creationdate.{0,32}?(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})")


def _parse_xmp_date(blob: bytes) -> datetime | None:
    for rx in XMP_DATE_TAGS:
        m = rx.search(blob)
        if m:
            raw = m.group(1).decode("ascii", errors="ignore").replace("T", " ")
            for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
                try:
                    dt = datetime.strptime(raw, fmt)
                    if 1990 <= dt.year <= 2100:
                        return dt
                except ValueError:
                    continue
    return None


def read_jpeg_meta(path: Path) -> tuple[datetime | None, str, int | None, int | None]:
    try:
        data = path.read_bytes()
    except OSError:
        return None, "", None, None
    if not data.startswith(b"\xff\xd8"):
        return None, "", None, None

    dt_original: datetime | None = None
    dt_xmp: datetime | None = None
    dt_modified: datetime | None = None
    exif_orient = 1
    width: int | None = None
    height: int | None = None

    pos = 2
    length = len(data)
    while pos < length:
        if data[pos] != 0xFF:
            break
        while pos < length and data[pos] == 0xFF:
            pos += 1
        if pos >= length:
            break
        marker = data[pos]
        pos += 1

        if marker in (0xD9, 0xDA):
            break
        if marker in (0x01,) or 0xD0 <= marker <= 0xD7:
            continue
        if pos + 2 > length:
            break

        seg_len = struct.unpack_from(">H", data, pos)[0]
        if seg_len < 2 or pos + seg_len > length:
            break
        payload = data[pos + 2 : pos + seg_len]
        pos += seg_len

        if marker == 0xE1 and payload.startswith(b"Exif\x00\x00"):
            tiff = payload[6:]
            if len(tiff) < 8:
                continue
            endian = "<" if tiff[:2] == b"II" else (">" if tiff[:2] == b"MM" else "")
            if not endian or struct.unpack_from(endian + "H", tiff, 2)[0] != 42:
                continue

            ifd0_off = struct.unpack_from(endian + "I", tiff, 4)[0]
            ifd0 = _read_exif_ifd(tiff, endian, ifd0_off)

            raw_orient = ifd0.get(0x0112)
            if isinstance(raw_orient, int):
                exif_orient = raw_orient

            exif_ptr = ifd0.get(0x8769)
            if isinstance(exif_ptr, int):
                exif_ifd = _read_exif_ifd(tiff, endian, exif_ptr)
                for tag in (0x9003, 0x9004):
                    parsed = _parse_exif_datetime(exif_ifd.get(tag))
                    if parsed:
                        dt_original = parsed
                        break

            if dt_modified is None:
                dt_modified = _parse_exif_datetime(ifd0.get(0x0132))

        elif marker == 0xE1 and b"xap/1.0" in payload[:40]:
            if dt_xmp is None:
                dt_xmp = _parse_xmp_date(payload)

        elif marker in (0xC0, 0xC1, 0xC2, 0xC3) and len(payload) >= 5:
            height, width = struct.unpack_from(">HH", payload, 1)

    if width is not None and height is not None and exif_orient in (5, 6, 7, 8):
        width, height = height, width

    if dt_original is not None:
        return dt_original, "exif", width, height
    if dt_xmp is not None:
        return dt_xmp, "xmp", width, height
    if dt_modified is not None:
        return dt_modified, "exif-mod", width, height
    return None, "", width, height


def read_png_meta(path: Path) -> tuple[datetime | None, str, int | None, int | None]:
    w: int | None = None
    h: int | None = None
    dt: datetime | None = None
    source = ""
    try:
        data = path.read_bytes()
    except OSError:
        return None, "", None, None
    if len(data) >= 24 and data.startswith(b"\x89PNG\r\n\x1a\n") and data[12:16] == b"IHDR":
        w, h = struct.unpack_from(">II", data, 16)
    if b"xap/1.0" in data or b"x:xmpmeta" in data:
        dt = _parse_xmp_date(data)
        if dt:
            source = "xmp"
    return dt, source, w, h


def _scan_tkhd_size(blob: bytes) -> tuple[int | None, int | None]:
    idx = 0
    while True:
        idx = blob.find(b"tkhd", idx)
        if idx == -1 or idx < 4:
            break
        size = struct.unpack_from(">I", blob, idx - 4)[0]
        if 84 <= size <= 200 and idx + size - 4 <= len(blob):
            body = blob[idx + 4 : idx + size - 4]
            if body:
                ver = body[0]
                off = 88 if ver == 1 else 76
                if off + 8 <= len(body):
                    w = struct.unpack_from(">I", body, off)[0] / 65536.0
                    h = struct.unpack_from(">I", body, off + 4)[0] / 65536.0
                    if w > 0 and h > 0:
                        a, b, _, c, d = struct.unpack_from(">iiiii", body, off - 36)
                        if abs(b) > abs(a) and abs(c) > abs(d):
                            w, h = h, w
                        return int(round(w)), int(round(h))
        idx += 4
    return None, None


def _scan_mvhd_date(blob: bytes) -> datetime | None:
    m = QT_DATE_STR_RE.search(blob)
    if m:
        try:
            dt = datetime.strptime(m.group(1).decode("ascii"), "%Y-%m-%dT%H:%M:%S")
            if 1990 <= dt.year <= 2100:
                return dt
        except ValueError:
            pass
    idx = 0
    while True:
        idx = blob.find(b"mvhd", idx)
        if idx == -1 or idx < 4:
            break
        size = struct.unpack_from(">I", blob, idx - 4)[0]
        if 100 <= size <= 200 and idx + 16 <= len(blob):
            ver = blob[idx + 4]
            try:
                if ver == 1 and idx + 24 <= len(blob):
                    ctime = struct.unpack_from(">Q", blob, idx + 8)[0]
                else:
                    ctime = struct.unpack_from(">I", blob, idx + 8)[0]
                if ctime > QT_EPOCH_OFFSET:
                    dt = datetime.fromtimestamp(ctime - QT_EPOCH_OFFSET)
                    if 1990 <= dt.year <= 2100:
                        return dt
            except (OverflowError, OSError, ValueError):
                pass
        idx += 4
    return None


def read_video_meta(path: Path) -> tuple[datetime | None, str, int | None, int | None]:
    w: int | None = None
    h: int | None = None
    dt: datetime | None = None
    try:
        size = path.stat().st_size
        chunk = 2 * 1024 * 1024
        with path.open("rb") as f:
            head = f.read(min(size, chunk))
            w, h = _scan_tkhd_size(head)
            dt = _scan_mvhd_date(head)
            if size > chunk and (not w or not dt):
                f.seek(max(0, size - chunk))
                tail = f.read(chunk)
                if not w or not h:
                    w, h = _scan_tkhd_size(tail)
                if dt is None:
                    dt = _scan_mvhd_date(tail)
    except OSError:
        return None, "", None, None
    return dt, ("video" if dt else ""), w, h


def parse_filename_date(name: str) -> datetime | None:
    m = FULL_DATE_RE.search(name)
    if m:
        try:
            return datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            pass
    m = MONTH_DATE_RE.search(name)
    if m:
        try:
            return datetime(int(m.group(1)), int(m.group(2)), 1)
        except ValueError:
            pass
    return None


def get_media_meta(path: Path) -> tuple[datetime, str, str]:
    ext = path.suffix.lower()
    w: int | None = None
    h: int | None = None
    meta_dt: datetime | None = None
    meta_source = ""

    if ext in {".jpg", ".jpeg"}:
        meta_dt, meta_source, w, h = read_jpeg_meta(path)
    elif ext == ".png":
        meta_dt, meta_source, w, h = read_png_meta(path)
    elif ext in VIDEO_EXTS:
        meta_dt, meta_source, w, h = read_video_meta(path)

    # Priority: explicit filename date -> metadata (EXIF/XMP/video) -> file mtime
    name_dt = parse_filename_date(path.stem)
    if name_dt is not None:
        dt, source = name_dt, "filename"
    elif meta_dt is not None:
        dt, source = meta_dt, meta_source
    else:
        dt, source = datetime.fromtimestamp(path.stat().st_mtime), "mtime"

    if w and h:
        orient = "landscape" if w >= h else "portrait"
    else:
        orient = "landscape" if ext in VIDEO_EXTS else "portrait"

    return dt, source, orient


def build_thumbnail(src_path: Path, base_dir: Path, thumbs_dir: Path) -> str | None:
    if not HAS_PILLOW:
        return None
    rel = src_path.relative_to(base_dir)
    thumb_name = f"{rel.stem}_{rel.suffix.lstrip('.').lower()}.webp"
    thumb_path = thumbs_dir / rel.parent / thumb_name
    thumb_path.parent.mkdir(parents=True, exist_ok=True)

    try:
        if thumb_path.exists() and thumb_path.stat().st_mtime >= src_path.stat().st_mtime:
            return thumb_path.relative_to(ROOT).as_posix()

        with Image.open(src_path) as img:
            img = ImageOps.exif_transpose(img)
            if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
                img = img.convert("RGBA")
            elif img.mode != "RGB":
                img = img.convert("RGB")
            img.thumbnail((THUMB_MAX_EDGE, THUMB_MAX_EDGE), Image.Resampling.LANCZOS)
            img.save(thumb_path, "WEBP", quality=THUMB_QUALITY, method=4)
        return thumb_path.relative_to(ROOT).as_posix()
    except Exception as exc:
        print(f"  [warn] thumbnail failed for {src_path.name}: {exc}")
        return None


def cleanup_orphaned_thumbs(thumbs_dir: Path, valid_thumbs: set[Path]) -> None:
    if not thumbs_dir.exists():
        return
    for tp in list(thumbs_dir.rglob("*.webp")):
        if tp.resolve() not in valid_thumbs:
            try:
                tp.unlink()
            except OSError:
                pass


def write_json_and_js(json_path: Path, js_path: Path, global_name: str, data: dict) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, indent=2) + "\n"
    json_path.write_text(payload, encoding="utf-8")
    js_path.write_text(f"window.{global_name} = {payload.rstrip()};\n", encoding="utf-8")


# =========================================================
# 1. TIMELINE
# =========================================================
def build_timeline() -> None:
    TIMELINE_DIR.mkdir(parents=True, exist_ok=True)

    existing_notes: dict[str, str] = {}
    if TIMELINE_JSON.exists():
        try:
            old = json.loads(TIMELINE_JSON.read_text(encoding="utf-8"))
            for m in old.get("months", []):
                if isinstance(m.get("id"), str) and isinstance(m.get("note"), str) and m["note"]:
                    existing_notes[m["id"]] = m["note"]
        except (OSError, json.JSONDecodeError):
            pass

    entries: list[tuple[datetime, str, dict[str, str]]] = []
    valid_thumbs: set[Path] = set()
    thumbs_built = 0

    for path in sorted(TIMELINE_DIR.rglob("*")):
        if not path.is_file() or path.name.startswith(".") or path.suffix.lower() not in MEDIA_EXTS:
            continue
        dt, source, orient = get_media_meta(path)
        media_type = "video" if path.suffix.lower() in VIDEO_EXTS else "image"
        item: dict[str, str] = {
            "src": media_url(path),
            "type": media_type,
            "orient": orient,
            "date": dt.isoformat(timespec="seconds"),
            "alt": path.stem.replace("-", " ").replace("_", " "),
        }
        if media_type == "image":
            thumb_rel = build_thumbnail(path, TIMELINE_DIR, TIMELINE_THUMBS_DIR)
            if thumb_rel:
                item["thumb"] = thumb_rel
                valid_thumbs.add((ROOT / thumb_rel).resolve())
                thumbs_built += 1
        entries.append((dt, source, item))

    cleanup_orphaned_thumbs(TIMELINE_THUMBS_DIR, valid_thumbs)
    entries.sort(key=lambda e: (e[0], e[2]["src"]), reverse=True)

    grouped: dict[tuple[int, int], list[dict[str, str]]] = defaultdict(list)
    for dt, _, item in entries:
        grouped[(dt.year, dt.month)].append(item)

    months = []
    for year, month in sorted(grouped.keys(), reverse=True):
        month_id = f"m-{year}-{month:02d}"
        months.append(
            {
                "id": month_id,
                "label": f"{MONTH_SHORT[month]} {year}",
                "heading": f"{MONTH_NAMES[month]} {year}",
                "note": existing_notes.get(month_id, ""),
                "items": grouped[(year, month)],
            }
        )

    write_json_and_js(TIMELINE_JSON, TIMELINE_JS, "TIMELINE_DATA", {"months": months})
    print(f"[timeline]  {len(entries)} item(s) across {len(months)} month(s), {thumbs_built} WebP thumb(s).")


# =========================================================
# 2. GALLERIES
# =========================================================
def build_galleries() -> None:
    GALLERIES_DIR.mkdir(parents=True, exist_ok=True)
    categories: dict[str, list[dict[str, str]]] = {}
    valid_thumbs: set[Path] = set()
    total_items = 0
    thumbs_built = 0

    for folder in sorted((p for p in GALLERIES_DIR.iterdir() if p.is_dir() and not p.name.startswith(".")), key=lambda p: p.name.lower()):
        cat = folder.name.strip().lower()
        entries: list[tuple[datetime, dict[str, str]]] = []

        for path in sorted(folder.rglob("*")):
            if not path.is_file() or path.name.startswith(".") or path.suffix.lower() not in MEDIA_EXTS:
                continue
            dt, _, orient = get_media_meta(path)
            media_type = "video" if path.suffix.lower() in VIDEO_EXTS else "image"
            item: dict[str, str] = {
                "src": path.relative_to(ROOT).as_posix(),
                "type": media_type,
                "orient": orient,
                "date": dt.isoformat(timespec="seconds"),
                "alt": path.stem.replace("-", " ").replace("_", " "),
            }
            if media_type == "image":
                thumb_rel = build_thumbnail(path, GALLERIES_DIR, GALLERY_THUMBS_DIR)
                if thumb_rel:
                    item["thumb"] = thumb_rel
                    valid_thumbs.add((ROOT / thumb_rel).resolve())
                    thumbs_built += 1
            entries.append((dt, item))

        entries.sort(key=lambda e: (e[0], e[1]["src"]), reverse=True)
        categories[cat] = [e[1] for e in entries]
        total_items += len(entries)

    cleanup_orphaned_thumbs(GALLERY_THUMBS_DIR, valid_thumbs)
    write_json_and_js(GALLERIES_JSON, GALLERIES_JS, "GALLERIES_DATA", {"categories": categories})
    print(f"[galleries] {total_items} item(s) across {len(categories)} folder(s), {thumbs_built} WebP thumb(s).")


# =========================================================
# 3. PROJECTS
# =========================================================
def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "project"


def normalize_tags(raw_tags) -> list[str]:
    if not raw_tags:
        return []
    items = [t.strip().lower() for t in raw_tags.split(",")] if isinstance(raw_tags, str) else [str(t).strip().lower() for t in raw_tags]
    seen: list[str] = []
    for tag in items:
        if not tag:
            continue
        if tag not in ALLOWED_TAGS:
            print(f"  [warn] unknown tag '{tag}' (expected: {', '.join(ALLOWED_TAGS)})")
        if tag not in seen:
            seen.append(tag)
    return seen


PROJECT_THUMB_RE = re.compile(r"^thumbnail\d*$", re.IGNORECASE)


def natural_sort_key(path: Path) -> list[int | str]:
    return [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", path.name)]


def build_projects() -> None:
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)

    existing_map: dict[str, dict] = {}
    if PROJECTS_JSON.exists():
        try:
            old = json.loads(PROJECTS_JSON.read_text(encoding="utf-8"))
            for proj in old.get("projects", []):
                key = proj.get("folder") or proj.get("title")
                if isinstance(key, str):
                    existing_map[key] = proj
        except (OSError, json.JSONDecodeError):
            pass

    projects: list[dict] = []
    valid_thumbs: set[Path] = set()
    thumbs_built = 0

    folders = sorted((p for p in PROJECTS_DIR.iterdir() if p.is_dir() and not p.name.startswith(".")), key=lambda p: p.name.lower())
    for folder in folders:
        name = folder.name
        prev = existing_map.get(name, {})
        thumb_items: list[dict[str, str]] = []
        media_items: list[dict[str, str]] = []

        files = sorted(
            (p for p in folder.rglob("*") if p.is_file() and not p.name.startswith(".") and p.suffix.lower() in MEDIA_EXTS),
            key=natural_sort_key,
        )
        for mp in files:
            media_type = "video" if mp.suffix.lower() in VIDEO_EXTS else "image"
            item: dict[str, str] = {
                "src": mp.relative_to(ROOT).as_posix(),
                "type": media_type,
                "alt": mp.stem.replace("-", " ").replace("_", " "),
            }
            if media_type == "image":
                thumb_rel = build_thumbnail(mp, PROJECTS_DIR, PROJECT_THUMBS_DIR)
                if thumb_rel:
                    item["thumb"] = thumb_rel
                    valid_thumbs.add((ROOT / thumb_rel).resolve())
                    thumbs_built += 1
            if PROJECT_THUMB_RE.match(mp.stem):
                thumb_items.append(item)
            else:
                media_items.append(item)

        projects.append(
            {
                "id": prev.get("id") or slugify(name),
                "folder": name,
                "title": prev.get("title") or name,
                "date": prev.get("date", ""),
                "tags": normalize_tags(prev.get("tags", [])),
                "excerpt": prev.get("excerpt", ""),
                "body": prev.get("body", ""),
                "thumbnails": thumb_items,
                "media": media_items,
            }
        )

    cleanup_orphaned_thumbs(PROJECT_THUMBS_DIR, valid_thumbs)
    write_json_and_js(PROJECTS_JSON, PROJECTS_JS, "PROJECTS_DATA", {"projects": projects})
    print(f"[projects]  {len(projects)} project(s), {thumbs_built} WebP thumb(s).")


def main() -> None:
    if not HAS_PILLOW:
        print("Note: Pillow not installed; skipping WebP thumbnail generation.")

    targets = {"timeline", "galleries", "projects"}
    if "--only" in sys.argv:
        idx = sys.argv.index("--only")
        if idx + 1 < len(sys.argv):
            targets = {sys.argv[idx + 1].lower()}

    if "timeline" in targets:
        build_timeline()
    if "galleries" in targets:
        build_galleries()
    if "projects" in targets:
        build_projects()


if __name__ == "__main__":
    main()
