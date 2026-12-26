#!/usr/bin/env python3
"""Turn aSc Timetables room PDFs (one page per room) into Thikana's raw feed.

    npm run pdf:feed -- <timetable.pdf or folder>... <out.json>

`npm run timetable` (scripts/load-timetable.sh) runs this and then updates the site.
A folder holds one folder per block (D2/, D3/, ...), and only that block's rooms are read
from the PDFs inside, so a PDF covering two blocks goes in both. Inside a block, a room is
busy when any PDF uses it. Halls with few classes are held back (MIN_CLASSES).

Reads the PDF's text layer with `pdftotext -bbox` and renders each page with
`pdftoppm -r 72` (1 pixel = 1 point) to see the grid lines: two adjacent periods
with no vertical line between them in a day's row are one merged class. Writes
the raw feed that `FEED_FILE=<out.json> npm run sync:kv` imports
(shared/importer.ts RawFeed): block index, rooms with floor and kind, busy slots.

Privacy: it never emits faculty names, staff ids, sections or subjects; a cell
only counts as "has text" or "empty". Keep the PDF and the output outside the
repo. Standard library only (run with `python3 -I`); needs poppler on PATH or in
/opt/homebrew/bin. Exits 1 with one line on stderr when a page cannot be read.
"""

from __future__ import annotations

import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Optional, Sequence

PERIODS = 8
DAYS = {"Mo": 1, "Tu": 2, "We": 3, "Th": 4, "Fr": 5, "Sa": 6}
ONLINE_TITLE = "Online"
ROOM_KINDS = {"": "lecture", "T": "lecture", "LAB": "lab", "SS LAB": "lab"}
# A hall with fewer classes a week than this is held back: the PDFs seen so far miss other
# departments' classes, so it would look free while in use. User: "drop near-empty rooms".
MIN_CLASSES = 10
# Two departments cannot teach in one room at one time, so more clashes than this between two
# PDFs means one is an old version of the other. A few are joint classes.
MAX_CLASHES = 10
# Labs whose PDF title does not say LAB. Source: user, 2026-12-26: 313 and 315 are the same
# rooms as 413 and 415 one floor up, which are titled LAB. Not a rule for every number: 306 is
# a lab while 406 and 506 are halls. 318 is titled LAB in the August 2026 PDF, not in December's.
UNTITLED_LABS = {("D2", "313"), ("D2", "315"), ("D2", "318")}
ROOM_TOKEN = re.compile(r"^(\d)\d{2}(?:-[A-Z])?$")
BLOCK_TOKEN = re.compile(r"^[A-Z]{1,2}\d{1,2}$")
TIME_RANGE = re.compile(r"^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$")

# Title words are much taller than anything else above the period numbers.
MIN_TITLE_HEIGHT = 20.0
# A pixel this dark (0-255 grey) is ink.
DARK_LEVEL = 128
# A boundary is a drawn line when this share of its pixels down a row band is ink.
LINE_INK_RATIO = 0.9
# Look this share of a column pitch either side of the expected boundary.
LINE_SEARCH_RATIO = 0.1
# Check lines over this share of a row pitch, clear of the horizontal rules.
ROW_BAND_RATIO = 0.8
# Header numbers and day labels must be evenly spaced within this tolerance.
PITCH_TOLERANCE = 0.15
MAX_PAGES = 500
MAX_WORDS_PER_PAGE = 5000
TOOL_TIMEOUT_S = 120


class ConvertError(Exception):
    """A page (or the input) cannot be converted. The message has no cell text."""


@dataclass(frozen=True)
class Word:
    x0: float
    y0: float
    x1: float
    y1: float
    text: str

    @property
    def cx(self) -> float:
        return (self.x0 + self.x1) / 2

    @property
    def cy(self) -> float:
        return (self.y0 + self.y1) / 2


@dataclass(frozen=True)
class Title:
    block: str
    room: str
    kind: str


@dataclass(frozen=True)
class Image:
    width: int
    height: int
    pixels: bytes

    def dark(self, x: int, y: int) -> bool:
        return self.pixels[y * self.width + x] < DARK_LEVEL


# --- title, ids and floors -------------------------------------------------


