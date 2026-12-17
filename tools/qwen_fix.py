# 끝나지 않고 헛소리가 이어진 문장만 다시 만든다(길이 상한 + 재시도) 후 대화 파일을 다시 잇는다
import json, os, sys, numpy as np, soundfile as sf, torch
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "pipeline")); sys.path.insert(0, os.path.dirname(__file__))
from ko_text import speakable
from qwen_tts import Qwen3TTSModel
units = json.load(open(sys.argv[1], encoding="utf-8")); out = sys.argv[2]
WHO = {"a": "50대 한국인 남성. 굵고 낮은 목소리의 깐깐한 감독관. 자연스러운 서울 표준어 억양.", "b": "20대 후반 한국인 여성. 밝고 또렷한 목소리의 회사 홍보 담당자. 자연스러운 서울 표준어 억양.", "c": "30대 한국인 남성. 평범한 직장인 개인 투자자, 친근한 목소리. 자연스러운 서울 표준어 억양."}
MOOD = {"worried": "곤란해서 조심스럽게, 말끝을 흐리며 말한다.", "neutral": "차분하게 설명하듯, 책 읽는 느낌 없이 대화하듯 말한다."}
limit = lambda t: 1.2 + len(t) * 0.24        # 이 글자 수면 이보다 길 수 없다(초)
bad = [i for i, u in enumerate(units) if sf.info(os.path.join(out, f"q_{i:02d}.wav")).duration > limit(speakable(u["text"]))]
print("다시 만들 문장", bad, flush=True)
if bad:
    model = Qwen3TTSModel.from_pretrained("Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign", device_map="cuda:0", dtype=torch.bfloat16)
    for i in bad:
        u = units[i]; text = speakable(u["text"])
        for k in range(4):
            wavs, sr = model.generate_voice_design(text=text, language="Korean", instruct=WHO[u["speaker"]] + " " + MOOD.get(u["expr"], MOOD["neutral"]), max_new_tokens=int(limit(text) * 12.5))
            w = np.asarray(wavs[0], np.float32).reshape(-1); d = len(w) / sr
            print(i, "시도", k + 1, round(d, 1), "초 / 상한", round(limit(text), 1), flush=True)
            if d < limit(text) - 0.3: break
        sf.write(os.path.join(out, f"q_{i:02d}.wav"), w, sr)
    del model; torch.cuda.empty_cache()
parts = []
for i in range(len(units)):
    w, sr = sf.read(os.path.join(out, f"q_{i:02d}.wav"), dtype="float32"); parts += [w, np.zeros(int(sr * 0.22), np.float32)]
sf.write(os.path.join(out, "dialog_qwen.wav"), np.concatenate(parts), sr); print("QWEN_DONE", flush=True)
