#!/usr/bin/env python3
"""Regenerate the public Moscow catalogue; --check tests without writing."""
import argparse
import json
import re
from html import escape
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
PAGE = ROOT / "moscow/index.html"
MANIFEST = ROOT / "moscow/routes.json"
START = "<!-- catalogue:start -->"
END = "<!-- catalogue:end -->"
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")


class Anchors(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()

    def handle_starttag(self, tag, attrs):
        self.ids.update(v for k, v in attrs if k == "id" and v)


def inspect_link(value):
    url = urlsplit(value)
    if (url.scheme or url.netloc or url.query or not url.path
            or not re.fullmatch(r"[a-zA-Z0-9._/-]+", url.path)
            or url.path.startswith("/") or ".." in url.path.split("/")
            or (url.fragment and not SLUG.fullmatch(url.fragment))):
        raise ValueError(f"Only local repository paths are allowed: {value!r}")
    path = (ROOT / url.path).resolve()
    if path.is_dir():
        path /= "index.html"
    if not path.is_relative_to(ROOT) or not path.is_file() or path.suffix.lower() != ".html":
        raise ValueError(f"Missing destination: {value}")
    if url.fragment:
        parser = Anchors()
        parser.feed(path.read_text(encoding="utf-8"))
        if url.fragment not in parser.ids:
            raise ValueError(f"Missing anchor: {value}")


def visit_information(row):
    info = row.get("visit")
    if info is None:
        return ""
    minutes, short = info["audio_minutes"], info["highlights_minutes"]
    if type(minutes) is not int or type(short) is not int or not 1 <= short <= minutes <= 240:
        raise ValueError("Invalid listening times")
    official = urlsplit(info["official"])
    if official.scheme != "https" or not official.hostname or official.username or official.password:
        raise ValueError("Visit information requires official HTTPS URL")
    base = urlsplit(row["route"])
    if base.fragment or not base.path.endswith("/"):
        raise ValueError("Point links require a route directory")
    folder = (ROOT / base.path).resolve()
    index = json.loads((folder / "data/points.json").read_text(encoding="utf-8"))
    known = {stop["id"] for stop in index["points"]}
    picks, seen = [], set()
    for stop in info["highlights"]:
        key, label = stop["id"], stop["label"]
        if key not in known or key in seen or not SLUG.fullmatch(key):
            raise ValueError(f"Unknown, invalid or repeated stop: {key}")
        seen.add(key)
        href = escape("../" + base.path + "#point=" + key, quote=True)
        picks.append(f'<li><a href="{href}">{escape(label)}</a></li>')
    if not picks:
        raise ValueError("Missing selected point links")
    link = escape(official.geturl(), quote=True)
    label = "истории" if len(picks) in (2, 3, 4) else "историй" if len(picks) > 1 else "история"
    return (
        f'<p class="route-facts">Около {minutes} мин аудио <span>·</span> Время на переходы отдельно</p>'
        '<section class="visit-guide"><h3>Перед выходом</h3>'
        f'<p>{escape(info["summary"])} '
        f'<a href="{link}">Проверьте доступ и расписание у подворья ↗</a></p>'
        '<p>Если связь слабая, заранее откройте маршрут и проверьте, что пакет сохранился.</p></section>'
        '<section class="quick-guide"><h3>Послушать главное</h3>'
        f'<p class="muted">{len(picks)} {label}, около {short} мин аудио. Это подборка, не отдельный пеший маршрут.</p>'
        f'<ul class="links quick-links">{"".join(picks)}</ul></section>'
    )


def render(doc):
    if doc.get("version") != 1 or not isinstance(doc.get("routes"), list):
        raise ValueError("Expected catalogue manifest version 1")
    live, queued = [], []
    seen = set()
    for row in doc["routes"]:
        slug, stage, title = row["slug"], row["stage"], escape(row["title"])
        if not SLUG.fullmatch(slug) or slug in seen or slug in {"next", "main"}:
            raise ValueError(f"Invalid or duplicate slug: {slug}")
        seen.add(slug)
        for key in ("route", "archive", "film"):
            if key in row:
                inspect_link(row[key])
        if stage == "live":
            if type(row.get("stops")) is not int or row["stops"] < 1:
                raise ValueError(f"Missing stop count: {slug}")
            count = row["stops"]
            end = "остановка" if count % 10 == 1 and count % 100 != 11 else "остановки" if 2 <= count % 10 <= 4 and not 12 <= count % 100 <= 14 else "остановок"
            links = []
            for key, label in [
                ("route", "Открыть аудиопрогулку"),
                ("archive", "Фотоархив и шторка «было — стало»"),
                ("film", "Киноархив: ссылки на фильмы"),
            ]:
                if key in row:
                    css = ' class="primary"' if key == "route" else ""
                    href = escape("../" + row[key], quote=True)
                    links.append(f'<li><a{css} href="{href}">{label}</a></li>')
            if "route" not in row:
                raise ValueError(f"No public entry point: {slug}")
            live.append(
                f'<section class="feature" aria-labelledby="{slug}">'
                '<p class="eyebrow">ОТКРЫТЫЙ МАРШРУТ</p>'
                f'<h2 id="{slug}">{title}</h2><p class="muted">{escape(row["address"])}</p>'
                f'<p>{count} {end}. {escape(row["description"])}</p>'
                f'<ul class="links">{"".join(links)}</ul>{visit_information(row)}</section>'
            )
        elif stage == "audio_review":
            base, start = row["route"], row["first_stop"]
            if not base.endswith("/") or not SLUG.fullmatch(start):
                raise ValueError(f"Invalid path to the first audio stop: {slug}")
            index = json.loads((ROOT / base / "data/points.json").read_text(encoding="utf-8"))
            points, minutes = index["points"], row["audio_minutes"]
            if (not points or points[0]["id"] != start or row["stops"] != len(points)
                    or not all(point.get("audioLocal") or point.get("audio") for point in points)
                    or type(minutes) is not int or not 1 <= minutes <= 240):
                raise ValueError(f"Audio catalogue metadata differs from route: {slug}")
            route = escape("../" + base, quote=True)
            note = escape(row.get("audio_note", ""))
            note = f" {note}" if note else ""
            live.append(
                f'<section class="feature" aria-labelledby="{slug}">'
                '<p class="eyebrow">АУДИОПРОГУЛКА · ПРЕЖНЯЯ ЗАПИСЬ</p>'
                f'<h2 id="{slug}">{title}</h2><p class="muted">{escape(row["address"])}</p>'
                f'<p>{escape(row["description"])}</p>'
                f'<p class="route-facts">{len(points)} остановок <span>·</span> около {minutes} мин аудио</p>'
                f'<ul class="links"><li><a class="primary" href="{route}#point={start}">К первой записи</a></li>'
                f'<li><a href="{route}">Открыть весь маршрут</a></li></ul>'
                f'<p class="muted">Доступна прежняя озвучка. Новая ещё не опубликована.{note}</p></section>'
            )
        elif stage == "text":
            count = row.get("stops")
            if type(count) is not int or count < 1:
                raise ValueError(f"Missing stop count: {slug}")
            route = escape("../" + row["route"], quote=True)
            links = [f'<li><a class="primary" href="{route}">Открыть текстовый маршрут</a></li>']
            for key, label in (("film", "Смотреть хронику"), ("archive", "Архив и источники")):
                if key in row:
                    href = escape("../" + row[key], quote=True)
                    links.append(f'<li><a href="{href}">{label}</a></li>')
            live.append(
                f'<section class="feature text-route" aria-labelledby="{slug}">'
                '<p class="eyebrow">ТЕКСТОВЫЙ МАРШРУТ · БЕЗ ОЗВУЧКИ</p>'
                f'<h2 id="{slug}">{title}</h2><p class="muted">{escape(row["address"])}</p>'
                f'<p>Остановок: {count}. {escape(row["description"])}</p>'
                f'<ul class="links">{"".join(links)}</ul></section>'
            )
        elif stage in {"review", "queued"}:
            label = "На проверке" if stage == "review" else "Запланировано"
            note = f'<p class="muted">{escape(row["remaining"])}</p>' if row.get("remaining") else ""
            address = f'<p class="muted">{escape(row["address"])}</p>' if row.get("address") else ""
            link = ""
            if stage == "review" and row.get("route"):
                href = escape("../" + row["route"], quote=True)
                name = escape("Открыть предварительную версию: " + row["title"], quote=True)
                link = f'<p class="links"><a href="{href}" aria-label="{name}">Открыть предварительную версию →</a></p>'
            queued.append(f'<li id="{slug}"><p class="eyebrow">{label}</p><h3>{title}</h3>{address}{note}{link}</li>')
        else:
            raise ValueError(f"Unknown stage: {stage}")
    if not live:
        raise ValueError("Catalogue needs at least one open route")
    backlog = (
        '<section aria-labelledby="next"><h2 id="next">В подготовке</h2>'
        '<p class="muted">Предварительные версии уже можно открыть, но их проверка не закончена.</p>'
        f'<ul class="next">{"".join(queued)}</ul></section>'
    ) if queued else ""
    return "\n".join(live + ([backlog] if backlog else []))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    original = PAGE.read_text(encoding="utf-8")
    if original.count(START) != 1 or original.count(END) != 1:
        raise SystemExit("Expected one catalogue marker pair")
    head, tail = original.split(START)
    _, foot = tail.split(END)
    updated = head + START + "\n" + render(json.loads(MANIFEST.read_text(encoding="utf-8"))) + "\n" + END + foot
    if args.check:
        if original != updated:
            raise SystemExit("Catalogue stale: run python3 tools/build_moscow_catalogue.py")
        print("Catalogue is current; all routes and fragments validated")
    else:
        PAGE.write_text(updated, encoding="utf-8")


if __name__ == "__main__":
    main()