def parse_title(title: str) -> Optional[Title]:
    """`103 D2`, `207 D2 LAB`, `312 D2 SS LAB`, `209 LAB D3`, `204 D3 T` → Title; `Online` → None."""
    tokens = title.split()
    if tokens == [ONLINE_TITLE]:
        return None
    if not tokens or not ROOM_TOKEN.match(tokens[0]):
        raise ConvertError("unknown title shape")
    blocks = [t for t in tokens[1:] if BLOCK_TOKEN.match(t)]
    if len(blocks) != 1:
        raise ConvertError("unknown title shape")
    suffix = " ".join(t for t in tokens[1:] if t != blocks[0])
    if suffix not in ROOM_KINDS:
        raise ConvertError("unknown title shape")
    kind = "lab" if (blocks[0], tokens[0]) in UNTITLED_LABS else ROOM_KINDS[suffix]
    return Title(block=blocks[0], room=tokens[0], kind=kind)


def room_id(block: str, room: str) -> str:
    """`D2` + `508-A` → `D2-508A`: only [A-Z0-9] after the dash."""
    return f"{block}-{re.sub(r'[^A-Z0-9]', '', room)}"


def floor_of(room: str) -> int:
    """The first digit of the room number: `103` → 1, `508-A` → 5."""
    match = ROOM_TOKEN.match(room)
    if not match:
        raise ConvertError("unknown title shape")
    return int(match.group(1))


# --- grid logic (pure) -------------------------------------------------------


def busy_spans(lines: Sequence[bool], filled: Sequence[bool]) -> list[tuple[int, int]]:
    """Classes in one day's row as (first, last) period indexes.

    `lines[k]` says a vertical line is drawn between period k and k+1; `filled[k]`
    says period k's area has text. Periods joined by missing lines form one cell,
    busy when any part of it has text.
    """
    if len(lines) != len(filled) - 1:
        raise ValueError("lines must sit between the periods")
    spans: list[tuple[int, int]] = []
    start = 0
    for k in range(len(filled)):
        if k == len(filled) - 1 or lines[k]:
            if any(filled[start : k + 1]):
                spans.append((start, k))
            start = k + 1
    return spans


def parse_time_range(text: str) -> tuple[str, str]:
    """`9:30 - 10:20` → (`09:30`, `10:20`)."""
    match = TIME_RANGE.match(text.strip())
    if not match:
        raise ConvertError("missing header")
    h1, m1, h2, m2 = (int(g) for g in match.groups())
    if h1 > 23 or h2 > 23 or m1 > 59 or m2 > 59:
        raise ConvertError("missing header")
    start, end = f"{h1:02d}:{m1:02d}", f"{h2:02d}:{m2:02d}"
    if start >= end:
        raise ConvertError("missing header")
    return start, end


def even_centres(values: Sequence[float], what: str) -> float:
    """The pitch of evenly spaced, increasing centres; else the grid is unreadable."""
    gaps = [b - a for a, b in zip(values, values[1:])]
    if not gaps or min(gaps) <= 0:
        raise ConvertError(f"cannot read the grid ({what} out of order)")
    pitch = sum(gaps) / len(gaps)
    if any(abs(g - pitch) > pitch * PITCH_TOLERANCE for g in gaps):
        raise ConvertError(f"cannot read the grid ({what} unevenly spaced)")
    return pitch


def line_at(image: Image, x: float, y_top: int, y_bottom: int, search: int) -> bool:
    """Is a vertical line drawn near x over every row from y_top to y_bottom?"""
    rows = range(max(0, y_top), min(image.height, y_bottom + 1))
    if not rows:
        return False
    best = 0.0
    for px in range(round(x) - search, round(x) + search + 1):
        if 0 <= px < image.width:
            ink = sum(1 for py in rows if image.dark(px, py))
            best = max(best, ink / len(rows))
    return best >= LINE_INK_RATIO


# --- one page ----------------------------------------------------------------


@dataclass(frozen=True)
class Grid:
    col_centres: list[float]
    col_pitch: float
    row_centres: dict[int, float]
    row_pitch: float
    times: list[tuple[str, str]]


def find_header(words: Sequence[Word]) -> list[Word]:
    """The period numbers 1..8, one each, on one line."""
    digits = [w for w in words if w.text in {str(n) for n in range(1, PERIODS + 1)}]
    for anchor in digits:
        line = [w for w in digits if abs(w.cy - anchor.cy) < (anchor.y1 - anchor.y0) / 2]
        if sorted(w.text for w in line) == [str(n) for n in range(1, PERIODS + 1)]:
            return sorted(line, key=lambda w: int(w.text))
    raise ConvertError("missing header")


