# 2026-12-18 08:50 영상(result_mxs7q1ub)을 만든 그때 코드 그대로(커밋 96681a9). 사용자가 이 음성을 골랐다 — 고치지 않는다.
# Qwen3-TTS 음성 복제: tools/qw/Scripts/python tts_qwen_v1.py <lines.json> <출력 폴더> <참조.wav> <참조 대본.txt> [속도 1.0]
# tts.py 와 같은 결과를 낸다: 문장마다 line_00.mp3 …, 단어 시각은 timings.json.
# Orca-Reels 파일럿(synth.py)과 같은 방식: 참조 음성 + 참조 대본으로 목소리를 잡고 문장마다 읽힌다.
import json, os, re, sys, time

os.environ["USE_TF"] = "0"
HERE = os.path.dirname(os.path.abspath(__file__))
lines_f, out, ref = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2]), os.path.abspath(sys.argv[3])
ref_text = open(sys.argv[4], encoding="utf-8").read().strip()
speed = float(sys.argv[5]) if len(sys.argv) > 5 else 1.0
os.makedirs(out, exist_ok=True)
sys.path.insert(0, HERE)

import numpy as np, soundfile as sf, librosa, torch
from ko_text import speakable
from qwen_tts import Qwen3TTSModel

MODEL = "Qwen/Qwen3-TTS-12Hz-0.6B-Base"
t = time.time()
try:
    model = Qwen3TTSModel.from_pretrained(MODEL, device_map="cuda:0", dtype=torch.bfloat16, attn_implementation="sdpa"); dev = "GPU"
    prompt = model.create_voice_clone_prompt(ref_audio=ref, ref_text=ref_text)
except Exception as e:
    print("GPU 실패 → CPU:", str(e)[:160], flush=True)
    torch.cuda.empty_cache(); torch.set_num_threads(6)
    model = Qwen3TTSModel.from_pretrained(MODEL, device_map="cpu", dtype=torch.float32, attn_implementation="sdpa"); dev = "CPU"
    prompt = model.create_voice_clone_prompt(ref_audio=ref, ref_text=ref_text)
print("음성 모델 준비", dev, round(time.time() - t), "초", flush=True)

from faster_whisper import WhisperModel
asr = WhisperModel("small", device="cpu", compute_type="int8")
bare = lambda s: re.sub(r"[^0-9A-Za-z가-힣]", "", s)


def trim(wav, sr):
    """앞뒤 무음을 잘라 문장 사이 간격이 일정하게 한다."""
    iv = librosa.effects.split(wav, top_db=38)
    return wav if not len(iv) else wav[max(0, iv[0][0] - int(sr * 0.03)): min(len(wav), iv[-1][1] + int(sr * 0.08))]


def timings(wav, sr, text):
    """화면 자막 단어(원문)마다 말하는 시각. 받아쓰기의 단어 시각으로 '글자 수 → 시각' 곡선을 만들고 원문 단어를 그 위에 올린다."""
    words = text.split()
    dur = len(wav) / sr
    if not words:
        return [], ""
    pts, heard = [(0.0, 0.0)], ""
    try:
        segs, _ = asr.transcribe(librosa.resample(wav, orig_sr=sr, target_sr=16000), language="ko", word_timestamps=True)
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
    except Exception as e:
        print("받아쓰기 실패, 글자 수 비례로 나눔:", str(e)[:120], flush=True)
    if len(pts) < 2:
        pts = [(0.0, 0.0), (1.0, dur)]
    total = pts[-1][0]
    lens = [max(1, len(bare(speakable(w)))) for w in words]
    cum, res, acc = sum(lens), [], 0
    at = lambda frac: float(np.interp(frac * total, [p[0] for p in pts], [p[1] for p in pts]))
    for w, k in zip(words, lens):
        s, acc = at(acc / cum), acc + k
        res.append({"w": w, "s": round(s, 3), "e": round(max(s + 0.05, at(acc / cum)), 3)})
    return res, heard


import difflib


def score(text, heard):
    """읽으라고 준 말과 받아쓴 말이 얼마나 같은지(0~1). 숫자는 둘 다 한글 읽기로 바꿔 견준다."""
    a, b = bare(speakable(text)), bare(speakable(heard))
    return difflib.SequenceMatcher(None, a, b).ratio() if a else 1.0


def synth(text, seed):
    sp = speakable(text)
    torch.manual_seed(seed)
    waves, sr = model.generate_voice_clone(text=sp, language="Korean", voice_clone_prompt=prompt, temperature=.70,
                                           max_new_tokens=int(40 + len(sp) * 3.2))
    wav = np.asarray(waves[0], dtype=np.float32)
    if abs(speed - 1) > 0.02:
        wav = librosa.effects.time_stretch(wav, rate=speed)
    return trim(wav, sr), sr


units = json.load(open(lines_f, encoding="utf-8"))
tim, report = [], []
for i, u in enumerate(units):
    text = u if isinstance(u, str) else u["text"]
    t = time.time()
    best = None
    # 발음이 뭉개지면(받아쓰기가 원문과 다르면) 다시 읽혀서 가장 잘 나온 것을 쓴다
    for k in range(3):
        wav, sr = synth(text, 27 + i + 1000 * k)
        ws, heard = timings(wav, sr, text)
        sc = score(text, heard)
        if not best or sc > best[0]:
            best = (sc, wav, sr, ws, heard)
        if sc >= 0.9:
            break
    sc, wav, sr, ws, heard = best
    sf.write(os.path.join(out, f"line_{i:02d}.mp3"), wav, sr, format="MP3")
    tim.append(ws)
    report.append({"i": i, "text": text, "heard": heard.strip(), "score": round(sc, 2), "tries": k + 1})
    print(i + 1, "/", len(units), round(len(wav) / sr, 1), "초 ·", round(time.time() - t, 1), "초 걸림 · 일치", round(sc, 2), "· 시도", k + 1, flush=True)
json.dump(tim, open(os.path.join(out, "timings.json"), "w", encoding="utf-8"), ensure_ascii=False)
json.dump(report, open(os.path.join(out, "check.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("QWEN_DONE", flush=True)
