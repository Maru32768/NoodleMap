from contextlib import closing
import sqlite3
import unittest
from unittest.mock import patch

from db import generate_default as seed


SHOP_ID = "ABCDEFAB-1111-4222-8333-444455556666"
MEAL_ID = "ABCDEFAB-1111-4222-8333-444455557777"


class SeedImportTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        template = (seed.DB_DIR / "default.db").as_uri()
        with closing(sqlite3.connect(f"{template}?mode=ro&immutable=1", uri=True)) as source:
            self.expected_counts = {
                table: source.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
                for table in ("shops", "meal_records", "meal_record_shops")
            }
            for (ddl,) in source.execute(
                "SELECT sql FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'"
            ):
                self.db.execute(ddl)

    def load(self, lat="35", lng="139", rate="80", name="麺"):
        shop = {
            "ID": SHOP_ID, "NAME": name, "LAT": lat, "LNG": lng, "ADDRESS": "東京",
            "GOOGLE_PLACE_ID": "", "CLOSED": "FALSE",
        }
        files = {
            "ramen.csv": [shop],
            "udon.csv": [],
            "eaten_shops.csv": [{"id": MEAL_ID, "shop_id": SHOP_ID.lower(), "rate": rate}],
        }
        with patch.object(seed, "rows", side_effect=files.__getitem__):
            seed.import_seed(self.db)

    def test_mixed_case_ids_are_joined_and_stored_lowercase_at_the_bounds(self):
        self.load(lat="-90", lng="180", rate="105")
        result = self.db.execute(
            """SELECT s.id, s.lat, s.lng, s.rate, r.id, r.rate
               FROM shops s JOIN meal_record_shops m ON s.id = m.shop_id
               JOIN meal_records r ON m.meal_record_id = r.id"""
        ).fetchall()
        self.assertEqual(result, [(SHOP_ID.lower(), -90, 180, 100, MEAL_ID.lower(), 100)])

    def test_shop_names_need_text_without_rewriting_the_original(self):
        for name in [None, "", "  ", "　", "\t\n", "\u00a0", " \ufeff　\t"]:
            with self.subTest(name=name):
                with self.assertRaisesRegex(ValueError, "shop name"):
                    self.load(name=name)
                self.assertIsNone(self.db.execute("SELECT 1 FROM shops").fetchone())
        original = "  𠮷野 麺店　"
        self.load(name=original)
        self.assertEqual(self.db.execute("SELECT name FROM shops").fetchone(), (original,))

    def test_bad_numbers_never_turn_into_positions_or_ratings(self):
        for field, limit in [("lat", 90), ("lng", 180), ("rate", None)]:
            bad = ["NaN", "inf", "-inf", "1e999"]
            if limit:
                bad += [str(limit + 0.01), str(-limit - 0.01)]
            for value in bad:
                with self.subTest(field=field, value=value):
                    with self.assertRaises(ValueError):
                        self.load(**{field: value})
                    for table in ["shops", "meal_records", "meal_record_shops"]:
                        self.assertIsNone(self.db.execute(f"SELECT 1 FROM {table}").fetchone())

    def test_checked_in_csvs_still_import_without_invalid_positions(self):
        seed.import_seed(self.db)
        for table, expected in self.expected_counts.items():
            with self.subTest(table=table):
                self.assertGreater(expected, 0)
                count = self.db.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
                self.assertEqual(count, expected)
        self.assertEqual(self.db.execute("PRAGMA foreign_key_check").fetchall(), [])
