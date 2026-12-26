"""Tests for scripts/pdf-to-feed.py on synthetic pages only (no real timetable data).

    python3 -I tests/test_pdf_to_feed.py      (also run by tests/pdf-to-feed.test.ts)
"""

from __future__ import annotations

import importlib.util
import io
import sys
import tempfile
import unittest
from contextlib import redirect_stderr
from pathlib import Path

sys.dont_write_bytecode = True  # keep the tree free of __pycache__
SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "pdf-to-feed.py"
_spec = importlib.util.spec_from_file_location("pdf_to_feed", SCRIPT)
assert _spec and _spec.loader
ptf = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ptf)

# A synthetic page: 8 period columns 50 pt wide from x=80, 6 day rows 40 pt tall from y=50.
COL_LEFT, COL_W, ROW_TOP, ROW_H = 80, 50, 50, 40
WIDTH, HEIGHT = COL_LEFT + 8 * COL_W + 20, ROW_TOP + 6 * ROW_H + 20
TIMES = [("9:30", "10:20"), ("10:20", "11:10"), ("11:20", "12:10"), ("12:10", "13:00"),
         ("13:05", "13:55"), ("13:55", "14:45"), ("14:45", "15:35"), ("15:35", "16:25")]
DAY_NAMES = ["Mo", "Tu", "We", "Th", "Fr", "Sa"]


def col_x(k: int) -> float:
    return COL_LEFT + k * COL_W + COL_W / 2


def row_y(d: int) -> float:
    return ROW_TOP + d * ROW_H + ROW_H / 2


def header_words() -> list:
    words = []
    for k, (start, end) in enumerate(TIMES):
        cx = col_x(k)
        words.append(ptf.Word(cx - 3, 26, cx + 3, 36, str(k + 1)))
        words.append(ptf.Word(cx - 20, 38, cx - 6, 44, start))
        words.append(ptf.Word(cx - 5, 38, cx - 3, 44, "-"))
        words.append(ptf.Word(cx - 2, 38, cx + 18, 44, end))
    for d, name in enumerate(DAY_NAMES):
        words.append(ptf.Word(20, row_y(d) - 8, 50, row_y(d) + 8, name))
    words.append(ptf.Word(300, 0, 330, 18, "000"))  # not a title: too short
    return words


def cell_words(day: int, first: int, last: int) -> list:
    """Placeholder text centred across periods first..last (0-based) of a day row."""
    cx = (col_x(first) + col_x(last)) / 2
    y = row_y(day)
    return [ptf.Word(cx - 15, y - 12, cx + 15, y - 6, "aaa"),
            ptf.Word(cx - 15, y - 3, cx + 15, y + 3, "bbb"),
            ptf.Word(cx - 15, y + 6, cx + 15, y + 12, "ccc")]


def grid_image(merged: dict[int, set[int]]) -> "ptf.Image":
    """Grid lines on white; `merged[day]` lists inner boundaries (1..7) left out on that row."""
    px = bytearray([255]) * (WIDTH * HEIGHT)
    for d in range(7):
        y = ROW_TOP + d * ROW_H
        for x in range(COL_LEFT, COL_LEFT + 8 * COL_W + 1):
            px[y * WIDTH + x] = 0
    for d in range(6):
        for b in range(9):
            if b in merged.get(d, set()):
                continue
            x = COL_LEFT + b * COL_W
            for y in range(ROW_TOP + d * ROW_H, ROW_TOP + (d + 1) * ROW_H + 1):
                px[y * WIDTH + x] = 0
    return ptf.Image(WIDTH, HEIGHT, bytes(px))


