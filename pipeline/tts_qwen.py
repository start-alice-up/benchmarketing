# Qwen3-TTS 음성 복제: tools/qw/Scripts/python tts_qwen.py <lines.json> <출력 폴더> <참조.wav> <참조 대본.txt> [속도 1.0]
# tts.py 와 같은 결과를 낸다: 문장마다 line_00.mp3 …, 단어 시각은 timings.json.
# Orca-Reels 파일럿(synth.py + edit.py)과 똑같이 만든다: CPU float32, 문장마다 따로, 시드 27+i, temperature 0.7,
# 그 뒤 앞뒤 무음 자르기 → 긴 쉼 줄이기 → 음량 맞추기. 같은 조건이면 파일럿과 파형이 일치한다(확인함).
# 그래픽카드 절반 정밀(bfloat16)로 돌리면 빠르지만 목소리 높이·음색이 달라져 다른 사람처럼 들린다. 쓰지 않는다.
import hashlib, json, os, re, shutil, subprocess, sys, time

os.environ["USE_TF"] = "0"
HERE = os.path.dirname(os.path.abspath(__file__))
lines_f, out, ref = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2]), os.path.abspath(sys.argv[3])
ref_text_f = os.path.abspath(sys.argv[4])
speed = float(sys.argv[5]) if len(sys.argv) > 5 else 1.0
os.makedirs(out, exist_ok=True)
sys.path.insert(0, HERE)

import numpy as np, soundfile as sf, librosa, torch
from ko_text import speakable
from qwen_tts import Qwen3TTSModel
from faster_whisper import WhisperModel
import difflib

MODEL, RATE = "Qwen/Qwen3-TTS-12Hz-0.6B-Base", 24000
CACHE = os.path.join(HERE, "..", "voice", "cache")
os.makedirs(CACHE, exist_ok=True)
units = json.load(open(lines_f, encoding="utf-8"))
txt = lambda u: u if isinstance(u, str) else u["text"]
ref_of = lambda u: (None if isinstance(u, str) else u.get("ref")) or ref
rtxt_of = lambda u: (None if isinstance(u, str) else u.get("ref_text")) or ref_text_f
vname = lambda r: os.path.basename(os.path.dirname(r))
_fp = {}


def fp(r):
    """참조 음성 파일의 지문: 목소리 이름이 달라도 같은 파일이면 보관된 음성을 같이 쓴다"""
    if r not in _fp:
        _fp[r] = hashlib.sha1(open(r, "rb").read()).hexdigest()[:12]
    return _fp[r]


keyof = lambda u: hashlib.sha1(f"pilot3|{fp(ref_of(u))}|{speed}|{txt(u)}".encode("utf-8")).hexdigest()[:20]
bare = lambda x: re.sub(r"[^0-9A-Za-z가-힣]", "", x)
asr = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=4)

model, PROMPTS = None, {}


def prompt_of(u):
    global model
    if model is None:
        t = time.time(); torch.set_num_threads(6)
        model = Qwen3TTSModel.from_pretrained(MODEL, device_map="cpu", dtype=torch.float32, attn_implementation="sdpa")
        print("음성 모델 준비", round(time.time() - t), "초", flush=True)
    r = ref_of(u)
    if r not in PROMPTS:
        PROMPTS[r] = model.create_voice_clone_prompt(ref_audio=r, ref_text=open(rtxt_of(u), encoding="utf-8").read().strip())
    return PROMPTS[r]


