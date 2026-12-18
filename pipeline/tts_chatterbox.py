# Chatterbox Multilingual V3 음성: tools/cb/Scripts/python tts_chatterbox.py <lines.json> <출력 폴더> <참조.wav> <참조 대본.txt> [속도 1.0]
# tts.py 와 같은 결과를 낸다: 문장마다 line_00.mp3 …, 단어 시각 timings.json, 그리고 문장 앞 간격 gaps.json.
# 사용자가 준 app.py(Chatterbox + 후보 2개 중 고르기)를 제작기 규격에 맞춘 것:
#  - 화자마다 참조 WAV로 화자 프로필(임베딩)을 등록한다
#  - 문장마다 억양이 다른 후보 2개(exaggeration 0.48 / 0.68)를 만들어
#    ① 대본과 받아쓰기 일치 ② 그 화자와의 유사도(다른 화자와의 차이) ③ 높낮이가 너무 평평하거나 과하지 않음 으로 고른다
#  - 말 앞뒤는 여유(앞 35ms·뒤 65ms)와 8ms 페이드를 남기고 자른다 → 말 시작·끝이 잘리지 않는다
#  - 문장 사이 쉼은 중점 레퍼런스 영상의 쉼 길이에서 추정한다(0.16~0.30초). 질문 뒤 답은 조금 빨리(×0.85), 그 밖에는 숨을 둔다(×1.10)
import difflib, hashlib, json, os, re, shutil, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
lines_f, out, ref = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2]), os.path.abspath(sys.argv[3])
ref_text_f = os.path.abspath(sys.argv[4]) if len(sys.argv) > 4 else ""
speed = float(sys.argv[5]) if len(sys.argv) > 5 else 1.0
STYLE = os.getenv("STYLE_REFERENCE", "")
os.makedirs(out, exist_ok=True)
sys.path.insert(0, HERE)

import numpy as np, soundfile as sf, librosa, torch
from ko_text import speakable
from chatterbox.mtl_tts import ChatterboxMultilingualTTS
from faster_whisper import WhisperModel
from faster_whisper.vad import VadOptions, get_speech_timestamps

CACHE = os.path.join(HERE, "..", "voice", "cache")
os.makedirs(CACHE, exist_ok=True)
units = json.load(open(lines_f, encoding="utf-8"))
txt = lambda u: u if isinstance(u, str) else u["text"]
ref_of = lambda u: (None if isinstance(u, str) else u.get("ref")) or ref
vname = lambda r: os.path.basename(os.path.dirname(r))
bare = lambda x: re.sub(r"[^0-9A-Za-z가-힣]", "", x)
_fp = {}


def fp(r):
    if r not in _fp:
        _fp[r] = hashlib.sha1(open(r, "rb").read()).hexdigest()[:12]
    return _fp[r]


# 사용자가 버린 음성(learn/voice_rejects.json: "목소리|문장" → 횟수)은 다시 쓰지 않는다: 횟수가 시드와 보관 키에 들어간다
_rf = os.path.join(HERE, "..", "learn", "voice_rejects.json")
REJ = json.load(open(_rf, encoding="utf-8")) if os.path.exists(_rf) else {}
rejn = lambda u: REJ.get(f"{vname(ref_of(u))}|{txt(u)}", 0)
keyof = lambda u: hashlib.sha1((f"cb3|{fp(ref_of(u))}|{speed}|{txt(u)}" + (f"|r{rejn(u)}" if rejn(u) else "")).encode("utf-8")).hexdigest()[:20]


def decode_audio(path, rate=16000):
    """확장자와 관계없이 실제 음성 트랙을 읽는다"""
    raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path), "-map", "0:a:0", "-t", "120", "-ac", "1", "-ar", str(rate), "-f", "f32le", "-"], timeout=60)
    return np.frombuffer(raw, dtype="<f4").copy()


def estimate_pause():
    """중점 레퍼런스의 짧은 쉼에서 문장 사이 간격을 추정한다"""
    if not STYLE or not os.path.isfile(STYLE):
        return 0.22
    try:
        audio = decode_audio(STYLE)
        iv = get_speech_timestamps(audio, VadOptions(min_silence_duration_ms=110, speech_pad_ms=0))
        gaps = [(b["start"] - a["end"]) / 16000 for a, b in zip(iv, iv[1:])]
        short = [g for g in gaps if 0.11 <= g <= 0.55]
        return float(np.clip(np.median(short), 0.16, 0.30)) if short else 0.22
    except Exception as e:
        print("쉼 추정 실패, 0.22초 사용:", str(e)[:100], flush=True)
        return 0.22


def unit_vec(v):
    v = np.asarray(v, dtype=np.float32)
    return v / max(float(np.linalg.norm(v)), 1e-8)


