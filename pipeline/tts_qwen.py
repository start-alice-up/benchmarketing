# Qwen3-TTS 음성 복제: tools/qw/Scripts/python tts_qwen.py <lines.json> <출력 폴더> <참조.wav> <참조 대본.txt> [속도 1.0]
# tts.py 와 같은 결과를 낸다: 문장마다 line_00.mp3 …, 단어 시각은 timings.json.
# Orca-Reels 파일럿(synth.py)과 같은 방식: 참조 음성 + 참조 대본으로 목소리를 잡고 문장마다 읽힌다.
import hashlib, json, os, re, shutil, sys, time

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


PROMPTS, VOICE = {}, {}


def spk(wav, sr):
    """화자 임베딩(정규화)"""
    y = librosa.resample(wav, orig_sr=sr, target_sr=24000) if sr != 24000 else wav
    with torch.no_grad():
        e = model.model.extract_speaker_embedding(audio=y, sr=24000)
    return torch.nn.functional.normalize(e.float().flatten(), dim=0).cpu()


def pitch(wav, sr):
    """목소리 높이(중앙값 Hz)"""
    f = librosa.yin(wav, fmin=60, fmax=420, sr=sr)
    v = f[(f > 65) & (f < 400)]
    return float(np.median(v)) if len(v) else 0.0


def voice_of(u):
    """그 문장이 따라야 할 목소리의 임베딩과 높이(참조 음성에서 한 번만 잰다)"""
    r = (None if isinstance(u, str) else u.get("ref")) or ref
    if r not in VOICE:
        y, sr0 = librosa.load(r, sr=24000)
        VOICE[r] = (spk(y, sr0), pitch(y, sr0))
    return VOICE[r]


def same(wav, sr, u):
    """참조 목소리와 얼마나 같은 사람으로 들리는지: 음색 일치도에서 높이 차이만큼 깎는다"""
    e, f0 = voice_of(u)
    sim, f = float(spk(wav, sr) @ e), pitch(wav, sr)
    off = abs(f / f0 - 1) if f and f0 else 0.0
    return sim - 0.15 * max(0.0, off - 0.04), sim, off


def prompt_of(u):
    """문장에 ref 가 있으면 그 목소리(2인 대화), 없으면 기본 목소리"""
    r = None if isinstance(u, str) else u.get("ref")
    if not r:
        return prompt
    if r not in PROMPTS:
        PROMPTS[r] = model.create_voice_clone_prompt(ref_audio=r, ref_text=open(u["ref_text"], encoding="utf-8").read().strip())
    return PROMPTS[r]


def synth(text, seed, vp=None):
    sp = speakable(text)
    torch.manual_seed(seed)
    waves, sr = model.generate_voice_clone(text=sp, language="Korean", voice_clone_prompt=vp or prompt, temperature=.60,
                                           max_new_tokens=int(40 + len(sp) * 3.2))
    wav = np.asarray(waves[0], dtype=np.float32)
    if abs(speed - 1) > 0.02:
        wav = librosa.effects.time_stretch(wav, rate=speed)
    return trim(wav, sr), sr


CACHE = os.path.join(HERE, "..", "voice", "cache")
os.makedirs(CACHE, exist_ok=True)
units = json.load(open(lines_f, encoding="utf-8"))
tim, report = [], []
for i, u in enumerate(units):
    text = u if isinstance(u, str) else u["text"]
    t = time.time()
    # 같은 문장·같은 목소리·같은 속도로 만든 적이 있으면 그 음성을 그대로 쓴다(다시 제작해도 목소리가 달라지지 않고, 고친 문장만 새로 만든다)
    rf = (None if isinstance(u, str) else u.get("ref")) or ref
    key = hashlib.sha1(f"{os.path.basename(os.path.dirname(rf))}|{speed}|{text}".encode("utf-8")).hexdigest()[:20]
    cm, cj = os.path.join(CACHE, key + ".mp3"), os.path.join(CACHE, key + ".json")
    if os.path.exists(cm) and os.path.exists(cj):
        c = json.load(open(cj, encoding="utf-8"))
        shutil.copyfile(cm, os.path.join(out, f"line_{i:02d}.mp3"))
        tim.append(c["ws"]); report.append({**c["rep"], "i": i, "cached": True})
        print(i + 1, "/", len(units), "보관된 음성 사용", flush=True)
        continue
    best = None
    # 후보를 여러 개 만들어 ① 발음이 맞고 ② 참조 목소리와 가장 같은 사람으로 들리는 것을 고른다.
    # (문장마다 따로 만들면 음색이 흔들려 다른 사람처럼 들리는 문장이 섞인다)
    for k in range(3):
        wav, sr = synth(text, 27 + 1000 * k, prompt_of(u))
        ws, heard = timings(wav, sr, text)
        sc = score(text, heard)
        sm, sim, off = same(wav, sr, u)
        rank = (sc >= 0.9, sm if sc >= 0.9 else sc)
        if not best or rank > best[0]:
            best = (rank, sc, wav, sr, ws, heard, sim, off)
        if sc >= 0.9 and sim >= 0.982 and off <= 0.08:
            break
    _, sc, wav, sr, ws, heard, sim, off = best
    sf.write(os.path.join(out, f"line_{i:02d}.mp3"), wav, sr, format="MP3")
    tim.append(ws)
    shutil.copyfile(os.path.join(out, f"line_{i:02d}.mp3"), cm)
    json.dump({"ws": ws, "rep": {"text": text, "heard": heard.strip(), "score": round(sc, 2), "tries": k + 1, "same": round(sim, 3), "pitch_off": round(off, 3)}}, open(cj, "w", encoding="utf-8"), ensure_ascii=False)
    report.append({"i": i, "text": text, "heard": heard.strip(), "score": round(sc, 2), "tries": k + 1, "same": round(sim, 3), "pitch_off": round(off, 3)})
    print(i + 1, "/", len(units), round(len(wav) / sr, 1), "초 ·", round(time.time() - t, 1), "초 걸림 · 일치", round(sc, 2), "· 같은 목소리", round(sim, 3), "· 높이 차", round(off, 2), "· 시도", k + 1, flush=True)
json.dump(tim, open(os.path.join(out, "timings.json"), "w", encoding="utf-8"), ensure_ascii=False)
json.dump(report, open(os.path.join(out, "check.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("QWEN_DONE", flush=True)
