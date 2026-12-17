# Chatterbox 다국어 시험: 캐릭터별 참고 음성(한국어)으로 같은 대사를 읽힌다
import json, os, sys, time, numpy as np, soundfile as sf, torch
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "pipeline"))
from ko_text import speakable
from chatterbox.mtl_tts import ChatterboxMultilingualTTS
units = json.load(open(sys.argv[1], encoding="utf-8")); refdir = sys.argv[2]; out = sys.argv[3]; os.makedirs(out, exist_ok=True)
EX = {"angry": 0.85, "surprised": 0.75, "happy": 0.65, "worried": 0.45, "smug": 0.55, "neutral": 0.5}
t = time.time()
try: model = ChatterboxMultilingualTTS.from_pretrained(device=torch.device("cuda")); dev = "GPU"
except Exception as e:
    print("GPU 실패 → CPU:", str(e)[:200], flush=True); torch.cuda.empty_cache(); model = ChatterboxMultilingualTTS.from_pretrained(device=torch.device("cpu")); dev = "CPU"
print("모델 준비", dev, round(time.time() - t), "초", flush=True)
parts = []
for i, u in enumerate(units):
    t = time.time()
    w = model.generate(speakable(u["text"]), language_id="ko", audio_prompt_path=os.path.join(refdir, f"ref_{u['speaker']}.wav"), exaggeration=EX.get(u["expr"], 0.5), cfg_weight=0.4)
    w = w.squeeze().cpu().numpy().astype(np.float32); parts += [w, np.zeros(int(model.sr * 0.22), np.float32)]
    print(i, u["speaker"], round(len(w) / model.sr, 1), "초 /", round(time.time() - t), "초 걸림", flush=True)
sf.write(os.path.join(out, "dialog_chatterbox.wav"), np.concatenate(parts), model.sr); print("CB_DONE", flush=True)