class BusySpans(unittest.TestCase):
    def test_single_periods_are_separate_classes(self):
        lines = [True] * 7
        filled = [True, False, True, False, False, False, False, True]
        self.assertEqual(ptf.busy_spans(lines, filled), [(0, 0), (2, 2), (7, 7)])

    def test_two_periods_without_a_line_are_one_class(self):
        lines = [False] + [True] * 6
        filled = [True, False, False, False, False, False, False, False]
        self.assertEqual(ptf.busy_spans(lines, filled), [(0, 1)])

    def test_three_periods_without_lines_are_one_class(self):
        lines = [True, True, True, True, False, False, True]
        filled = [False, False, False, False, False, True, False, False]
        self.assertEqual(ptf.busy_spans(lines, filled), [(4, 6)])

    def test_empty_row_has_no_classes(self):
        self.assertEqual(ptf.busy_spans([True] * 7, [False] * 8), [])

    def test_empty_merged_cell_stays_free(self):
        self.assertEqual(ptf.busy_spans([False] * 7, [False] * 8), [])

    def test_mismatched_lengths_are_rejected(self):
        with self.assertRaises(ValueError):
            ptf.busy_spans([True] * 8, [False] * 8)


class Titles(unittest.TestCase):
    def test_title_variants(self):
        cases = {
            "103 D2": ("D2", "103", "lecture"),
            "207 D2 LAB": ("D2", "207", "lab"),
            "508-A D2 LAB": ("D2", "508-A", "lab"),
            "312 D2 SS LAB": ("D2", "312", "lab"),
            "209 LAB D3": ("D3", "209", "lab"),
            "504 SS LAB D3": ("D3", "504", "lab"),
            "204 D3 T": ("D3", "204", "lecture"),
            "313 D2": ("D2", "313", "lab"),  # untitled labs, see UNTITLED_LABS
            "315 D2": ("D2", "315", "lab"),
            "318 D2": ("D2", "318", "lab"),
            "313 D3": ("D3", "313", "lecture"),
        }
        for text, (block, room, kind) in cases.items():
            with self.subTest(text=text):
                self.assertEqual(ptf.parse_title(text), ptf.Title(block, room, kind))

    def test_online_page_is_skipped(self):
        self.assertIsNone(ptf.parse_title("Online"))

    def test_unknown_title_shapes_fail(self):
        for text in ["", "D2", "103", "103 D2 D3", "103 D2 HALL", "1O3 D2", "103 d2", "Online 2"]:
            with self.subTest(text=text), self.assertRaises(ptf.ConvertError):
                ptf.parse_title(text)

    def test_room_ids_keep_only_letters_and_digits_after_the_dash(self):
        self.assertEqual(ptf.room_id("D2", "103"), "D2-103")
        self.assertEqual(ptf.room_id("D2", "508-A"), "D2-508A")

    def test_floor_is_the_first_digit(self):
        self.assertEqual(ptf.floor_of("103"), 1)
        self.assertEqual(ptf.floor_of("508-A"), 5)
        with self.assertRaises(ptf.ConvertError):
            ptf.floor_of("x1")


class TimeRanges(unittest.TestCase):
    def test_pads_hours(self):
        self.assertEqual(ptf.parse_time_range("9:30 - 10:20"), ("09:30", "10:20"))

    def test_rejects_bad_ranges(self):
        for text in ["", "9:30", "10:20 - 9:30", "25:00 - 26:00", "9:61 - 10:00"]:
            with self.subTest(text=text), self.assertRaises(ptf.ConvertError):
                ptf.parse_time_range(text)


