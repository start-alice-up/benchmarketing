# GPT-SoVITS 시험: 참조 음성(3~10초)과 그 대본을 주면 같은 목소리·억양으로 문장을 읽는다.
#   tools/gsv/Scripts/python tools/gs_sample.py <참조.wav> "<참조 대본>" <lines.json> <출력 폴더> [v2ProPlus|v5turbo] [GPT가중치] [SoVITS가중치]
import json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
GS = os.path.join(HERE, "gs")
ref, ref_text, lines_f, out = os.path.abspath(sys.argv[1]), sys.argv[2], os.path.abspath(sys.argv[3]), os.path.abspath(sys.argv[4])
ver = sys.argv[5] if len(sys.argv) > 5 else "v2ProPlus"
gpt_w = os.path.abspath(sys.argv[6]) if len(sys.argv) > 6 else None
vits_w = os.path.abspath(sys.argv[7]) if len(sys.argv) > 7 else None
os.makedirs(out, exist_ok=True)
os.chdir(GS)
sys.path[:0] = [GS, os.path.join(GS, "GPT_SoVITS"), os.path.join(HERE, "..", "pipeline")]

import numpy as np, soundfile as sf, yaml
# 중국어용 jieba_fast는 컴파일러가 필요해 설치하지 않았다. 같은 기능의 jieba로 대신한다(한국어 합성에는 쓰이지 않음).
import jieba, jieba.posseg
sys.modules.setdefault("jieba_fast", jieba); sys.modules.setdefault("jieba_fast.posseg", jieba.posseg)
# 윈도우에서 g2pk2가 찾는 eunjeon은 컴파일러가 필요하다. 바이너리가 있는 python-mecab-ko로 대신한다.
import g2pk2
from mecab import MeCab
g2pk2.G2p.check_mecab = lambda self: None
g2pk2.G2p.get_mecab = lambda self: MeCab()
from ko_text import speakable
from GPT_SoVITS.TTS_infer_pack.TTS import TTS, TTS_Config

PM = "GPT_SoVITS/pretrained_models"
VITS = {"v2ProPlus": f"{PM}/v2Pro/s2Gv2ProPlus.pth", "v5turbo": f"{PM}/gsv-v5-pretrained/s2Gv5turbo.pth"}
cfg = {"custom": {"bert_base_path": f"{PM}/chinese-roberta-wwm-ext-large", "cnhuhbert_base_path": f"{PM}/chinese-hubert-base",
                  "device": "cuda", "is_half": True, "version": ver,
                  "t2s_weights_path": gpt_w or f"{PM}/s1v3.ckpt", "vits_weights_path": vits_w or VITS[ver]}}
cp = os.path.join(out, "_infer.yaml")
yaml.safe_dump(cfg, open(cp, "w", encoding="utf-8"))

t = time.time()
tts = TTS(TTS_Config(cp))
print("모델 준비", round(time.time() - t), "초", flush=True)

lines = json.load(open(lines_f, encoding="utf-8"))
parts, sr = [], 32000
for i, item in enumerate(lines):
    text = item if isinstance(item, str) else item["text"]
    t = time.time()
    gen = tts.run({"text": speakable(text), "text_lang": "ko", "ref_audio_path": ref, "prompt_text": ref_text, "prompt_lang": "ko",
                   "top_k": 15, "top_p": 1, "temperature": 1, "text_split_method": "cut5", "batch_size": 1, "speed_factor": 1.0,
                   "fragment_interval": 0.25, "seed": 7, "parallel_infer": True, "repetition_penalty": 1.35,
                   "sample_steps": 4 if ver == "v5turbo" else 32})
    sr, wav = next(gen)
    wav = wav.astype(np.float32) / 32768 if wav.dtype == np.int16 else wav
    sf.write(os.path.join(out, f"{i + 1:02d}.wav"), wav, sr)
    parts += [wav, np.zeros(int(sr * 0.25), dtype=np.float32)]
    print(i + 1, round(len(wav) / sr, 1), "초 /", round(time.time() - t, 1), "초 걸림", flush=True)
sf.write(os.path.join(out, f"all_{ver}.wav"), np.concatenate(parts), sr)
print("GS_DONE", flush=True)
