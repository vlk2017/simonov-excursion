#!/usr/bin/env python3
"""Check static assets before a temple route is marked ready for offline listening."""
import argparse
import json
import math
import re
import shutil
import subprocess
from pathlib import Path, PurePosixPath
from urllib.parse import urlparse

ROUTE_ID = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
REQUIRED_SHELL = ("index.html", "js/app.js", "js/nav-core.js", "sw.js", "data/points.json",
                  "manifest.webmanifest", "SOURCES.md", "RIGHTS.md")
FREE_PHOTOS = re.compile(r"Общественное достояние|CC BY(?:-SA)? [0-9.]+|Free Art License|CC0 [0-9.]+")
DEFAULT = ("krutitsy", "klimenta", "ordynka")


def safe_path(root, value):
    if not isinstance(value, str) or not value or any(c in value for c in "?#\\"):
        raise ValueError(f"не локальный путь: {value!r}")
    p = PurePosixPath(value)
    if p.is_absolute() or ".." in p.parts or "://" in value:
        raise ValueError(f"путь выходит за пределы маршрута: {value!r}")
    result = (root / value).resolve()
    if not result.is_relative_to(root):
        raise ValueError(f"путь выходит за пределы маршрута: {value!r}")
    return result


def thumb_of(src):
    if src.startswith("img/then/"):
        return src.replace("img/then/", "img/thumbs/", 1)
    if src.startswith("img/now/"):
        return re.sub(r"\.jpg$", "-now.jpg", src.replace("img/now/", "img/thumbs/", 1))
    return src


def inspect(slug, root, decode_audio=False):
    root = root.resolve()
    result = {"route": slug, "stops": 0, "local_tracks": 0, "decoded_tracks": 0,
              "photos": 0, "errors": [], "warnings": []}
    err = result["errors"]

    def need(rel, label, prefix=None):
        try:
            if prefix and (not isinstance(rel,str) or not rel.startswith(prefix)):
                raise ValueError(f"ожидался путь с префиксом {prefix}: {rel!r}")
            node = safe_path(root, rel)
            if not node.is_file() or node.stat().st_size == 0:
                raise ValueError(f"файл отсутствует или пуст: {rel}")
            return node
        except ValueError as ex:
            err.append(f"{label}: {ex}")
            return None

    for shell in REQUIRED_SHELL: need(shell, "оболочка")
    try:
        data = json.loads((root / "data/points.json").read_text(encoding="utf-8"))
        points = data["points"]
        if not isinstance(points, list) or not points:
            raise ValueError("список остановок пуст")
    except (OSError, KeyError, TypeError, ValueError) as ex:
        err.append(f"не удалось прочитать остановки: {ex}")
        return result

    result["stops"] = len(points)
    for k in ("title", "place"):
        if not isinstance(data.get(k), str) or not data[k].strip(): err.append(f"маршрут: пустое поле {k}")
    desc = (root / "sw.js").read_text(encoding="utf-8") if (root / "sw.js").is_file() else ""
    cache = re.search(r'const CACHE = "([^"]+)"', desc)
    result["cache"] = cache[1] if cache else None
    if not cache or not cache[1].startswith(slug+"-"):
        err.append("область офлайн-кэша не совпадает с маршрутом")
    if "offline-bundle-v2" not in desc:
        err.append("нет подтверждения полного офлайн-пакета, а не только звука")

    seen_ids, seen_audio, seen_photo = set(), set(), set()
    for i, p in enumerate(points, 1):
        if not isinstance(p, dict):
            err.append(f"остановка {i}: не объект"); continue
        pid = p.get("id")
        label = f"{i}. {pid or 'без ID'}"
        if not isinstance(pid,str) or not ROUTE_ID.fullmatch(pid) or pid in seen_ids:
            err.append(f"{label}: пустой, некорректный или дублированный ID")
        else: seen_ids.add(pid)
        if p.get("num") != i or not p.get("title"):
            err.append(f"{label}: неправильный номер или отсутствует заголовок")
        for n, bound in (("lat",90),("lon",180)):
            val = p.get(n)
            if type(val) not in (int,float) or not math.isfinite(val) or abs(val)>bound:
                err.append(f"{label}: неверная координата {n}")
        need(p.get("script"), label+" текст", "scripts/")
        if p.get("ttsScript"): need(p["ttsScript"], label+" запасной текст", "tts/")
        audio = p.get("audioLocal")
        loc = need(audio, label+" MP3", "audio/")
        if loc:
            if audio in seen_audio or not audio.lower().endswith(".mp3"):
                err.append(f"{label}: нужен отдельный файл MP3")
            else:
                seen_audio.add(audio)
                result["local_tracks"] += 1
                if decode_audio:
                    ffmpeg = shutil.which("ffmpeg")
                    if not ffmpeg: raise SystemExit("Для --decode-audio нужен ffmpeg")
                    proc = subprocess.run([ffmpeg,"-nostdin","-v","error","-xerror","-i",str(loc),
                                           "-map","0:a:0","-f","null","-"], capture_output=True, timeout=120)
                    if proc.returncode: err.append(f"{label}: MP3 не декодируется целиком")
                    else: result["decoded_tracks"] += 1

        photos = p.get("photos")
        if not isinstance(photos,list) or not photos:
            err.append(f"{label}: нет фотографий остановки")
            continue
        photos = [x for x in photos if isinstance(x,dict)]
        paired = [x.get("now") for x in photos]
        for photo in [*photos,*paired,p.get("heroNow"),p.get("nowContext")]:
            if not isinstance(photo,dict): continue
            src = photo.get("src")
            file = need(src,label+" фото","img/")
            if not file: continue
            if src not in seen_photo:
                seen_photo.add(src)
                need(thumb_of(src),label+" миниатюра","img/")
            lic = photo.get("license")
            url = urlparse(photo.get("commons") or "")
            if not photo.get("author") or not photo.get("year") or not isinstance(lic,str) or not FREE_PHOTOS.fullmatch(lic):
                err.append(f"{label}: неполная подпись или нераспознанная лицензия {src}")
            if url.scheme!="https" or url.hostname!="commons.wikimedia.org" or not url.path.startswith("/wiki/File:"):
                err.append(f"{label}: нужна карточка источника фотографии {src}")
        scene = p.get("scene") or {}
        if not all(isinstance(scene.get(k),str) and scene[k].strip() for k in ("where","look")):
            err.append(f"{label}: нет описания безопасной позиции и ориентира")

    result["photos"] = len(seen_photo)
    result["warnings"].append("Очный подход, права на финальный голос, субъективное прослушивание и авиарежим на телефоне проверяются отдельно.")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--route", action="append", metavar="SLUG=PATH")
    parser.add_argument("--decode-audio", action="store_true")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    routes = args.route or [f"{slug}={root / slug}" for slug in DEFAULT]
    result = []
    for spec in routes:
        slug, sep, where = spec.partition("=")
        if not sep or not where or not ROUTE_ID.fullmatch(slug):
            parser.error("формат --route: slug=папка")
        result.append(inspect(slug,Path(where),args.decode_audio))
    caches = {}
    for entry in result:
        if entry.get("cache"):
            caches.setdefault(entry["cache"],[]).append(entry)
    for collisions in caches.values():
        if len(collisions)>1:
            for entry in collisions: entry["errors"].append("кэш используется другим маршрутом")
    print(json.dumps(result,ensure_ascii=False,indent=2))
    return int(any(x["errors"] for x in result))


if __name__ == "__main__":
    raise SystemExit(main())
