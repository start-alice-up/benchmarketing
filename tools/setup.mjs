// 새로 받은 PC 준비: node tools/setup.mjs           빠진 것을 확인하고 설치한다(몇 번을 돌려도 된다)
//                    node tools/setup.mjs --check   확인만 한다
// 하는 일: 프로그램 확인 → 파이썬 묶음 설치 → 음성 엔진(tools/qw) 설치 → 보관함의 음악·효과음·영상 다시 받기 → 목소리 확인
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ENV } from "../pipeline/util.mjs";
import { list, ASSETS } from "../pipeline/assets.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), only = process.argv.includes("--check");
const quiet = (c, a) => { const r = spawnSync(c, a, { env: ENV, encoding: "utf8", shell: c == "claude" }); return r.status === 0 ? (r.stdout || r.stderr || "").trim() : null; };
const loud = (c, a) => spawnSync(c, a, { env: ENV, stdio: "inherit" }).status === 0;
const bad = [], say = (ok, name, how = "", opt = false) => { console.log(`${ok ? "✓" : opt ? "·" : "✗"} ${name}${ok ? "" : how ? " — " + how : ""}`); if (!ok && !opt) bad.push(name); return ok; };

// 1. 프로그램
say(+process.versions.node.split(".")[0] >= 20, "Node 20 이상", "winget install OpenJS.NodeJS.LTS");
const pv = quiet("python", ["-c", "import sys;print(sys.version_info[1])"]);
const py = say(pv && +pv >= 11 && +pv <= 12, "Python 3.11 또는 3.12", "winget install Python.Python.3.12");
for (const [c, a, w] of [["ffmpeg", "-version", "Gyan.FFmpeg"], ["ffprobe", "-version", "Gyan.FFmpeg"], ["yt-dlp", "--version", "yt-dlp.yt-dlp"]]) say(quiet(c, [a]) !== null, c, "winget install " + w);
say(["ProgramFiles(x86)", "ProgramFiles"].some(k => process.env[k] && existsSync(path.join(process.env[k], "Microsoft", "Edge", "Application", "msedge.exe"))), "Microsoft Edge", "winget install Microsoft.Edge");
if (quiet("claude", ["--version"]) === null) console.log("· claude 명령 없음 — 분석·기획 요청이 work/<id>/ai_request_*.md 로 나온다. 에이전트가 읽고 답을 쓰면 된다");
const gpu = quiet("nvidia-smi", ["-L"]); console.log(gpu ? "· 그래픽카드: " + gpu.split("\n")[0].split("(")[0] : "· 엔비디아 그래픽카드 없음 — 음성은 CPU로 만든다(느리다)");

// 2. 받아쓰기 등에 쓰는 파이썬 묶음
const hasPy = () => quiet("python", ["-c", "import faster_whisper, edge_tts, numpy"]) !== null;
if (py && !hasPy() && !only) loud("python", ["-m", "pip", "install", "-r", path.join(root, "requirements.txt")]);
say(hasPy(), "받아쓰기(파이썬 묶음)", "python -m pip install -r requirements.txt");

// 3. 음성 엔진. 버전은 사용자가 고른 음성을 만든 환경 그대로(AGENTS.md "음성")
const qw = path.join(root, "tools", "qw", "Scripts", "python.exe"), hasQw = () => existsSync(qw) && quiet(qw, ["-c", "import torch, qwen_tts, faster_whisper, librosa"]) !== null;
if (py && !hasQw() && !only) { console.log("음성 엔진 설치 중(수 GB, 처음 한 번)…");
  if (!existsSync(qw)) loud("python", ["-m", "venv", path.join(root, "tools", "qw")]);
  loud(qw, ["-m", "pip", "install", "torch==2.6.0", "torchaudio==2.6.0", "--index-url", "https://download.pytorch.org/whl/" + (gpu ? "cu124" : "cpu")])
    && loud(qw, ["-m", "pip", "install", "qwen-tts==0.1.1", "transformers==4.57.3", "faster-whisper==1.2.1", "soundfile", "librosa"]); }
say(hasQw(), "음성 엔진(tools/qw)", "node tools/setup.mjs");

// 4. 저장소에 안 올린 보관함 파일(mp3·mp4). index.json 의 url 에서 받고, 내용이 같은지 확인한다
for (const a of list()) { const f = path.join(ASSETS, a.file); if (existsSync(f)) continue;
  if (a.url && !only) try { const r = await fetch(a.url, { headers: { "user-agent": "Mozilla/5.0" } }), b = Buffer.from(await r.arrayBuffer());
    if (r.ok && createHash("sha1").update(b).digest("hex").startsWith(a.id)) { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, b); } } catch {}
  say(existsSync(f), "보관함 " + a.file, a.url ? "node tools/setup.mjs" : "받은 곳: " + a.source); }

// 5. 목소리
const V = JSON.parse(readFileSync(path.join(root, "voices.json"), "utf8")), d = (V.list.find(v => v.id == V.default) || {}), vd = path.join(root, "voice", "voices", d.ref || d.id || "");
say(existsSync(path.join(vd, "ref.wav")) && existsSync(path.join(vd, "ref.txt")), "내 목소리(선택, 없으면 기본 음성)", "node tools/voice.mjs add <녹음 파일> <이름>", true);

console.log(bad.length ? `\n남은 것 ${bad.length}개` : "\n준비 끝. node server.mjs"); process.exit(bad.length ? 1 : 0);