class Pages(unittest.TestCase):
    def test_reads_single_and_merged_cells_from_the_grid_lines(self):
        words = header_words()
        words += cell_words(0, 0, 0) + cell_words(0, 2, 3) + cell_words(0, 5, 7)
        words += cell_words(1, 7, 7)
        image = grid_image({0: {3, 6, 7}})
        busy = ptf.page_busy(ptf.read_grid(words), words, image)
        self.assertEqual(busy, [
            (1, "09:30", "10:20"),
            (1, "11:20", "13:00"),
            (1, "13:55", "16:25"),
            (2, "15:35", "16:25"),
        ])

    def test_reads_period_times_from_the_header(self):
        grid = ptf.read_grid(header_words())
        self.assertEqual(grid.times[0], ("09:30", "10:20"))
        self.assertEqual(grid.times[7], ("15:35", "16:25"))
        self.assertEqual(sorted(grid.row_centres), [1, 2, 3, 4, 5, 6])

    def test_missing_period_number_is_a_missing_header(self):
        words = [w for w in header_words() if w.text != "5"]
        with self.assertRaisesRegex(ptf.ConvertError, "missing header"):
            ptf.read_grid(words)

    def test_missing_period_time_is_a_missing_header(self):
        words = [w for w in header_words() if w.text != "13:05"]
        with self.assertRaisesRegex(ptf.ConvertError, "missing header"):
            ptf.read_grid(words)

    def test_missing_day_label_is_unreadable(self):
        words = [w for w in header_words() if w.text != "We"]
        with self.assertRaisesRegex(ptf.ConvertError, "cannot read the grid"):
            ptf.read_grid(words)

    def test_page_without_grid_lines_is_unreadable(self):
        words = header_words() + cell_words(0, 0, 0)
        blank = ptf.Image(WIDTH, HEIGHT, bytes([255]) * (WIDTH * HEIGHT))
        with self.assertRaisesRegex(ptf.ConvertError, "cannot read the grid"):
            ptf.page_busy(ptf.read_grid(words), words, blank)

    def test_title_is_the_tall_text_above_the_header(self):
        words = header_words() + [ptf.Word(400, 2, 430, 24, "D2"), ptf.Word(360, 2, 390, 24, "103")]
        self.assertEqual(ptf.page_title(words), "103 D2")


class Poppler(unittest.TestCase):
    def test_parses_pgm(self):
        image = ptf.parse_pgm(b"P5\n# c\n2 1\n255\n\x00\xff")
        self.assertTrue(image.dark(0, 0))
        self.assertFalse(image.dark(1, 0))

    def test_rejects_truncated_pgm(self):
        with self.assertRaises(ptf.ConvertError):
            ptf.parse_pgm(b"P5\n2 2\n255\n\x00")

    def test_parses_bbox_pages(self):
        text = ('<doc><page width="792.000000" height="612.000000">'
                '<word xMin="1.0" yMin="2.0" xMax="3.0" yMax="4.0">A&amp;B</word></page>'
                '<page width="792.000000" height="612.000000"></page></doc>')
        pages = ptf.parse_bbox(text)
        self.assertEqual(len(pages), 2)
        self.assertEqual(pages[0][2], [ptf.Word(1.0, 2.0, 3.0, 4.0, "A&B")])
        self.assertEqual(pages[1][2], [])


def feed_of(block: str, rooms: dict, busy: list) -> dict:
    return {"files": [{"block": block,
                       "rooms": [{"id": r, "floor": 1, "kind": k} for r, k in rooms.items()],
                       "busy": [{"room": r, "day": d, "start": s, "end": e} for r, d, s, e in busy]}]}


