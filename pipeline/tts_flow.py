# 이어 말하기: 여러 문장을 한 번에 읽혀서 말의 흐름(높낮이·속도·숨)이 문장 사이에서 끊기지 않게 한다.
# tools/qw/Scripts/python tts_flow.py <lines.json> <출력 폴더> <참조.wav> <참조 대본.txt> [속도 1.0] [한 번에 읽을 글자 수 450]
# 결과 파일은 tts_qwen_v1.py 와 같다(line_00.mp3…, timings.json, check.json). 문장 사이 쉼은 실제로 쉰 길이를 gaps.json 으로 낸다.
import difflib, json, os, re, sys, time
os.environ["USE_TF"] = "0"
HERE = os.path.dirname(os.path.abspath(__file__))
lines_f, out, ref = (os.path.abspath(x) for x in sys.argv[1:4])
ref_text = open(sys.argv[4], encoding="utf-8").read().strip()
speed = float(sys.argv[5]) if len(sys.argv) > 5 else 1.0
LIMIT = int(sys.argv[6]) if len(sys.argv) > 6 else 450
os.makedirs(out, exist_ok=True)
sys.path.insert(0, HERE)
import numpy as np, soundfile as sf, librosa, torch
from ko_text import speakable
from qwen_tts import Qwen3TTSModel
from faster_whisper import WhisperModel

MODEL = "Qwen/Qwen3-TTS-12Hz-0.6B-Base"
try:
    model = Qwen3TTSModel.from_pretrained(MODEL, device_map="cuda:0", dtype=torch.bfloat16, attn_implementation="sdpa")
    prompt = model.create_voice_clone_prompt(ref_audio=ref, ref_text=ref_text)
except Exception as e:
    print("GPU 실패 → CPU:", str(e)[:160], flush=True)
    torch.cuda.empty_cache(); torch.set_num_threads(6)
    model = Qwen3TTSModel.from_pretrained(MODEL, device_map="cpu", dtype=torch.float32, attn_implementation="sdpa")
    prompt = model.create_voice_clone_prompt(ref_audio=ref, ref_text=ref_text)
asr = WhisperModel("small", device="cpu", compute_type="int8")
bare = lambda s: re.sub(r"[^0-9A-Za-z가-힣]", "", s)
size = lambda s: max(1, len(bare(speakable(s))))


def listen(wav, sr):
    segs, _ = asr.transcribe(librosa.resample(wav, orig_sr=sr, target_sr=16000), language="ko", word_timestamps=True)
    return [(w.word, w.start, w.end) for s in segs for w in (s.words or []) if bare(w.word)]


def score(text, heard):
    a, b = bare(speakable(text)), bare(speakable(heard))
    return difflib.SequenceMatcher(None, a, b).ratio() if a else 1.0


def curve(ws, dur):
    n, pts = 0, [(0.0, max(0.0, ws[0][1]) if ws else 0.0)]
    for w, s, e in ws:
        n += len(bare(w)); pts.append((float(n), min(dur, e)))
    return pts if len(pts) > 1 else [(0.0, 0.0), (1.0, dur)]


def cuts(wav, sr, texts, ws):
    """문장 경계마다 실제로 쉰 자리를 찾는다: [(앞 문장 끝, 뒤 문장 시작)]"""
    dur, pts = len(wav) / sr, curve(ws, len(wav) / sr)
    iv = librosa.effects.split(wav, top_db=36, frame_length=1024, hop_length=256) / sr
    gaps = [(iv[k][1], iv[k + 1][0]) for k in range(len(iv) - 1) if iv[k + 1][0] - iv[k][1] >= 0.07]
    tot, acc, res, last = sum(map(size, texts)), 0, [], 0.0
    for t in texts[:-1]:
        acc += size(t)
        at = float(np.interp(acc / tot * pts[-1][0], [p[0] for p in pts], [p[1] for p in pts]))
        # 가까우면서 길게 쉰 곳일수록 문장 경계일 가능성이 높다
        c = [(abs((a + b) / 2 - at) - 1.2 * min(0.5, b - a), a, b) for a, b in gaps if a > last + 0.3 and abs((a + b) / 2 - at) < 1.3]
        if not c:
            return None
        _, a, b = min(c); res.append((a, b)); last = b
    return res


