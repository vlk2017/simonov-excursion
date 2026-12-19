import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from check_temple_routes import inspect, REQUIRED_SHELL, safe_path


class RouteReleaseCheck(unittest.TestCase):
    def make_route(self, root):
        for rel in (*REQUIRED_SHELL, "audio/01.mp3", "scripts/01.txt",
                    "img/now/front.jpg", "img/thumbs/front-now.jpg"):
            p = root / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text("test")
        (root / "sw.js").write_text('const CACHE = "sample-v1"; // offline-bundle-v2')
        payload = {"title":"Объект","place":"Москва", "points":[{
            "id":"front","num":1,"title":"Начало","lat":55.0,"lon":37.0,
            "script":"scripts/01.txt","audioLocal":"audio/01.mp3",
            "scene":{"where":"У ограды","look":"Портик"},
            "photos":[{"src":"img/now/front.jpg","year":"2020","author":"Автор",
                       "license":"CC BY-SA 4.0","commons":"https://commons.wikimedia.org/wiki/File:Sample.jpg"}]
        }]}
        (root / "data/points.json").write_text(json.dumps(payload))
        return payload

    def test_existing_assets_pass_static_but_not_automatically_decode(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.make_route(root)
            r = inspect("sample", root)
            self.assertEqual(r["errors"], [])
            self.assertEqual(r["local_tracks"], 1)
            self.assertEqual(r["decoded_tracks"], 0)

    def test_remote_audio_missing_thumbnail_and_legacy_worker_block(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            d = self.make_route(root)
            d["points"][0]["audioLocal"] = None
            d["points"][0]["audio"] = "https://example.org/01.mp3"
            (root / "data/points.json").write_text(json.dumps(d))
            (root / "img/thumbs/front-now.jpg").unlink()
            (root / "sw.js").write_text('const CACHE = "sample-v1";')
            r=inspect("sample",root)
            self.assertEqual(r["local_tracks"], 0)
            self.assertEqual(len(r["errors"]),3)

    def test_paths_stay_inside_route(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            for x in ("../secrets.txt","/home/name","img/a.jpg?x=1","https://example.org/a"):
                with self.assertRaises(ValueError):
                    safe_path(root,x)
            (root / "link").symlink_to("/tmp")
            with self.assertRaises(ValueError):
                safe_path(root,"link/outside.txt")


if __name__ == "__main__":
    unittest.main()