def week(room: str, count: int, first: int = 0) -> list:
    """`count` different one-hour classes for `room`, starting at slot `first`."""
    return [(room, 1 + i // 8, f"{9 + i % 8:02}:00", f"{10 + i % 8:02}:00")
            for i in range(first, first + count)]


class Merge(unittest.TestCase):
    def test_a_room_is_busy_when_any_department_uses_it(self):
        a = feed_of("D3", {"D3-101": "lecture"}, week("D3-101", 6))
        b = feed_of("D3", {"D3-101": "lecture"}, week("D3-101", 6, first=6))
        merged = ptf.merge([a, b])
        self.assertEqual(len(merged["files"]), 1)
        self.assertEqual(len(merged["files"][0]["rooms"]), 1)
        self.assertEqual(len(merged["files"][0]["busy"]), 12)
        self.assertEqual(merged["index"]["blocks"], [{"id": "D3", "name": "Block D3"}])

    def test_lab_in_one_pdf_is_a_lab(self):
        a = feed_of("D2", {"D2-317": "lecture"}, [])
        b = feed_of("D2", {"D2-317": "lab"}, [])
        for order in ([a, b], [b, a]):
            self.assertEqual(ptf.merge(order)["files"][0]["rooms"][0]["kind"], "lab")

    def test_two_versions_of_one_timetable_are_refused(self):
        old = feed_of("D2", {"D2-103": "lecture"}, week("D2-103", 30))
        new = feed_of("D2", {"D2-103": "lecture"}, week("D2-103", 30, first=5))
        with self.assertRaisesRegex(ptf.ConvertError, "old version"):
            ptf.merge([old, new])

    def test_double_period_overlapping_single_counts_as_a_clash(self):
        singles = [("D2-103", d, "09:00", "10:00") for d in range(1, 7)]
        doubles = [("D2-103", d, "09:00", "11:00") for d in range(1, 7)]
        self.assertEqual(ptf.clashes(feed_of("D2", {}, singles), feed_of("D2", {}, doubles)), 6)
        after = [("D2-103", d, "10:00", "11:00") for d in range(1, 7)]
        self.assertEqual(ptf.clashes(feed_of("D2", {}, singles), feed_of("D2", {}, after)), 0)


class Thin(unittest.TestCase):
    def test_holds_back_thin_halls_and_blocks_left_without_halls(self):
        d2 = feed_of("D2", {"D2-101": "lecture", "D2-103": "lecture", "D2-207": "lab"},
                     week("D2-101", 9) + week("D2-103", 10))
        d3 = feed_of("D3", {"D3-107": "lecture", "D3-210": "lab"}, week("D3-107", 4))
        kept, held = ptf.drop_thin(ptf.merge([d2, d3]))
        self.assertEqual(held, ["D2-101", "D3-107"])
        self.assertEqual([b["id"] for b in kept["index"]["blocks"]], ["D2"])
        self.assertEqual([r["id"] for r in kept["files"][0]["rooms"]], ["D2-103", "D2-207"])
        self.assertEqual({b["room"] for b in kept["files"][0]["busy"]}, {"D2-103"})


class Cli(unittest.TestCase):
    def run_main(self, args: list) -> tuple[int, str]:
        err = io.StringIO()
        with redirect_stderr(err):
            code = ptf.main(args)
        return code, err.getvalue()

    def test_usage(self):
        self.assertEqual(self.run_main([])[0], 2)

    def test_missing_pdf_fails_without_writing(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "feed.json"
            code, err = self.run_main([str(Path(tmp) / "none.pdf"), str(out)])
            self.assertEqual(code, 1)
            self.assertIn("PDF not found", err)
            self.assertFalse(out.exists())

    def test_one_folder_per_block(self):
        with tempfile.TemporaryDirectory(prefix="tt") as tmp:
            root = Path(tmp)
            for name in ("D2/b.pdf", "D2/a.PDF", "D2/notes.txt", "D3/a.pdf", "all.pdf"):
                (root / name).parent.mkdir(exist_ok=True)
                (root / name).touch()
            (root / "E1").mkdir()  # still waiting for its PDF
            (root / ".git").mkdir()
            found = [(str(p.relative_to(root)), block) for p, block in ptf.pdfs_in([tmp])]
            self.assertEqual(found, [("all.pdf", None), ("D2/a.PDF", "D2"), ("D2/b.pdf", "D2"),
                                     ("D3/a.pdf", "D3")])
            self.assertEqual([b for _, b in ptf.pdfs_in([str(root / "D2")])], ["D2", "D2"])
            with self.assertRaisesRegex(ptf.ConvertError, "PDF not found"):
                ptf.pdfs_in([str(root / "none.pdf")])
            (root / "Block D2").mkdir()
            with self.assertRaisesRegex(ptf.ConvertError, "not a block name"):
                ptf.pdfs_in([tmp])

    def test_a_block_folder_takes_only_its_own_rooms(self):
        both = {"files": feed_of("D2", {"D2-103": "lecture"}, [])["files"]
                + feed_of("D3", {"D3-107": "lecture"}, [])["files"]}
        self.assertEqual([f["block"] for f in ptf.only_block(both, "D3")["files"]], ["D3"])
        with self.assertRaisesRegex(ptf.ConvertError, "no B3 rooms"):
            ptf.only_block(both, "B3")

    def test_summary_counts_rooms_by_kind(self):
        feed = {"files": [{"block": "D9", "rooms": [{"kind": "lecture"}, {"kind": "lab"}],
                           "busy": [{}, {}, {}]}]}
        self.assertEqual(ptf.summary(feed), ["D9: 1 lecture, 1 lab, 3 busy", "total busy: 3"])


if __name__ == "__main__":
    unittest.main()
