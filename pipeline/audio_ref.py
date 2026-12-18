# 레퍼런스의 배경음·효과음 분석: tools/qw/Scripts/python audio_ref.py <reference.mp4> <transcript.json> <cuts.json|-> <out audio.json>
# 말 사이(말이 없는 구간)의 소리 크기로 배경음이 깔려 있는지, 말보다 얼마나 작은지 재고,
# 박자(BPM)·밝기와, 컷이 바뀌는 순간에 효과음(순간적으로 튀는 소리)이 있는지 본다.
import json, subprocess, sys
import numpy as np, librosa

src, tr_f, cuts_f, out_f = sys.argv[1:5]
SR = 22050
raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", src, "-map", "0:a:0", "-t", "75", "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"])
y = np.frombuffer(raw, dtype="<f4").copy()
dur = len(y) / SR
db = lambda x: float(20 * np.log10(max(float(np.sqrt(np.mean(x ** 2))) if len(x) else 0, 1e-6)))

# 말하는 구간(받아쓰기 단어 시각)
words = []
try:
    t = json.load(open(tr_f, encoding="utf-8"))
    segs = (t.get("words") or t.get("segments") or []) if isinstance(t, dict) else t
    for s in segs:
        ws = s.get("words") or [s]
        for w in ws:
            a, b = w.get("start", w.get("s")), w.get("end", w.get("e"))
            if a is not None and b is not None:
                words.append((float(a), float(b)))
except Exception:
    pass
mask = np.zeros(len(y), bool)
for a, b in words:
    mask[max(0, int((a - 0.08) * SR)):int((b + 0.12) * SR)] = True
speech, gaps = y[mask], y[~mask]
voice_db, gap_db = db(speech), db(gaps)
has_voice = len(speech) > SR * 1.5
# 말이 없는 구간이 전체 무음보다 뚜렷이 크면 배경음이 있다고 본다
music = bool((not has_voice and db(y) > -45) or (len(gaps) > SR * 0.8 and gap_db > -42))
under = round(voice_db - gap_db, 1) if has_voice and music else None

tempo, beats = librosa.beat.beat_track(y=y, sr=SR)
bpm = float(np.atleast_1d(tempo)[0])
cent = float(np.mean(librosa.feature.spectral_centroid(y=y, sr=SR)))
env = librosa.onset.onset_strength(y=y, sr=SR, hop_length=256)
times = librosa.frames_to_time(np.arange(len(env)), sr=SR, hop_length=256)
thr = float(np.mean(env) + 2.2 * np.std(env))
peaks = [float(times[i]) for i in librosa.util.peak_pick(env, pre_max=6, post_max=6, pre_avg=20, post_avg=20, delta=thr * 0.25, wait=12) if env[i] > thr]

cuts = []
try:
    if cuts_f != "-":
        c = json.load(open(cuts_f, encoding="utf-8"))
        cuts = [float(x[0] if isinstance(x, (list, tuple)) else x.get("s", x.get("start", 0)) if isinstance(x, dict) else x) for x in c]
        cuts = [x for x in cuts if x > 0.2]
except Exception:
    pass
hit = [c for c in cuts if any(abs(p - c) <= 0.18 for p in peaks)]
# 말 구간 밖에서 튀는 소리 = 효과음 후보
in_speech = lambda t: any(a - 0.05 <= t <= b + 0.05 for a, b in words)
sfx = [round(p, 2) for p in peaks if not in_speech(p)]
json.dump({"dur": round(dur, 1), "voice": has_voice, "music": music, "music_under_voice_db": under, "bpm": round(bpm), "bright_hz": round(cent),
           "energy": "빠름" if bpm >= 118 else "보통" if bpm >= 92 else "느림",
           "cuts": len(cuts), "sfx_at_cuts": round(len(hit) / len(cuts), 2) if cuts else None, "sfx_times": sfx[:40], "sfx_per_10s": round(len(sfx) / max(dur, 1) * 10, 1)},
          open(out_f, "w", encoding="utf-8"), ensure_ascii=False)
print("AUDIO_DONE")
