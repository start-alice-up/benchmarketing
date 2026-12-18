from pathlib import Path
import json
import argparse
import os

os.environ["USE_TF"] = "0"
import numpy as np
import soundfile as sf
import torch
from qwen_tts import Qwen3TTSModel

ROOT = Path(__file__).resolve().parent
MODEL = "Qwen/Qwen3-TTS-12Hz-0.6B-Base"

def read(name):
    return json.loads((ROOT / name).read_text(encoding="utf-8-sig"))

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--line",type=int)
    parser.add_argument("--text")
    args=parser.parse_args()
    torch.set_num_threads(6)
    model = Qwen3TTSModel.from_pretrained(MODEL, device_map="cpu",
                                         dtype=torch.float32, attn_implementation="sdpa")
    voices = read("voices.json")
    prompts = {
        key: model.create_voice_clone_prompt(
            ref_audio=str(ROOT / "ref" / voice["file"]), ref_text=voice["text"]
        )
        for key, voice in voices.items()
    }
    for i, turn in enumerate(read("script.json")):
        if args.line is not None and args.line!=i:
            continue
        destination = ROOT / "out" / (f"retake-{i}.wav" if args.text else f"line-{i}.wav")
        destination.parent.mkdir(exist_ok=True)
        if destination.exists():
            continue
        torch.manual_seed((43 if args.text else 27) + i)
        waveforms, rate = model.generate_voice_clone(
            text=args.text or turn.get("spoken", turn["text"]), language="Korean",
            voice_clone_prompt=prompts[turn["speaker"]],
            temperature=.70, max_new_tokens=104
        )
        signal = np.asarray(waveforms[0])
        sf.write(destination, signal, rate)
        print(f"{i}: {len(signal)/rate:.2f}s", flush=True)

if __name__ == "__main__":
    main()