def embedding(clips):
    return unit_vec(np.mean(tts.ve.embeds_from_wavs(clips, sample_rate=16000), axis=0))


def enroll(path):
    audio = decode_audio(path)
    windows = [audio]
    for start in range(0, len(audio) - 24000 + 1, 12000):
        w = audio[start:start + 24000]
        if np.sqrt(np.mean(w ** 2)) > 0.012:
            windows.append(w)
    return embedding(windows)


def trim_edges(audio, rate):
    """대사 안쪽 호흡은 두고 앞뒤 공백만 줄인다. 앞 35ms·뒤 65ms 여유와 페이드를 남겨 말머리·말끝이 잘리지 않게 한다."""
    active = np.flatnonzero(np.abs(audio) > 0.012)
    if not len(active):
        raise ValueError("발화가 없습니다")
    audio = audio[max(0, active[0] - round(rate * 0.035)):min(len(audio), active[-1] + round(rate * 0.065))].copy()
    fade = min(round(rate * 0.008), len(audio) // 2)
    if fade:
        ramp = np.linspace(0, 1, fade, dtype=np.float32)
        audio[:fade] *= ramp; audio[-fade:] *= ramp[::-1]
    rms, peak = float(np.sqrt(np.mean(audio ** 2))), float(np.max(np.abs(audio)))
    return audio * min(0.107 / max(rms, 1e-6), 0.90 / max(peak, 1e-6), 3.0)


def pitch_span(a16):
    """유성음 구간의 높낮이 폭(반음)"""
    f0, voiced, _ = librosa.pyin(a16, fmin=100, fmax=550, sr=16000, frame_length=1024, hop_length=240)
    valid = f0[voiced & np.isfinite(f0)]
    if len(valid) < 8:
        return None
    low, high = np.percentile(valid, [20, 80])
    return float(12 * np.log2(high / low))


def timings(a16, dur, text):
    """화면 자막 단어마다 말하는 시각 + 받아쓴 글"""
    words = text.split()
    pts, heard = [(0.0, 0.0)], ""
    segs, _ = asr.transcribe(a16, language="ko", beam_size=4, condition_on_previous_text=False, word_timestamps=True)
    n = 0
    for s in segs:
        heard += s.text
        for w in s.words or []:
            k = len(bare(w.word))
            if not k:
                continue
            if n == 0:
                pts = [(0.0, max(0.0, w.start))]
            n += k
            pts.append((float(n), min(dur, w.end)))
    if len(pts) < 2:
        pts = [(0.0, 0.0), (1.0, dur)]
    total = pts[-1][0]
    lens = [max(1, len(bare(speakable(w)))) for w in words]
    cum, res, acc = sum(lens), [], 0
    at = lambda frac: float(np.interp(frac * total, [p[0] for p in pts], [p[1] for p in pts]))
    for w, k in zip(words, lens):
        s, acc = at(acc / cum), acc + k
        res.append({"w": w, "s": round(s, 3), "e": round(max(s + 0.05, at(acc / cum)), 3)})
    return res, heard.strip()


def faster(signal, rate, sp):
    if abs(sp - 1) < 0.02:
        return signal
    data = subprocess.check_output(["ffmpeg", "-v", "error", "-f", "f32le", "-ac", "1", "-ar", str(rate), "-i", "-", "-af", f"atempo={sp}", "-f", "f32le", "-"], input=signal.astype("<f4").tobytes())
    return np.frombuffer(data, dtype="<f4").copy()


def choose_take(u, i):
    text, r = txt(u), ref_of(u)
    spoken = speakable(text)
    expected = bare(spoken)
    others = [p for k, p in PROFILES.items() if k != r]
    takes = []
    # 후보 2개(억양 0.48 / 0.68). 둘 다 대본과 다르게 읽혔으면(일치 0.85 미만) 시드를 바꿔 2개씩 두 번 더 만든다
    for k, expression in enumerate((0.48, 0.68, 0.48, 0.68, 0.55, 0.62)):
        if k in (2, 4) and takes and max(t[3]["score"] for t in takes) >= 0.85:
            break
        torch.manual_seed(510 + i * 17 + k + 1000 * rejn(u))
        g = tts.generate(spoken, language_id="ko", audio_prompt_path=r, exaggeration=expression, cfg_weight=0.50, temperature=0.74)
        audio = g.detach().cpu().numpy().reshape(-1).astype(np.float32)
        if len(audio) < tts.sr * 0.25 or not np.isfinite(audio).all() or np.max(np.abs(audio)) <= 0.012:
            continue
        audio = faster(trim_edges(audio, tts.sr), tts.sr, speed)
        a16 = librosa.resample(audio, orig_sr=tts.sr, target_sr=16000)
        ws, heard = timings(a16, len(audio) / tts.sr, text)
        match = difflib.SequenceMatcher(None, expected, bare(speakable(heard))).ratio() if expected else 1.0
        voice = embedding([a16])
        own = float(voice @ PROFILES[r])
        margin = own - max([float(voice @ o) for o in others], default=own - 0.1)
        var = pitch_span(a16)
        penalty = 0.05 if var is None else 0.04 * max(0.0, 1.2 - var) + 0.03 * max(0.0, var - 7.0)
        score = 3.0 * match + 0.8 * own + 0.9 * margin - penalty
        takes.append((score, audio, ws, {"text": text, "heard": heard, "score": round(match, 2), "voice": vname(r), "own": round(own, 3), "margin": round(margin, 3),
                                         "pitch_span": None if var is None else round(var, 2), "take": k, "review": bool(match < 0.85 or (others and margin < 0.03)), "sec": round(len(audio) / tts.sr, 2)}))
    if not takes:
        raise ValueError(f"{i + 1}번째 문장에서 음성을 만들지 못했습니다")
    return max(takes, key=lambda t: t[0])[1:]


def save_mp3(wav, rate, path):
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "f32le", "-ac", "1", "-ar", str(rate), "-i", "-", "-c:a", "libmp3lame", "-b:a", "192k", path], input=wav.astype("<f4").tobytes(), check=True)


