from difflib import SequenceMatcher
from pathlib import Path
import json
import os
import shutil
import subprocess

from faster_whisper import WhisperModel
import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "out"
RATE = 24000
LOCAL = Path(os.environ.get("LOCALAPPDATA", ""))
FFMPEG = os.getenv("FFMPEG") or shutil.which("ffmpeg") or str(
    Path(os.environ.get("LOCALAPPDATA", ""))/"Microsoft/WinGet/Links/ffmpeg.exe"
)
RHUBARB = os.getenv("RHUBARB") or next(iter(
    (LOCAL / "YesnetTools/OrcaReels").glob("Rhubarb*/rhubarb.exe")
), "rhubarb")

def trim(path):
    signal, rate = sf.read(path)
    assert rate == RATE
    frames = signal[:len(signal)//240*240].reshape(-1, 240)
    active = np.flatnonzero(np.max(abs(frames), axis=1)>0.012)
    signal = signal[max(0, active[0]*240-840):min(len(signal), active[-1]*240+1440)].copy()
    signal[:96] *= np.linspace(0, 1, 96)
    signal[-168:] *= np.linspace(1, 0, 168)
    return tighten_pauses(signal)

def tighten_pauses(signal):
    frame = 240
    blocks = signal[:len(signal)//frame*frame].reshape(-1,frame)
    silent = np.max(abs(blocks),axis=1)<.013
    edge = np.diff(np.r_[0,silent.astype(int),0])
    ranges = zip(np.where(edge==1)[0],np.where(edge==-1)[0])
    for start,end in reversed(list(ranges)):
        if end-start < 32:
            continue
        left=(start+9)*frame
        right=(end-9)*frame
        signal[left-96:left] *= np.linspace(1,0,96)
        signal[right:right+96] *= np.linspace(0,1,96)
        signal=np.r_[signal[:left],signal[right:]]
    return signal

def change_speed(signal, speed):
    if speed == 1:
        return signal
    data = subprocess.check_output(
        [FFMPEG,"-v","error","-f","f32le","-ac","1","-ar",str(RATE),"-i","-",
         "-af",f"atempo={speed}","-f","f32le","-"],
        input=signal.astype("<f4").tobytes()
    )
    return np.frombuffer(data, dtype="<f4").copy()

def time_words(model, signal, script):
    resampled = np.interp(np.arange(0, len(signal)-1, 1.5), np.arange(len(signal)), signal)
    segments, _ = model.transcribe(resampled.astype("float32"), language="ko",
                                    word_timestamps=True, beam_size=4)
    heard = [word for segment in segments for word in segment.words]
    # Match spoken syllables, then select the screen spelling and line breaks from the script.
    def letters(word):
        return "".join(ch.lower() for ch in word if ch.isalnum())
    actual, times = [], []
    for word in heard:
        for j, ch in enumerate(letters(word.word)):
            actual.append(ch)
            times.append(word.start+(word.end-word.start)*j/len(letters(word.word)))
    spoken = (script.get("spoken", script["text"])).split()
    display = script["text"].split()
    duration = len(signal)/RATE
    ideal = letters("".join(spoken))
    if len(spoken) != len(display):
        raise ValueError("Use the same word boundaries for the spoken and display text")
    links = {i+j: times[k+j] for i,k,n in SequenceMatcher(None,ideal,"".join(actual),
                      autojunk=False).get_matching_blocks() for j in range(n)}
    anchor_x = [-1,*sorted(links),len(ideal)]
    anchor_t = [0,*[links[k] for k in sorted(links)],duration]
    cursor, result = 0, []
    for index,(word, shown) in enumerate(zip(spoken, display)):
        start = 0 if index == 0 else np.interp(cursor,anchor_x,anchor_t)
        result.append({"word":shown,"start":round(float(start),3)})
        cursor += len(letters(word))
    print("ASR:", " ".join(word.word.strip() for word in heard),
          f"({len(links)}/{len(ideal)} aligned)",flush=True)
    return result

def main():
    lines = json.loads((ROOT/"script.json").read_text(encoding="utf-8-sig"))
    parts = [trim(OUT/f"line-{i}.wav") for i in range(len(lines))]
    gaps = [.12,.125,.145,.135]
    speed = max(1,(sum(len(p)/RATE for p in parts))/(9.67-sum(gaps)))
    if speed > 1.22:
        raise ValueError("Shorten the script to keep the voices natural at ten seconds.")
    model = WhisperModel("small",device="cpu",compute_type="int8",cpu_threads=4,local_files_only=True)
    timeline, all_audio, stems, offset = [], [], {"host":[],"analyst":[]}, 0
    for i, (part,line,gap) in enumerate(zip(parts,lines,gaps)):
        part = change_speed(part,speed)
        active = part[abs(part)>.018]
        part *= min(.84/max(abs(part)), .137/(np.mean(active**2)**.5))
        path = OUT/f"edited-{i}.wav"
        sf.write(path,part,RATE)
        mouth_path = path.with_suffix(".json")
        subprocess.run([str(RHUBARB),"-q","-r","phonetic","-f","json","-o",
                        str(mouth_path),str(path)],check=True)
        mouth = json.loads(mouth_path.read_text())["mouthCues"]
        pause = np.zeros(round(gap*RATE))
        offset += len(pause)
        words = time_words(model,part,line)
        timeline.append(dict(line, start=offset/RATE, end=(offset+len(part))/RATE,
                             words=words,mouth=mouth))
        all_audio.extend([pause,part])
        stems[line["speaker"]].extend([np.zeros(int(.24*RATE)),part])
        offset += len(part)
    mono = np.concatenate(all_audio)
    if len(mono) > 10*RATE:
        raise ValueError("The dialogue exceeds ten seconds.")
    sf.write(OUT/"dialogue.wav",np.pad(mono,(0,10*RATE-len(mono))),RATE)
    for speaker, parts in stems.items():
        sf.write(OUT/f"{speaker}.wav",np.concatenate(parts),RATE)
    (OUT/"timeline.json").write_text(json.dumps(timeline,ensure_ascii=False,indent=2),encoding="utf8")
    print(f"Dialogue ends at {offset/RATE:.2f}s. Speed {speed:.2f}x")

if __name__ == "__main__":
    main()
