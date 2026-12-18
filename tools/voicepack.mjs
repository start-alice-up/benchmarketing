// ChatGPT 등에서 받아 온 음성 묶음(zip 또는 폴더)을 저장소에 넣고 목소리로 등록한다.
//   node tools/voicepack.mjs add <zip 또는 폴더> [이름]   묶음을 voicepacks/<이름>/ 에 넣고 목소리 등록
//   node tools/voicepack.mjs sync                        voicepacks/ 의 목소리를 voice/voices/ 로 다시 풀기(새로 받은 PC에서)
//   node tools/voicepack.mjs list
// 묶음 형식: voices.json({역할:{file,text,label}}) + ref/<file>.wav. script.json·CLAUDE.md·synth.py·edit.py 가 있으면 참고용으로 같이 보관한다.
// 가져온 파일은 실행하지 않는다(읽어서 복사만).
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PACKS = path.join(root, "voicepacks"), VOICES = path.join(root, "voice", "voices"), REG = path.join(root, "voices.json");
const readJ = f => JSON.parse(readFileSync(f, "utf8").replace(/^\uFEFF/, ""));
const slug = s => s.toLowerCase().replace(/\.zip$/, "").replace(/[^a-z0-9가-힣]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "pack";
const KEEP = ["voices.json", "script.json", "CLAUDE.md", "README.md", "synth.py", "edit.py", "requirements.txt"];
const ROLE = { host: "host", analyst: "analyst" };

function register(pack) {
  const dir = path.join(PACKS, pack), V = readJ(path.join(dir, "voices.json")), reg = readJ(REG), made = [];
  for (const [role, v] of Object.entries(V)) {
    const wav = path.join(dir, "ref", path.basename(v.file)); if (!existsSync(wav)) { console.log("참조 음성 없음:", v.file); continue; }
    const id = `${pack}-${role}`.replace(/[^a-z0-9가-힣-]/gi, ""), d = path.join(VOICES, id);
    mkdirSync(d, { recursive: true }); copyFileSync(wav, path.join(d, "ref.wav")); writeFileSync(path.join(d, "ref.txt"), String(v.text || "").trim());
    const row = { id, name: `${v.label || role} · ${pack}`, engine: "chatterbox", speed: 1, pack, role };
    reg.list = [row, ...reg.list.filter(x => x.id != id)]; made.push(row);
  }
  // 묶음에 진행자·해설자가 있으면 2인 대화의 기본 목소리로 쓴다
  reg.roles = reg.roles || {};
  for (const r of made) if (ROLE[r.role]) reg.roles[ROLE[r.role]] = r.id;
  const main = made.find(r => r.role == "analyst") || made[0]; if (main) reg.default = main.id;
  writeFileSync(REG, JSON.stringify(reg, null, 1));
  return made;
}

const [cmd, src, name] = process.argv.slice(2);
if (cmd == "add") {
  if (!src || !existsSync(src)) { console.error("zip 또는 폴더 경로를 적어 주세요"); process.exit(1); }
  let from = src, tmp = null;
  if (statSync(src).isFile()) { tmp = mkdtempSync(path.join(os.tmpdir(), "vpack-")); const win = process.platform == "win32"; execFileSync(win ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "unzip", win ? ["-xf", path.resolve(src), "-C", tmp] : ["-q", src, "-d", tmp]); from = tmp; }
  if (!existsSync(path.join(from, "voices.json"))) { const sub = readdirSync(from).map(d => path.join(from, d)).find(d => existsSync(path.join(d, "voices.json"))); if (sub) from = sub; }
  if (!existsSync(path.join(from, "voices.json")) || !existsSync(path.join(from, "ref"))) { console.error("voices.json 과 ref/ 폴더가 있는 묶음이 아닙니다"); process.exit(1); }
  const pack = slug(name || path.basename(src)), dst = path.join(PACKS, pack);
  rmSync(dst, { recursive: true, force: true }); mkdirSync(path.join(dst, "ref"), { recursive: true });
  for (const f of KEEP) if (existsSync(path.join(from, f))) copyFileSync(path.join(from, f), path.join(dst, f));
  for (const f of readdirSync(path.join(from, "ref"))) if (/\.wav$/i.test(f)) copyFileSync(path.join(from, "ref", f), path.join(dst, "ref", f));
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  const made = register(pack);
  console.log(`묶음 ${pack} → 목소리 ${made.map(r => r.id).join(", ")} (기본 목소리 · 2인 대화 역할로 지정)`);
  console.log(`커밋: git add voicepacks/${pack} voices.json`);
} else if (cmd == "sync") {
  for (const p of existsSync(PACKS) ? readdirSync(PACKS) : []) if (existsSync(path.join(PACKS, p, "voices.json"))) console.log(p, "→", register(p).map(r => r.id).join(", "));
} else if (cmd == "list") {
  for (const p of existsSync(PACKS) ? readdirSync(PACKS) : []) console.log(p, Object.keys(readJ(path.join(PACKS, p, "voices.json"))).join(", "));
} else console.log("node tools/voicepack.mjs add <zip|폴더> [이름] | sync | list");
