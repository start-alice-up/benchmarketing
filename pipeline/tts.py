# AI 음성: python tts.py <lines.json> <출력 폴더> [기본 목소리] [속도]
# lines.json 은 ["문장", …] 또는 [{"text":…, "voice":…}, …] — 화자마다 목소리를 다르게 줄 수 있다.
# 항목에 rate("+12%")·pitch("+20Hz")·volume("+10%")을 주면 그 말투로 읽는다.
# 문장마다 line_00.mp3 … 를 만들고, 단어 시각을 timings.json 에 적는다.
import asyncio, json, os, sys

import edge_tts

lines = json.load(open(sys.argv[1], encoding="utf-8"))
out = sys.argv[2]
voice = sys.argv[3] if len(sys.argv) > 3 else "ko-KR-SunHiNeural"
rate = sys.argv[4] if len(sys.argv) > 4 else "+12%"
os.makedirs(out, exist_ok=True)


async def one(i, item):
    text, v = (item, voice) if isinstance(item, str) else (item["text"], item.get("voice") or voice)
    kw = {"rate": rate}
    if not isinstance(item, str):  # 화자·표정에 따른 말투(속도·높낮이·세기)
        kw = {"rate": item.get("rate") or rate, "pitch": item.get("pitch") or "+0Hz", "volume": item.get("volume") or "+0%"}
    try:
        com = edge_tts.Communicate(text, v, boundary="WordBoundary", **kw)
    except TypeError:  # 예전 버전은 boundary 인자가 없다
        com = edge_tts.Communicate(text, v, **kw)
    words = []
    with open(os.path.join(out, f"line_{i:02d}.mp3"), "wb") as f:
        async for ch in com.stream():
            if ch["type"] == "audio":
                f.write(ch["data"])
            elif ch["type"] == "WordBoundary":
                words.append({"w": ch["text"], "s": round(ch["offset"] / 1e7, 3), "e": round((ch["offset"] + ch["duration"]) / 1e7, 3)})
    return words


async def main():
    res = []
    for i, t in enumerate(lines):
        res.append(await one(i, t))
    json.dump(res, open(os.path.join(out, "timings.json"), "w", encoding="utf-8"), ensure_ascii=False)


asyncio.run(main())
