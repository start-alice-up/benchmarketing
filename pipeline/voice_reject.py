# 마음에 안 든 음성을 다시는 쓰지 않게 한다: python voice_reject.py <lines.json> <기본 참조.wav> [속도 1.0] [--keep <남길 문장 목록.json>]
# 문장(목소리+글)마다 learn/voice_rejects.json 의 횟수를 1 올리고 보관된 음성을 지운다.
# tts_chatterbox.py 는 이 횟수를 시드와 보관 키에 넣으므로, 같은 문장을 다시 만들면 전과 다른 음성이 나온다.
import hashlib, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, "..", "voice", "cache")
REJ_F = os.path.join(HERE, "..", "learn", "voice_rejects.json")
units = json.load(open(sys.argv[1], encoding="utf-8")); ref = os.path.abspath(sys.argv[2])
args = sys.argv[3:]
keep = set(json.load(open(args[args.index("--keep") + 1], encoding="utf-8"))) if "--keep" in args else set()
speed = float(args[0]) if args and not args[0].startswith("--") else 1.0
fp = lambda r: hashlib.sha1(open(r, "rb").read()).hexdigest()[:12]
vname = lambda r: os.path.basename(os.path.dirname(r))
rej = json.load(open(REJ_F, encoding="utf-8")) if os.path.exists(REJ_F) else {}
n = 0
for u in units:
    text = u if isinstance(u, str) else u["text"]
    r = (None if isinstance(u, str) else u.get("ref")) or ref
    if text in keep:
        continue
    rk = f"{vname(r)}|{text}"; old = rej.get(rk, 0)
    key = hashlib.sha1((f"cb3|{fp(r)}|{speed}|{text}" + (f"|r{old}" if old else "")).encode("utf-8")).hexdigest()[:20]
    for ext in (".mp3", ".json"):
        f = os.path.join(CACHE, key + ext)
        if os.path.exists(f):
            os.remove(f)
    rej[rk] = old + 1; n += 1
os.makedirs(os.path.dirname(REJ_F), exist_ok=True)
json.dump(rej, open(REJ_F, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("REJECTED", n)