def read_grid(words: Sequence[Word]) -> Grid:
    header = find_header(words)
    col_centres = [w.cx for w in header]
    col_pitch = even_centres(col_centres, "periods")

    left_edge = col_centres[0] - col_pitch / 2
    labels = [w for w in words if w.text in DAYS and w.x1 <= left_edge and w.y0 > header[0].y1]
    if sorted(w.text for w in labels) != sorted(DAYS):
        raise ConvertError("cannot read the grid (day labels)")
    by_day = {DAYS[w.text]: w.cy for w in labels}
    row_pitch = even_centres([by_day[d] for d in sorted(by_day)], "days")

    header_bottom = max(w.y1 for w in header)
    first_row_top = by_day[1] - row_pitch / 2
    times = []
    for cx in col_centres:
        cell = [
            w
            for w in words
            if header_bottom <= w.cy < first_row_top and abs(w.cx - cx) < col_pitch / 2
        ]
        times.append(parse_time_range(" ".join(w.text for w in sorted(cell, key=lambda w: w.x0))))
    if any(a[1] > b[0] for a, b in zip(times, times[1:])):
        raise ConvertError("missing header (periods overlap)")
    return Grid(col_centres, col_pitch, by_day, row_pitch, times)


def page_busy(grid: Grid, words: Sequence[Word], image: Image) -> list[tuple[int, str, str]]:
    """(day, start, end) for every class on the page."""
    edges = [grid.col_centres[0] - grid.col_pitch / 2]
    edges += [(a + b) / 2 for a, b in zip(grid.col_centres, grid.col_centres[1:])]
    edges += [grid.col_centres[-1] + grid.col_pitch / 2]
    search = max(1, round(grid.col_pitch * LINE_SEARCH_RATIO))
    busy = []
    for day, cy in sorted(grid.row_centres.items()):
        half = grid.row_pitch * ROW_BAND_RATIO / 2
        top, bottom = round(cy - half), round(cy + half)
        drawn = [line_at(image, x, top, bottom, search) for x in edges]
        if not (drawn[0] and drawn[-1]):
            raise ConvertError("cannot read the grid (no outer lines)")
        row_top, row_bottom = cy - grid.row_pitch / 2, cy + grid.row_pitch / 2
        in_row = [w for w in words if row_top <= w.cy < row_bottom and edges[0] <= w.cx]
        filled = [any(edges[k] <= w.cx < edges[k + 1] for w in in_row) for k in range(PERIODS)]
        for first, last in busy_spans(drawn[1:-1], filled):
            busy.append((day, grid.times[first][0], grid.times[last][1]))
    return busy


def page_title(words: Sequence[Word]) -> str:
    try:
        header_top = find_header(words)[0].y0
    except ConvertError:
        header_top = float("inf")
    big = [w for w in words if w.y1 <= header_top and w.y1 - w.y0 >= MIN_TITLE_HEIGHT]
    return " ".join(w.text for w in sorted(big, key=lambda w: w.x0))


# --- poppler I/O ---------------------------------------------------------------

WORD_TAG = re.compile(
    r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</word>'
)
PAGE_TAG = re.compile(r'<page width="([\d.]+)" height="([\d.]+)">')


def tool(name: str) -> str:
    found = shutil.which(name) or f"/opt/homebrew/bin/{name}"
    if not os.access(found, os.X_OK):
        raise ConvertError(f"{name} not found (install poppler)")
    return found


def run(args: list[str]) -> bytes:
    try:
        return subprocess.run(args, check=True, capture_output=True, timeout=TOOL_TIMEOUT_S).stdout
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as e:
        raise ConvertError(f"{Path(args[0]).name} could not read the PDF") from e


def parse_bbox(text: str) -> list[tuple[float, float, list[Word]]]:
    """pdftotext -bbox XHTML → (width, height, words) per page."""
    pages = []
    for chunk in text.split("<page ")[1:]:
        size = PAGE_TAG.match("<page " + chunk)
        if not size:
            raise ConvertError("unreadable text layer")
        words = [
            Word(float(a), float(b), float(c), float(d), html.unescape(t))
            for a, b, c, d, t in WORD_TAG.findall(chunk)
        ]
        if len(words) > MAX_WORDS_PER_PAGE:
            raise ConvertError("page has too many words")
        pages.append((float(size.group(1)), float(size.group(2)), words))
    return pages