def trim(signal):
    """파일럿 edit.py 의 trim: 앞뒤 무음을 자르고 살짝 페이드"""
    frames = signal[:len(signal) // 240 * 240].reshape(-1, 240)
    active = np.flatnonzero(np.max(abs(frames), axis=1) > 0.012)
    if not len(active):
        return signal
    signal = signal[max(0, active[0] * 240 - 840):min(len(signal), active[-1] * 240 + 1440)].copy()
    signal[:96] *= np.linspace(0, 1, 96); signal[-168:] *= np.linspace(1, 0, 168)
    return tighten(signal)


def tighten(signal):
    """파일럿 edit.py 의 tighten_pauses: 0.32초 넘는 쉼을 0.18초로 줄인다(늘어지는 낭독 느낌 제거)"""
    frame = 240
    blocks = signal[:len(signal) // frame * frame].reshape(-1, frame)
    silent = np.max(abs(blocks), axis=1) < .013
    edge = np.diff(np.r_[0, silent.astype(int), 0])
    for start, end in reversed(list(zip(np.where(edge == 1)[0], np.where(edge == -1)[0]))):
        if end - start < 32 or start == 0:
            continue
        left, right = (start + 9) * frame, (end - 9) * frame
        signal[left - 96:left] *= np.linspace(1, 0, 96); signal[right:right + 96] *= np.linspace(0, 1, 96)
        signal = np.r_[signal[:left], signal[right:]]
    return signal


def faster(signal, sp):
    if abs(sp - 1) < 0.02:
        return signal
    data = subprocess.check_output(["ffmpeg", "-v", "error", "-f", "f32le", "-ac", "1", "-ar", str(RATE), "-i", "-", "-af", f"atempo={sp}", "-f", "f32le", "-"], input=signal.astype("<f4").tobytes())
    return np.frombuffer(data, dtype="<f4").copy()


def level(part):
    """파일럿과 같은 음량 맞춤: 문장마다 크기가 들쭉날쭉하지 않게"""
    active = part[abs(part) > .018]
    if len(active):
        part = part * min(.84 / max(abs(part)), .137 / (np.mean(active ** 2) ** .5))
    return part


def synth(u, seed):
    sp = speakable(txt(u))
    vp = prompt_of(u)
    torch.manual_seed(seed)
    waves, sr = model.generate_voice_clone(text=sp, language="Korean", voice_clone_prompt=vp, temperature=.70, max_new_tokens=max(104, int(40 + len(sp) * 3.2)))
    assert sr == RATE
    return level(faster(trim(np.asarray(waves[0], dtype=np.float32)), speed))


def save_mp3(wav, path):
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "f32le", "-ac", "1", "-ar", str(RATE), "-i", "-", "-c:a", "libmp3lame", "-b:a", "192k", path], input=wav.astype("<f4").tobytes(), check=True)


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




def score(text, heard):
    """읽으라고 준 말과 받아쓴 말이 얼마나 같은지(0~1). 숫자는 둘 다 한글 읽기로 바꿔 견준다."""
    a, b = bare(speakable(text)), bare(speakable(heard))
    return difflib.SequenceMatcher(None, a, b).ratio() if a else 1.0


tim, report = [], []
for i, u in enumerate(units):
    t = time.time(); text = txt(u)
    cm, cj = os.path.join(CACHE, keyof(u) + ".mp3"), os.path.join(CACHE, keyof(u) + ".json")
    dst = os.path.join(out, f"line_{i:02d}.mp3")
    if os.path.exists(cm) and os.path.exists(cj):
        c = json.load(open(cj, encoding="utf-8")); shutil.copyfile(cm, dst)
        tim.append(c["ws"]); report.append({**c["rep"], "i": i, "cached": True})
        print(i + 1, "/", len(units), "보관된 음성 사용", flush=True)
        continue
    best = None
    # 파일럿과 같은 시드(27+i)로 먼저 만들고, 받아쓰기가 대본과 다르면 그 줄만 다시 읽힌다(파일럿의 retake: 43+i)
    for k, seed in enumerate([27 + i, 43 + i, 1043 + i]):
        wav = synth(u, seed)
        ws, heard = timings(wav, RATE, text)
        sc = score(text, heard)
        if not best or sc > best[0]:
            best = (sc, wav, ws, heard, k)
        if sc >= 0.9:
            break
    sc, wav, ws, heard, k = best
    save_mp3(wav, dst); shutil.copyfile(dst, cm)
    rep = {"text": text, "heard": heard.strip(), "score": round(sc, 2), "tries": k + 1, "voice": vname(ref_of(u)), "sec": round(len(wav) / RATE, 2)}
    json.dump({"ws": ws, "rep": rep}, open(cj, "w", encoding="utf-8"), ensure_ascii=False)
    tim.append(ws); report.append({**rep, "i": i})
    print(i + 1, "/", len(units), rep["sec"], "초 ·", round(time.time() - t), "초 걸림 · 일치", rep["score"], "· 시도", k + 1, flush=True)
json.dump(tim, open(os.path.join(out, "timings.json"), "w", encoding="utf-8"), ensure_ascii=False)
json.dump(report, open(os.path.join(out, "check.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("QWEN_DONE", flush=True)
