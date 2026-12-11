#!/usr/bin/env python3
"""Озвучка рассказов Yandex SpeechKit (v1, голос filipp). Читает tts/*.txt, пишет audio/*.mp3 и tools/audio_report.json.
Ключ и folder_id берутся из файла /workspace/.yandex_speechkit_key (строки YANDEX_API_KEY=, YANDEX_FOLDER_ID=) и нигде не печатаются.
Каждый абзац синтезируется отдельно, между абзацами пауза 0,6 с. Фоновой музыки нет."""
import json, subprocess, sys, time, urllib.parse, urllib.request, urllib.error
from pathlib import Path
import numpy as np
B = Path(__file__).resolve().parent.parent
CFG = dict(l.strip().split("=", 1) for l in open("/workspace/.yandex_speechkit_key") if "=" in l)
KEY, FOLDER = CFG["YANDEX_API_KEY"], CFG["YANDEX_FOLDER_ID"]
URL = "https://tts.api.cloud.yandex.net/speech/v1/tts:synthesize"
VOICE, SPEED, SR = "filipp", "0.95", 48000

def synth(text):
    data = urllib.parse.urlencode(dict(text=text, lang="ru-RU", voice=VOICE, speed=SPEED, format="lpcm", sampleRateHertz=SR, folderId=FOLDER)).encode()
    for i in range(6):
        try:
            rq = urllib.request.Request(URL, data=data, headers={"Authorization": "Api-Key " + KEY})
            a = np.frombuffer(urllib.request.urlopen(rq, timeout=90).read(), np.int16)
            if len(a) > SR * 0.3: return a
        except urllib.error.HTTPError as e: print("http", e.code, file=sys.stderr)
        except Exception as e: print("err", type(e).__name__, file=sys.stderr)
        time.sleep(2 + i * 2)
    raise SystemExit("SpeechKit не ответил: " + text[:40])

def main():
    (B / "audio").mkdir(exist_ok=True)
    report = {}
    only = sys.argv[1:]
    for f in sorted((B / "tts").glob("*.txt")):
        if only and f.stem not in only: continue
        paras = [p.strip() for p in f.read_text(encoding="utf-8").split("\n") if p.strip()]
        parts = [np.zeros(int(SR * 0.3), np.int16)]
        for p in paras:
            parts += [synth(p), np.zeros(int(SR * 0.6), np.int16)]
        pcm = B / "audio" / (f.stem + ".raw")
        pcm.write_bytes(np.concatenate(parts).tobytes())
        mp3 = B / "audio" / (f.stem + ".mp3")
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "s16le", "-ar", str(SR), "-ac", "1", "-i", str(pcm), "-codec:a", "libmp3lame", "-b:a", "96k", "-ar", "44100", str(mp3)], check=True)
        pcm.unlink()
        dur = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(mp3)]).decode())
        report[f.stem] = {"seconds": round(dur, 1), "bytes": mp3.stat().st_size, "paragraphs": len(paras)}
        print(f.stem, round(dur, 1), "с", mp3.stat().st_size, "байт", flush=True)
    rp = B / "tools" / "audio_report.json"
    old = json.loads(rp.read_text()) if rp.exists() else {}
    old.update(report)
    rp.write_text(json.dumps(old, ensure_ascii=False, indent=1), encoding="utf-8")
    print("всего", round(sum(v["seconds"] for v in old.values()), 1), "с")

if __name__ == "__main__":
    main()