def parse_pgm(data: bytes) -> Image:
    """A binary 8-bit PGM (P5), as pdftoppm -gray writes it."""
    match = re.match(rb"P5\s+(?:#[^\n]*\n\s*)*(\d+)\s+(\d+)\s+(\d+)\s", data)
    if not match or int(match.group(3)) != 255:
        raise ConvertError("unreadable page image")
    width, height = int(match.group(1)), int(match.group(2))
    pixels = data[match.end() : match.end() + width * height]
    if len(pixels) != width * height:
        raise ConvertError("unreadable page image")
    return Image(width, height, pixels)


def render_page(pdf: Path, page: int, workdir: Path) -> Image:
    prefix = workdir / f"page{page}"
    run([tool("pdftoppm"), "-f", str(page), "-l", str(page), "-r", "72", "-gray", "-singlefile",
         str(pdf), str(prefix)])
    return parse_pgm(prefix.with_suffix(".pgm").read_bytes())


# --- the feed ------------------------------------------------------------------


def convert(pdf: Path) -> dict:
    bbox = run([tool("pdftotext"), "-bbox", str(pdf), "-"]).decode("utf-8", "replace")
    pages = parse_bbox(bbox)
    if not pages or len(pages) > MAX_PAGES:
        raise ConvertError("unexpected page count")

    rooms: dict[str, list[dict]] = {}
    busy: dict[str, list[dict]] = {}
    seen: set[str] = set()
    with tempfile.TemporaryDirectory() as tmp:
        for number, (width, height, words) in enumerate(pages, start=1):
            try:
                title = parse_title(page_title(words))
                if title is None:
                    continue
                rid = room_id(title.block, title.room)
                if rid in seen:
                    raise ConvertError("duplicate room")
                seen.add(rid)
                image = render_page(pdf, number, Path(tmp))
                if abs(image.width - width) > 1 or abs(image.height - height) > 1:
                    raise ConvertError("cannot read the grid (page size)")
                slots = page_busy(read_grid(words), words, image)
            except ConvertError as e:
                raise ConvertError(f"page {number}: {e}") from e
            rooms.setdefault(title.block, []).append(
                {"id": rid, "floor": floor_of(title.room), "kind": title.kind}
            )
            busy.setdefault(title.block, []).extend(
                {"room": rid, "day": d, "start": s, "end": e} for d, s, e in slots
            )
    return make_feed([{"block": b, "rooms": rooms[b], "busy": busy[b]} for b in rooms])


def make_feed(files: Sequence[dict]) -> dict:
    files = sorted(files, key=lambda f: f["block"])
    return {
        "index": {"blocks": [{"id": f["block"], "name": f"Block {f['block']}"} for f in files]},
        "files": [
            {
                "block": f["block"],
                "rooms": sorted(f["rooms"], key=lambda r: r["id"]),
                "busy": sorted(f["busy"], key=lambda b: (b["room"], b["day"], b["start"], b["end"])),
            }
            for f in files
        ],
    }


def clashes(a: dict, b: dict) -> int:
    """Classes in `a` that share a room and some time with a class in `b`."""
    taken: dict[tuple, list[dict]] = {}
    for file in b["files"]:
        for slot in file["busy"]:
            taken.setdefault((slot["room"], slot["day"]), []).append(slot)
    return sum(
        any(s["start"] < t["end"] and t["start"] < s["end"] for t in taken.get((s["room"], s["day"]), []))
        for file in a["files"]
        for s in file["busy"]
    )


def merge(feeds: Sequence[dict]) -> dict:
    """One feed from several PDFs: busy if any says so, a lab if any says so."""
    rooms: dict[str, dict[str, dict]] = {}
    busy: dict[str, dict[tuple, dict]] = {}
    for i, feed in enumerate(feeds):
        for j, earlier in enumerate(feeds[:i]):
            if (count := clashes(feed, earlier)) > MAX_CLASHES:
                raise ConvertError(
                    f"PDFs {j + 1} and {i + 1} put {count} classes in the same rooms at the same "
                    "times: is one an old version? Keep only the current one"
                )
        for file in feed["files"]:
            known = rooms.setdefault(file["block"], {})
            for room in file["rooms"]:
                if room["id"] not in known or room["kind"] == "lab":
                    known[room["id"]] = room
            busy.setdefault(file["block"], {}).update(
                {(s["room"], s["day"], s["start"], s["end"]): s for s in file["busy"]}
            )
    return make_feed(
        [{"block": b, "rooms": rooms[b].values(), "busy": busy[b].values()} for b in rooms]
    )


