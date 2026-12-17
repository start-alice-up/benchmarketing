# Qwen3-TTS 시험: 캐릭터 설명(글)으로 목소리를 만들어 시험 대사를 읽힌다.
#   tools/qw/Scripts/python tools/qwen_sample.py <lines.json> <출력 폴더>
import json, os, sys, time
import numpy as np, soundfile as sf, torch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "pipeline"))
from ko_text import speakable
from qwen_tts import Qwen3TTSModel

units = json.load(open(sys.argv[1], encoding="utf-8"))
out = sys.argv[2]
os.makedirs(out, exist_ok=True)

WHO = {"a": "50대 한국인 남성. 굵고 낮은 목소리의 깐깐한 감독관. 자연스러운 서울 표준어 억양.",
       "b": "20대 후반 한국인 여성. 밝고 또렷한 목소리의 회사 홍보 담당자. 자연스러운 서울 표준어 억양.",
       "c": "30대 한국인 남성. 평범한 직장인 개인 투자자, 친근한 목소리. 자연스러운 서울 표준어 억양."}
MOOD = {"angry": "화가 나서 호통치듯 세고 빠르게 말한다.", "smug": "비꼬듯 여유 있게 말한다.", "worried": "곤란해서 조심스럽게, 말끝을 흐리며 말한다.",
        "surprised": "깜짝 놀라 다급하게 되묻는다.", "happy": "밝고 다정하게 말한다.", "neutral": "차분하게 설명하듯, 책 읽는 느낌 없이 대화하듯 말한다."}

t = time.time()
try:
    model = Qwen3TTSModel.from_pretrained("Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign", device_map="cuda:0", dtype=torch.bfloat16)
    dev = "GPU"
except Exception as e:
    print("GPU 실패 → CPU:", str(e)[:200], flush=True)
    torch.cuda.empty_cache()
    model = Qwen3TTSModel.from_pretrained("Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign", device_map="cpu", dtype=torch.float32)
    dev = "CPU"
print("모델 준비", dev, round(time.time() - t), "초", flush=True)

parts, sr = [], 24000
for i, u in enumerate(units):
    t = time.time()
    text = speakable(u["text"])
    wavs, sr = model.generate_voice_design(text=text, language="Korean", instruct=WHO[u["speaker"]] + " " + MOOD.get(u["expr"], MOOD["neutral"]))
    w = np.asarray(wavs[0], np.float32).reshape(-1)
    sf.write(os.path.join(out, f"q_{i:02d}.wav"), w, sr)
    parts += [w, np.zeros(int(sr * 0.22), np.float32)]
    print(i, u["speaker"], u["expr"], round(len(w) / sr, 1), "초 /", round(time.time() - t), "초 걸림 |", text, flush=True)
sf.write(os.path.join(out, "dialog_qwen.wav"), np.concatenate(parts), sr)
print("DONE", flush=True)