# 그래픽카드 메모리가 4GB라 두 작업이 한꺼번에 모델을 올리면 둘 다 멈춘다 → 한 번에 하나만(앞 작업이 끝날 때까지 기다린다)
import msvcrt
_lock = open(os.path.join(CACHE, ".tts.lock"), "a+")
_waited = False
while True:
    try:
        _lock.seek(0); msvcrt.locking(_lock.fileno(), msvcrt.LK_NBLCK, 1); break
    except OSError:
        if not _waited:
            print("다른 음성 작업이 끝나기를 기다리는 중…", flush=True); _waited = True
        time.sleep(5)

need = [i for i, u in enumerate(units) if not (os.path.exists(os.path.join(CACHE, keyof(u) + ".mp3")) and os.path.exists(os.path.join(CACHE, keyof(u) + ".json")))]
tts = asr = None
PROFILES = {}
if need:
    t = time.time()
    dev = os.getenv("TTS_DEVICE", "cuda" if torch.cuda.is_available() else "cpu")
    try:
        tts = ChatterboxMultilingualTTS.from_pretrained(device=torch.device(dev), t3_model="v3")
    except Exception as e:
        print("그래픽카드 실패 → CPU:", str(e)[:160], flush=True)
        torch.cuda.empty_cache(); torch.set_num_threads(6); dev = "cpu"
        tts = ChatterboxMultilingualTTS.from_pretrained(device=torch.device("cpu"), t3_model="v3")
    asr = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=4)
    for u in units:
        if ref_of(u) not in PROFILES:
            PROFILES[ref_of(u)] = enroll(ref_of(u))
    print("음성 모델 준비", dev, round(time.time() - t), "초 · 화자", len(PROFILES), flush=True)

pause = estimate_pause()
tim, report, gaps = [], [], []
for i, u in enumerate(units):
    t = time.time()
    cm, cj = os.path.join(CACHE, keyof(u) + ".mp3"), os.path.join(CACHE, keyof(u) + ".json")
    dst = os.path.join(out, f"line_{i:02d}.mp3")
    if i not in need:
        c = json.load(open(cj, encoding="utf-8")); shutil.copyfile(cm, dst)
        ws, rep = c["ws"], {**c["rep"], "cached": True}
    else:
        audio, ws, rep = choose_take(u, i)
        save_mp3(audio, tts.sr, dst); shutil.copyfile(dst, cm)
        json.dump({"ws": ws, "rep": rep}, open(cj, "w", encoding="utf-8"), ensure_ascii=False)
        print(i + 1, "/", len(units), rep["sec"], "초 ·", round(time.time() - t), "초 걸림 · 일치", rep["score"], "· 화자 차", rep["margin"], "· 높낮이", rep["pitch_span"], "· 후보", rep["take"] + 1, flush=True)
    # 질문 뒤의 답은 조금 빨리 받고, 그 밖에는 짧게 숨을 둔다
    gaps.append(0.0 if i == 0 else round(pause * (0.85 if txt(units[i - 1]).strip().endswith("?") else 1.10), 3))
    tim.append(ws); report.append({**rep, "i": i})
json.dump(tim, open(os.path.join(out, "timings.json"), "w", encoding="utf-8"), ensure_ascii=False)
json.dump(gaps, open(os.path.join(out, "gaps.json"), "w", encoding="utf-8"))
json.dump(report, open(os.path.join(out, "check.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("쉼 기준", round(pause, 3), "초", flush=True)
print("CB_DONE", flush=True)
