#!/usr/bin/env python3
"""Скачивает отобранные файлы Викисклада (≤1600 px по ширине) в img/then, img/now и делает миниатюры 320 px в img/thumbs.
Список файлов — PHOTOS ниже. Запуск из папки klimenta: python3 tools/fetch_images.py"""
import json, re, sys, time, urllib.parse, urllib.request
from pathlib import Path
from PIL import Image
B = Path(__file__).resolve().parent.parent
UA = {"User-Agent": "klimenta-excursion/1.0 (https://vlk2017.github.io/simonov-excursion/klimenta/; atilektus@gmail.com)"}

# local -> файл на Викискладе
PHOTOS = {
  "then/postcard-1870-1890.jpg": "File:Москва. Церковь Св. Климента (в Климент.пер.) 1870~1890гг past933731 e1.jpg",
  "then/church-1883.jpg": "File:Church of Saint Clement (Moscow).jpg",
  "now/east-2009.jpg": "File:Church of Saint Clement, the Pope of Rome 2009.jpg",
  "now/east-trees-2009.jpg": "File:Ch Mosc IMG 7069.JPG",
  "now/domes-2012.jpg": "File:Храм Великомученника Климентия в Климентовском переулке (XVII в.).JPG",
  "now/lane-2018.jpg": "File:Moscow StClementChurch 001 0344.jpg",
  "now/panorama-2026.jpg": "File:Church of Saint Clement, the Pope of Rome (2026-10-31).jpg",
  "now/fence-2015a.jpg": "File:Ограда с воротами Храма сщмч. Климента, папы Римского 03.JPG",
  "now/fence-2015b.jpg": "File:Ограда с воротами Храма сщмч. Климента, папы Римского 04.JPG",
  "now/angels-2023.jpg": "File:Декоративные элементы церкви Климента на Пятницкой улице 2023 01.jpg",
  "now/windows-2010.jpg": "File:Church of the Holy Martyr Clement, 2010 03.jpg",
  "now/iconostasis-2018.jpg": "File:Moscow StClementChurch 001 6944a.jpg",
  "now/interior-2018.jpg": "File:Moscow StClementChurch 001 6944.jpg",
  "now/interior-nave-2018.jpg": "File:Moscow StClementChurch 001 6976.jpg",
  "now/dome-2022.jpg": "File:Храм священномученика Климента Папы Римского в Москве.jpg",
  "now/belltower-2014.jpg": "File:Церковь священномученика Климента, папы Римского Москва1.jpg",
  "now/belltower-2015.jpg": "File:Церковь Климента Москва 05.JPG",
  "now/belltower-2015b.jpg": "File:Церковь Климента Москва 07.JPG",
  "now/church-2013.jpg": "File:Church of Saint Clement, the Pope of Rome 5467.JPG",
  "now/church-2013b.jpg": "File:Moscow ChurchStClement1.jpg",
  "now/church-2010.jpg": "File:Church of the Holy Martyr Clement, 2010 05.jpg",
  "now/heritage-sign-2015.jpg": "File:Церковь Климента Москва 08.JPG",
}

def api(**p):
    p["format"] = "json"
    req = urllib.request.Request("https://commons.wikimedia.org/w/api.php", data=urllib.parse.urlencode(p).encode(), headers=UA)
    return json.load(urllib.request.urlopen(req, timeout=60))

def main():
    meta = {}
    for rel, title in PHOTOS.items():
        out = B / "img" / rel
        d = api(action="query", titles=title, prop="imageinfo", iiprop="url|size|extmetadata", iiurlwidth=1600,
                iiextmetadatafilter="DateTimeOriginal|Artist|LicenseShortName|ImageDescription")
        ii = list(d["query"]["pages"].values())[0]["imageinfo"][0]
        em = ii["extmetadata"]; g = lambda k: re.sub(r"<[^>]+>", "", em.get(k, {}).get("value", "")).strip()
        meta[rel] = dict(title=title, width=ii["width"], height=ii["height"], date=g("DateTimeOriginal"), artist=g("Artist"), license=g("LicenseShortName"))
        if not out.exists():
            url = ii["thumburl"] if ii["width"] > 1600 else ii["url"]
            for _ in range(5):
                try:
                    out.write_bytes(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90).read()); break
                except Exception as e:
                    time.sleep(3)
            im = Image.open(out).convert("RGB")
            if im.width > 1600: im = im.resize((1600, round(im.height * 1600 / im.width)), Image.LANCZOS)
            im.save(out, "JPEG", quality=84, optimize=True)
        im = Image.open(out).convert("RGB")
        th = B / "img" / "thumbs" / (Path(rel).stem + ("-now" if rel.startswith("now/") else "") + ".jpg")
        t = im.copy(); t.thumbnail((320, 320)); t.save(th, "JPEG", quality=80, optimize=True)
        print(rel, im.size, meta[rel]["license"], meta[rel]["artist"][:30])
    (B / "tools" / "commons_meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")

if __name__ == "__main__":
    main()
