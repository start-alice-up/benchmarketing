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


def synth(text, seed, vp=None, raw=False):
    sp = speakable(text)
    torch.manual_seed(seed)
    waves, sr = model.generate_voice_clone(text=sp, language="Korean", voice_clone_prompt=vp or prompt, temperature=.70,
                                           max_new_tokens=int(40 + len(sp) * 3.2))
    wav = np.asarray(waves[0], dtype=np.float32)
    if abs(speed - 1) > 0.02:
        wav = librosa.effects.time_stretch(wav, rate=speed)
    return (wav if raw else trim(wav, sr)), sr


CACHE = os.path.join(HERE, "..", "voice", "cache")
os.makedirs(CACHE, exist_ok=True)
units = json.load(open(lines_f, encoding="utf-8"))
N = len(units)
txt = lambda u: u if isinstance(u, str) else u["text"]
ref_of = lambda u: (None if isinstance(u, str) else u.get("ref")) or ref
bare = lambda x: re.sub(r"[^0-9A-Za-z가-힣]", "", x)


def words_of(wav, sr):
    """통짜 음성의 단어별 시각"""
    y = librosa.resample(wav, orig_sr=sr, target_sr=16000) if sr != 16000 else wav
    segs, _ = asr.transcribe(y.astype(np.float32), language="ko", word_timestamps=True)
    return [(w.word.strip(), w.start, w.end) for sg in segs for w in (sg.words or []) if w.word.strip()]


def cut_points(wav, sr, texts):
    """한 번에 읽힌 음성을 문장 경계에서 자를 시각들. 글자 수 비율로 경계 단어를 찾고, 그 근처에서 쉼이 가장 긴 곳을 고른다."""
    W = words_of(wav, sr)
    if len(W) < len(texts):
        return None
    cum = np.cumsum([max(1, len(bare(w[0]))) for w in W]); cum = cum / cum[-1]
    tl = np.cumsum([len(bare(speakable(t))) for t in texts]); tl = tl / tl[-1]
    cuts, lo = [], 0
    for b in tl[:-1]:
        j = int(np.argmin(np.abs(cum - b)))
        cand = [k for k in range(max(lo, j - 2), min(len(W) - 2, j + 2) + 1)]
        if not cand:
            return None
        k = max(cand, key=lambda k: (W[k + 1][1] - W[k][2]) - 0.08 * abs(k - j))
        cuts.append((W[k][2] + W[k + 1][1]) / 2); lo = k + 1
    return cuts


def one_pass(idx, seed):
    """같은 화자의 문장을 한 번에 읽혀 문장별로 자른다 → 문장마다 목소리가 달라지지 않는다"""
    texts = [txt(units[i]) for i in idx]
    wav, sr = synth(" ".join(texts), seed, prompt_of(units[idx[0]]), raw=True)
    cuts = cut_points(wav, sr, texts) if len(texts) > 1 else []
    if cuts is None:
        return None
    edges = [0.0] + cuts + [len(wav) / sr]
    res = []
    for n, t in enumerate(texts):
        seg = trim(wav[int(edges[n] * sr):int(edges[n + 1] * sr)], sr)
        if len(seg) < sr * 0.25:
            return None
        ws, heard = timings(seg, sr, t)
        res.append((score(t, heard), seg, sr, ws, heard))
    return res


tim, report, done = [None] * N, [None] * N, {}
groups = {}
for i, u in enumerate(units):
    groups.setdefault(ref_of(u), []).append(i)
for rf, idx in groups.items():
    t = time.time()
    gkey = hashlib.sha1(("1pass|" + os.path.basename(os.path.dirname(rf)) + f"|{speed}|" + "\n".join(txt(units[i]) for i in idx)).encode("utf-8")).hexdigest()[:20]
    files = [(os.path.join(CACHE, f"{gkey}_{n}.mp3"), os.path.join(CACHE, f"{gkey}_{n}.json")) for n in range(len(idx))]
    if all(os.path.exists(a) and os.path.exists(b) for a, b in files):
        for n, i in enumerate(idx):
            c = json.load(open(files[n][1], encoding="utf-8"))
            shutil.copyfile(files[n][0], os.path.join(out, f"line_{i:02d}.mp3")); tim[i] = c["ws"]; report[i] = {**c["rep"], "i": i, "cached": True}
        print(os.path.basename(os.path.dirname(rf)), len(idx), "문장 · 보관된 음성 사용", flush=True)
        continue
    best = None
    for k in range(3):
        r = one_pass(idx, 27 + 1000 * k)
        if r is None:
            print("자르기 실패, 다시 읽힘", flush=True); continue
        low = min(x[0] for x in r)
        if not best or low > best[0]:
            best = (low, r, k)
        if low >= 0.88:
            break
    if best:
        low, r, k = best
        for n, i in enumerate(idx):
            sc, seg, sr, ws, heard = r[n]
            # 통짜에서 발음이 틀린 문장만 따로 다시 읽힌다(같은 화자의 참조로)
            if sc < 0.8:
                for k2 in range(3):
                    w2, sr2 = synth(txt(units[i]), 500 + i + 1000 * k2, prompt_of(units[i]))
                    ws2, h2 = timings(w2, sr2, txt(units[i])); s2 = score(txt(units[i]), h2)
                    if s2 > sc:
                        sc, seg, sr, ws, heard = s2, w2, sr2, ws2, h2
                    if sc >= 0.9:
                        break
            sf.write(os.path.join(out, f"line_{i:02d}.mp3"), seg, sr, format="MP3")
            rep = {"text": txt(units[i]), "heard": heard.strip(), "score": round(sc, 2), "tries": k + 1, "pitch": round(pitch(seg, sr))}
            shutil.copyfile(os.path.join(out, f"line_{i:02d}.mp3"), files[n][0])
            json.dump({"ws": ws, "rep": rep}, open(files[n][1], "w", encoding="utf-8"), ensure_ascii=False)
            tim[i] = ws; report[i] = {**rep, "i": i}
    else:
        raise SystemExit("음성을 문장별로 자르지 못했습니다")
    print(os.path.basename(os.path.dirname(rf)), len(idx), "문장 ·", round(time.time() - t), "초 걸림 · 최저 일치", round(min(report[i]["score"] for i in idx), 2), "· 높이", [report[i]["pitch"] for i in idx], flush=True)
json.dump(tim, open(os.path.join(out, "timings.json"), "w", encoding="utf-8"), ensure_ascii=False)
json.dump(report, open(os.path.join(out, "check.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("QWEN_DONE", flush=True)
