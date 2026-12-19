// 내 목소리 등록: node tools/voice.mjs add <녹음 파일(wav·mp3·m4a)> <이름> ["녹음에서 읽은 글"]
// 조용한 곳에서 한 사람이 5~12초 또렷하게 말한 녹음. 본인 목소리이거나 쓰기로 허락받은 목소리만 쓴다.
// 글을 안 적으면 받아쓴다. 받아쓴 글이 실제 말과 다르면 voice/voices/<이름>/ref.txt 를 고친다(틀리면 발음이 뭉개진다).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { must } from "../pipeline/util.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), REG = path.join(root, "voices.json");
const [cmd, src, name, text] = process.argv.slice(2), id = String(name || "").replace(/[^\w가-힣-]/g, "");
if (cmd != "add" || !src || !existsSync(src) || !id) { console.log('node tools/voice.mjs add <녹음 파일> <이름> ["읽은 글"]'); process.exit(1); }
const d = path.join(root, "voice", "voices", id), wav = path.join(d, "ref.wav"); mkdirSync(d, { recursive: true });
await must("ffmpeg", ["-y", "-loglevel", "error", "-i", src, "-ar", "24000", "-ac", "1", wav]);
const sec = +(await must("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav])).out; if (sec < 4 || sec > 15) console.log(`길이 ${sec.toFixed(1)}초 — 5~12초가 좋다`);
let say = text; if (!say) { const j = path.join(d, "heard.json"); await must("python", [path.join(root, "pipeline", "transcribe.py"), wav, j]); say = JSON.parse(readFileSync(j, "utf8")).text; }
writeFileSync(path.join(d, "ref.txt"), say.trim());
const V = JSON.parse(readFileSync(REG, "utf8")); V.list = [{ id, name: id, engine: "qwen1", speed: 1 }, ...V.list.filter(v => v.id != id)]; V.default = id; writeFileSync(REG, JSON.stringify(V, null, 1));
console.log(`목소리 ${id} 등록(기본 목소리) · ${sec.toFixed(1)}초\n읽은 글: ${say.trim()}`);