def read(texts, seed):
    sp = " ".join(speakable(t) for t in texts)
    torch.manual_seed(seed)
    waves, sr = model.generate_voice_clone(text=sp, language="Korean", voice_clone_prompt=prompt, temperature=.70, max_new_tokens=int(60 + len(sp) * 3.2))
    wav = np.asarray(waves[0], dtype=np.float32)
    if abs(speed - 1) > 0.02:
        wav = librosa.effects.time_stretch(wav, rate=speed)
    ws = listen(wav, sr); c = cuts(wav, sr, texts, ws)
    if c is None:
        return None
    edge = librosa.effects.split(wav, top_db=38)[[0, -1]] / sr
    st, en = [edge[0][0]] + [b for _, b in c], [a for a, _ in c] + [edge[-1][1]]
    parts = []
    for t, a, b in zip(texts, st, en):
        w = wav[int(max(0, a - 0.03) * sr): int(min(len(wav) / sr, b + 0.07) * sr)]
        hw = listen(w, sr); heard = "".join(x[0] for x in hw)
        parts.append((w, sr, hw, heard.strip(), score(t, heard)))
    return parts, [b - a for a, b in c]


def words_of(text, hw, dur):
    pts, words = curve(hw, dur), text.split(); lens = [size(w) for w in words]; cum, acc, res = sum(lens), 0, []
    at = lambda f: float(np.interp(f * pts[-1][0], [p[0] for p in pts], [p[1] for p in pts]))
    for w, k in zip(words, lens):
        s, acc = at(acc / cum), acc + k
        res.append({"w": w, "s": round(s, 3), "e": round(max(s + 0.05, at(acc / cum)), 3)})
    return res


units = [u if isinstance(u, dict) else {"text": u} for u in json.load(open(lines_f, encoding="utf-8"))]
groups, cur = [], []
for i, u in enumerate(units):
    if cur and sum(size(units[k]["text"]) for k in cur) + size(u["text"]) > LIMIT:
        groups.append(cur); cur = []
    cur.append(i)
groups.append(cur)
got, gap = {}, {0: 0.25}
for g, idx in enumerate(groups):
    t, best = time.time(), None
    def attempt(ix, tries, base):
        b = None
        for k in range(tries):
            r = read([units[i]["text"] for i in ix], base + 1000 * k)
            if not r:
                continue
            sc = [p[4] for p in r[0]]; v = min(sc) + sum(sc) / len(sc)
            if not b or v > b[0]:
                b = (v, r, k + 1)
            if min(sc) >= 0.86:   # 더 높이면 세 번 읽고도 첫 번째가 뽑혀 시간만 는다(2026-12-19)
                break
        return b
    best = attempt(idx, 3, 27 + g)
    if best and min(p[4] for p in best[1][0]) >= 0.7:
        for j, i in enumerate(idx):
            got[i] = (*best[1][0][j], best[2])
            if j:
                gap[i] = best[1][1][j - 1]
    else:   # 묶어서 안 되면 그 묶음만 한 문장씩
        for i in idx:
            b = attempt([i], 4, 27 + i)
            if not b:
                raise SystemExit(f"읽지 못한 문장: {units[i]['text']}")
            got[i] = (*b[1][0][0], b[2])
    print(f"묶음 {g + 1}/{len(groups)} · {len(idx)}문장 · {round(time.time() - t)}초 · 일치", [round(got[i][4], 2) for i in idx], flush=True)
tim, rep = [], []
for i, u in enumerate(units):
    w, sr, hw, heard, sc, tries = got[i]
    sf.write(os.path.join(out, f"line_{i:02d}.mp3"), w, sr, format="MP3")
    tim.append(words_of(u["text"], hw, len(w) / sr)); rep.append({"i": i, "text": u["text"], "heard": heard, "score": round(sc, 2), "tries": tries})
dump = lambda n, v: json.dump(v, open(os.path.join(out, n), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
dump("timings.json", tim); dump("check.json", rep)
dump("gaps.json", [round(float(min(0.35, max(0.1, gap.get(i, 0.3) - 0.1))), 3) for i in range(len(units) + 1)])
print("FLOW_DONE", flush=True)