def drop_thin(feed: dict) -> tuple[dict, list[str]]:
    """The feed without halls under MIN_CLASSES, or blocks left with no hall; and those halls."""
    held: list[str] = []
    files = []
    for file in feed["files"]:
        count = {r["id"]: 0 for r in file["rooms"]}
        for slot in file["busy"]:
            count[slot["room"]] += 1
        thin = {
            r["id"] for r in file["rooms"] if r["kind"] == "lecture" and count[r["id"]] < MIN_CLASSES
        }
        held.extend(sorted(thin))
        rooms = [r for r in file["rooms"] if r["id"] not in thin]
        if any(r["kind"] == "lecture" for r in rooms):
            busy = [s for s in file["busy"] if s["room"] not in thin]
            files.append({"block": file["block"], "rooms": rooms, "busy": busy})
    return make_feed(files), held


def summary(feed: dict) -> list[str]:
    lines = []
    for file in feed["files"]:
        kinds = [r["kind"] for r in file["rooms"]]
        lines.append(
            f"{file['block']}: {kinds.count('lecture')} lecture, {kinds.count('lab')} lab, "
            f"{len(file['busy'])} busy"
        )
    lines.append(f"total busy: {sum(len(f['busy']) for f in feed['files'])}")
    return lines


def write_atomic(out: Path, feed: dict) -> None:
    partial = out.with_name(out.name + ".partial")
    fd = os.open(partial, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(feed, f, indent=1)
    os.replace(partial, out)


def pdfs_in(paths: Sequence[str]) -> list[tuple[Path, Optional[str]]]:
    """Each PDF with the block whose folder it is in (None outside a block folder)."""
    found: list[tuple[Path, Optional[str]]] = []

    def add_folder(folder: Path) -> None:
        block = folder.name if BLOCK_TOKEN.match(folder.name) else None
        pdfs = sorted(p for p in folder.iterdir() if p.suffix.lower() == ".pdf")
        found.extend((pdf, block) for pdf in pdfs)

    for path in map(Path, paths):
        if path.is_dir():
            add_folder(path)
            for sub in sorted(p for p in path.iterdir() if p.is_dir() and p.name[0] != "."):
                if not BLOCK_TOKEN.match(sub.name):
                    raise ConvertError(f"folder '{sub.name}' is not a block name like D2")
                add_folder(sub)
        elif path.is_file():
            found.append((path, None))
        else:
            raise ConvertError(f"PDF not found: {path}")
    if not found:
        raise ConvertError("PDF not found: the folder has none")
    return found


def only_block(feed: dict, block: str) -> dict:
    files = [f for f in feed["files"] if f["block"] == block]
    if not files:
        raise ConvertError(f"no {block} rooms in this PDF, but it is in the {block} folder")
    return make_feed(files)


def main(argv: Sequence[str]) -> int:
    if len(argv) < 2:
        print("usage: pdf-to-feed.py <timetable.pdf or folder>... <out.json>", file=sys.stderr)
        return 2
    out = Path(argv[-1])
    try:
        if not out.parent.is_dir():
            raise ConvertError("output folder not found")
        feeds = []
        for number, (pdf, block) in enumerate(pdfs_in(argv[:-1]), start=1):
            print(f"PDF {number}: {block + '/' if block else ''}{pdf.name}", flush=True)
            feeds.append(only_block(convert(pdf), block) if block else convert(pdf))
        feed, held = drop_thin(merge(feeds))
        if not feed["files"]:
            raise ConvertError(f"no hall has {MIN_CLASSES} or more classes a week")
        write_atomic(out, feed)
    except ConvertError as e:
        print(f"pdf-to-feed failed: {e}", file=sys.stderr)
        return 1
    for line in summary(feed):
        print(line)
    if held:
        print(f"held back, under {MIN_CLASSES} classes a week: {' '.join(held)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
