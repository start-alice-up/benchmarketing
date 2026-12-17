# 구글 Gemini 음성: python tts_google.py <lines.json> <출력 폴더> [목소리 Kore] [모델] [말투 지시]
# tts.py 와 같은 결과를 낸다: 문장마다 line_00.mp3 …, 단어 시각은 timings.json.
# 대본 전체를 한 번에 읽혀 흐름이 이어지게 한 뒤, 받아쓰기의 단어 시각과 쉬는 구간으로 문장마다 자른다.
# 키는 환경 변수 GEMINI_API_KEY (또는 .env 의 GEMINI_API_KEY / GOOGLE_TTS_KEY).
import base64, difflib, io, json, os, re, subprocess, sys, time, urllib.request, wave

import numpy as np, soundfile as sf

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from ko_text import speakable

lines_f, out = sys.argv[1], sys.argv[2]
voice = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else "Kore"
# 무료 한도(모델마다 하루 요청 수)가 차면 다음 모델로 넘어간다
MODELS = [m for m in [sys.argv[4] if len(sys.argv) > 4 else "", "gemini-3.8-flash-tts", "gemini-3.1-flash-tts-preview", "gemini-3.8-flash-lite-tts", "gemini-2.5-flash-preview-tts"] if m]
MODELS = list(dict.fromkeys(MODELS)); model = MODELS[0]
STYLE = (sys.argv[5] if len(sys.argv) > 5 and sys.argv[5] else
         "Read the transcript aloud as an Instagram Reels voice-over in Korean: a Seoul native in their 30s sharing a quick tip with a friend. "
         "Fast, light, clear, conversational; never like reading a book; relaxed sentence endings; a short natural pause between sentences.") + " Speak ONLY the transcript."
os.makedirs(out, exist_ok=True)


def key():
    for n in ("GEMINI_API_KEY", "GOOGLE_TTS_KEY"):
        if os.environ.get(n):
            return os.environ[n]
    try:
        for ln in open(os.path.join(HERE, "..", ".env"), encoding="utf-8"):
            m = re.match(r"\s*(GEMINI_API_KEY|GOOGLE_TTS_KEY)\s*=\s*(\S+)", ln)
            if m:
                return m[2].strip("\"'")
    except OSError:
        pass
    sys.exit("구글 키가 없어요 (GEMINI_API_KEY)")


KEY = key()
bare = lambda s: re.sub(r"[^0-9A-Za-z가-힣]", "", s)
units = [u if isinstance(u, str) else u["text"] for u in json.load(open(lines_f, encoding="utf-8"))]
spoken = [speakable(re.sub(r"<[^>]+>", "", u)) for u in units]


