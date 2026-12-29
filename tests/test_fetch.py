import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path

from pipeline import fetch


def geojson(path: Path, n: int):
    path.write_text(json.dumps({"type": "FeatureCollection",
                                "features": [{"type": "Feature", "geometry": None, "properties": {"NAME": str(i)}}
                                             for i in range(n)]}))


class KeptCopyTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.kept = self.dir / "kept"
        self.dest = self.dir / "dgs_parks.geojson"

    def tearDown(self):
        self.tmp.cleanup()

    def download(self, n, day):
        geojson(self.dest, n)
        return fetch.settle_download("parks", self.dest, self.kept, today=dt.date.fromisoformat(day))

    def test_a_normal_download_is_used_and_kept(self):
        self.assertIsNone(self.download(440, "2026-12-20"))
        self.assertEqual(fetch.record_count(self.kept / self.dest.name), 440)
        self.assertIsNone(self.download(430, "2026-12-27"))  # a small drop is normal
        self.assertEqual(fetch.record_count(self.kept / self.dest.name), 430)

    def test_a_much_smaller_download_is_replaced_by_the_kept_copy(self):
        self.download(440, "2026-12-20")
        note = self.download(105, "2026-12-27")
        self.assertEqual(note, {"source": "parks", "downloaded": 105, "kept": 440, "kept_from": "2026-12-20"})
        self.assertEqual(fetch.record_count(self.dest), 440)
        index = json.loads((self.kept / "index.json").read_text())
        self.assertEqual(index[self.dest.name], {"count": 440, "saved": "2026-12-20"})  # the bad file isn't kept

    def test_a_kept_copy_that_is_too_old_stops_the_update(self):
        self.download(440, "2026-10-01")
        with self.assertRaises(RuntimeError):
            self.download(105, "2026-12-27")

    def test_with_nothing_kept_the_download_is_used(self):
        self.assertIsNone(self.download(105, "2026-12-27"))  # the audit still compares it with the last build

    def test_csv_rows_are_counted(self):
        p = self.dir / "dgs_x.csv"
        p.write_text("a,b\n1,2\n3,4\n")
        self.assertEqual(fetch.record_count(p), 2)


if __name__ == "__main__":
    unittest.main()
