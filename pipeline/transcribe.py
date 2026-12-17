# 받아쓰기: python transcribe.py <영상> <결과.json>
# 그래픽카드가 되면 쓰고, 안 되면 CPU로 넘어간다.
import json, os, subprocess, sys

import numpy as np

from faster_whisper import WhisperModel

src, out = sys.argv[1], sys.argv[2]

# 소리를 ffmpeg로 직접 풀어 넘긴다(내장 디코더 버전 문제를 피함)
raw = subprocess.run(["ffmpeg", "-v", "error", "-i", src, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"], capture_output=True).stdout
audio = np.frombuffer(raw, dtype=np.float32)
if audio.size == 0:  # 소리 없는 영상
    json.dump({"text": "", "words": []}, open(out, "w", encoding="utf-8"))
    print(0)
    sys.exit(0)


def load():
    try:
        m = WhisperModel("small", device="cuda", compute_type="int8_float16")
        list(m.transcribe(audio[:16000 * 5], language="ko")[0])  # 실제로 도는지 확인
        return m
    except Exception:
        return WhisperModel("small", device="cpu", compute_type="int8")


model = load()
segments, info = model.transcribe(audio, language="ko", word_timestamps=True, vad_filter=True)
words, text = [], []
for s in segments:
    text.append(s.text.strip())
    for w in s.words or []:
        words.append({"w": w.word, "s": round(w.start, 2), "e": round(w.end, 2)})
with open(out, "w", encoding="utf-8") as f:
    json.dump({"text": " ".join(text), "words": words}, f, ensure_ascii=False)
print(len(words))