def synth():
    global model
    body = {"contents": [{"parts": [{"text": STYLE + "\n\n#### TRANSCRIPT\n" + "\n".join(spoken)}]}],
            "generationConfig": {"responseModalities": ["AUDIO"], "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}}}}
    j = None
    while j is None:
        req = urllib.request.Request(f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                                     data=json.dumps(body).encode("utf-8"), headers={"x-goog-api-key": KEY, "Content-Type": "application/json"})
        try:
            j = json.load(urllib.request.urlopen(req, timeout=180))
        except urllib.error.HTTPError as e:
            msg = e.read()[:300].decode("utf-8", "replace").replace("\n", " ")
            if e.code in (429, 404, 503) and MODELS.index(model) + 1 < len(MODELS):
                print(f"{model} 한도 초과({e.code}) → 다음 모델", flush=True); model = MODELS[MODELS.index(model) + 1]; continue
            sys.exit(f"구글 음성 실패 {e.code}: " + msg)
    p = j["candidates"][0]["content"]["parts"][0]["inlineData"]
    raw = base64.b64decode(p["data"])
    if "wav" not in p.get("mimeType", ""):  # 예전 모델은 머리말 없는 PCM(24kHz, 16비트)을 준다
        b = io.BytesIO(); w = wave.open(b, "wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(24000); w.writeframes(raw); w.close(); raw = b.getvalue()
    wav, sr = sf.read(io.BytesIO(raw), dtype="float32")
    return (wav.mean(axis=1) if wav.ndim > 1 else wav), sr


from faster_whisper import WhisperModel
asr = WhisperModel("small", device="cpu", compute_type="int8")


def hear(wav, sr):
    """받아쓰기: (들린 글, [(누적 글자 수, 끝 시각)])"""
    tmp = os.path.join(out, "_a.wav"); sf.write(tmp, wav, sr)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", tmp, "-ar", "16000", "-ac", "1", os.path.join(out, "_b.wav")], check=True)
    a, _ = sf.read(os.path.join(out, "_b.wav"), dtype="float32")
    pts, heard, n = [], "", 0
    for s in asr.transcribe(a, language="ko", word_timestamps=True)[0]:
        heard += s.text
        for w in s.words or []:
            k = len(bare(w.word))
            if k:
                if not pts:
                    pts.append((0.0, max(0.0, w.start)))
                n += k; pts.append((float(n), w.end))
    for f in ("_a.wav", "_b.wav"):
        os.remove(os.path.join(out, f))
    return heard, pts


def silences(wav, sr):
    """쉬는 구간 [(시작, 끝)] — 80ms 넘게 조용한 곳"""
    hop = int(sr * 0.01); n = len(wav) // hop
    rms = np.sqrt((wav[:n * hop].reshape(n, hop) ** 2).mean(axis=1) + 1e-12)
    quiet = rms < max(rms.max() * 0.03, 1e-4)
    res, st = [], None
    for i, q in enumerate(list(quiet) + [False]):
        if q and st is None: st = i
        if not q and st is not None:
            if i - st >= 8: res.append((st * 0.01, i * 0.01))
            st = None
    return res


best = None
for attempt in range(3):
    wav, sr = synth()
    heard, pts = hear(wav, sr)
    sc = difflib.SequenceMatcher(None, bare("".join(spoken)), bare(speakable(heard))).ratio()
    print("시도", attempt + 1, round(len(wav) / sr, 1), "초 · 일치", round(sc, 2), flush=True)
    if not best or sc > best[0]:
        best = (sc, wav, sr, heard, pts)
    if sc >= 0.93:
        break
    time.sleep(1)
sc, wav, sr, heard, pts = best
dur = len(wav) / sr
if len(pts) < 2:
    pts = [(0.0, 0.0), (1.0, dur)]
total = pts[-1][0]
xs, ts = [p[0] for p in pts], [p[1] for p in pts]
at = lambda frac: float(np.interp(frac * total, xs, ts))

# 문장 경계: 글자 수 비율로 어림한 시각에서 가장 가까운 쉬는 구간의 가운데
lens = [max(1, len(bare(s))) for s in spoken]
cum = np.cumsum(lens) / sum(lens)
sil = silences(wav, sr)
cuts = [0.0]
for b in cum[:-1]:
    t = at(float(b))
    near = [((s + e) / 2, abs((s + e) / 2 - t)) for s, e in sil if abs((s + e) / 2 - t) < 0.7 and (s + e) / 2 > cuts[-1] + 0.3]
    cuts.append(min(near, key=lambda x: x[1])[0] if near else max(t, cuts[-1] + 0.3))
cuts.append(dur)

tim, report = [], []
for i, text in enumerate(units):
    a, b = cuts[i], cuts[i + 1]
    seg = wav[int(a * sr):int(b * sr)]
    # 앞뒤 무음 정리
    nz = np.where(np.abs(seg) > max(np.abs(seg).max() * 0.02, 1e-4))[0]
    lead = max(0, nz[0] - int(sr * 0.03)) if len(nz) else 0
    seg = seg[lead:min(len(seg), nz[-1] + int(sr * 0.08))] if len(nz) else seg
    a += lead / sr
    sf.write(os.path.join(out, f"line_{i:02d}.mp3"), seg, sr, format="MP3")
    d = len(seg) / sr
    words = re.sub(r"<[^>]+>", "", text).split()
    wl = [max(1, len(bare(speakable(w)))) for w in words]
    f0, span, acc, ws = (cum[i - 1] if i else 0.0), lens[i] / sum(lens), 0, []
    for w, k in zip(words, wl):
        s = min(d, max(0.0, at(f0 + span * acc / sum(wl)) - a)); acc += k
        e = min(d, max(s + 0.05, at(f0 + span * acc / sum(wl)) - a))
        ws.append({"w": w, "s": round(s, 3), "e": round(e, 3)})
    tim.append(ws)
    report.append({"i": i, "text": text, "dur": round(d, 2)})
json.dump(tim, open(os.path.join(out, "timings.json"), "w", encoding="utf-8"), ensure_ascii=False)
json.dump({"engine": model, "voice": voice, "score": round(sc, 2), "heard": heard.strip(), "units": report}, open(os.path.join(out, "check.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
sf.write(os.path.join(out, "_full.wav"), wav, sr)
print("GOOGLE_DONE", round(dur, 1), "초", flush=True)
