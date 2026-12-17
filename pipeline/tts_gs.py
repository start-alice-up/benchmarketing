# GPT-SoVITS 음성: tools/gsv/Scripts/python tts_gs.py <lines.json> <출력 폴더> <참조.wav> <참조 대본.txt> [속도 1.0] [v5turbo|v2ProPlus]
# tts.py 와 같은 결과를 낸다: 문장마다 line_00.mp3 …, 단어 시각은 timings.json.
# 참조 음성의 목소리·억양을 따라 읽는다. voice/gpt.ckpt · voice/sovits.pth 가 있으면(학습한 모델) 그것을 쓴다.
import json, os, re, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
GS = os.path.join(ROOT, "tools", "gs")
lines_f, out, ref = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2]), os.path.abspath(sys.argv[3])
ref_text = open(sys.argv[4], encoding="utf-8").read().strip()
speed = float(sys.argv[5]) if len(sys.argv) > 5 else 1.0
ver = sys.argv[6] if len(sys.argv) > 6 else "v5turbo"
os.makedirs(out, exist_ok=True)
os.chdir(GS)
sys.path[:0] = [GS, os.path.join(GS, "GPT_SoVITS"), HERE]

import numpy as np, soundfile as sf, yaml, librosa
# 중국어용 jieba_fast, 윈도우용 eunjeon 은 컴파일러가 필요해 설치하지 않았다. 같은 일을 하는 jieba, python-mecab-ko 로 대신한다.
import jieba, jieba.posseg
sys.modules.setdefault("jieba_fast", jieba); sys.modules.setdefault("jieba_fast.posseg", jieba.posseg)
import g2pk2
from mecab import MeCab
g2pk2.G2p.check_mecab = lambda self: None
g2pk2.G2p.get_mecab = lambda self: MeCab()
from ko_text import speakable
from GPT_SoVITS.TTS_infer_pack.TTS import TTS, TTS_Config

PM = "GPT_SoVITS/pretrained_models"
VITS = {"v2ProPlus": f"{PM}/v2Pro/s2Gv2ProPlus.pth", "v5turbo": f"{PM}/gsv-v5-pretrained/s2Gv5turbo.pth"}
mine = lambda n: os.path.join(ROOT, "voice", n) if os.path.exists(os.path.join(ROOT, "voice", n)) else None
cfg = {"custom": {"bert_base_path": f"{PM}/chinese-roberta-wwm-ext-large", "cnhuhbert_base_path": f"{PM}/chinese-hubert-base",
                  "device": "cuda", "is_half": True, "version": ver,
                  "t2s_weights_path": mine("gpt.ckpt") or f"{PM}/s1v3.ckpt", "vits_weights_path": mine("sovits.pth") or VITS[ver]}}
cp = os.path.join(out, "_infer.yaml")
yaml.safe_dump(cfg, open(cp, "w", encoding="utf-8"))
t = time.time()
tts = TTS(TTS_Config(cp))
print("음성 모델 준비", round(time.time() - t), "초", flush=True)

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
        return []
    pts = [(0.0, 0.0)]
    try:
        segs, _ = asr.transcribe(librosa.resample(wav, orig_sr=sr, target_sr=16000), language="ko", word_timestamps=True)
        n = 0
        for s in segs:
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
    return res


units = json.load(open(lines_f, encoding="utf-8"))
tim = []
for i, u in enumerate(units):
    text = u if isinstance(u, str) else u["text"]
    t = time.time()
    gen = tts.run({"text": speakable(text), "text_lang": "ko", "ref_audio_path": ref, "prompt_text": ref_text, "prompt_lang": "ko",
                   "top_k": 15, "top_p": 1, "temperature": 1, "text_split_method": "cut0", "batch_size": 1, "speed_factor": speed,
                   "fragment_interval": 0.2, "seed": 7 + i, "parallel_infer": True, "repetition_penalty": 1.35,
                   "sample_steps": 4 if ver == "v5turbo" else 32})
    sr, wav = next(gen)
    wav = wav.astype(np.float32) / 32768 if wav.dtype == np.int16 else wav.astype(np.float32)
    wav = trim(wav, sr)
    sf.write(os.path.join(out, f"line_{i:02d}.mp3"), wav, sr, format="MP3")
    tim.append(timings(wav, sr, text))
    print(i + 1, "/", len(units), round(len(wav) / sr, 1), "초 ·", round(time.time() - t, 1), "초 걸림", flush=True)
json.dump(tim, open(os.path.join(out, "timings.json"), "w", encoding="utf-8"), ensure_ascii=False)
print("GS_DONE", flush=True)
