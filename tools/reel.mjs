#!/usr/bin/env node
// Reel Studio 도구. 같은 명령을 두 가지로 쓴다.
//  · 클로드: .mcp.json 이 이 파일을 MCP 서버로 띄운다(인자 없이 실행)
//  · 다른 에이전트·터미널: node tools/reel.mjs <명령> '<JSON>'   예) node tools/reel.mjs next '{"id":"p…"}'
// 서버(server.mjs)가 꺼져 있으면 알아서 켠다.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ENV } from "../pipeline/util.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let BASE = `http://localhost:${process.env.PORT || 4710}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// 서버는 폴더마다 하나. 4710부터 보면서 이 폴더의 서버를 찾고, 없으면 빈 포트에 켠다(다른 폴더의 서버에 붙지 않게)
const same = r => !!r && path.resolve(r).toLowerCase() == path.resolve(ROOT).toLowerCase();
const meAt = async b => { try { return await (await fetch(b + "/api/me", { signal: AbortSignal.timeout(3000) })).json(); } catch (e) { return e?.cause?.code == "ECONNREFUSED" ? null : {}; } };
const FIRST = +(process.env.PORT || 4710);
async function ensure() { if (same((await meAt(BASE))?.root)) return; let free = 0;
  for (let p = FIRST; p < FIRST + 10; p++) { const m = await meAt(`http://localhost:${p}`); if (same(m?.root)) { BASE = `http://localhost:${p}`; return; } if (!m && !free) free = p; }
  if (!free) throw new Error(`${FIRST}~${FIRST + 9} 포트가 모두 쓰이고 있어요.`); BASE = `http://localhost:${free}`; mkdirSync(path.join(ROOT, "work"), { recursive: true });
  const log = openSync(path.join(ROOT, "work", "server.log"), "a"); spawn(process.execPath, ["server.mjs"], { cwd: ROOT, detached: true, windowsHide: true, stdio: ["ignore", log, log], env: { ...process.env, PORT: String(free) } }).unref();
  for (let i = 0; i < 40; i++) { await sleep(300); if (same((await meAt(BASE))?.root)) return; } throw new Error("서버를 켜지 못했어요. 이 폴더에서 node server.mjs 를 직접 실행해 오류를 확인하세요."); }
// 사람이 보는 화면 띄우기. 이미 열려 있으면(최근 90초 안에 화면이 다녀감) 새로 열지 않고 그 화면이 작업을 따라가게만 한다
async function show(id, own) { await ensure(); if (id) await call("/api/show", { id }); const url = `${BASE}/${id ? "?w=" + encodeURIComponent(id) : ""}`, open = (await meAt(BASE))?.page < 90000;
  if (!open && !own && !process.env.REEL_NO_OPEN) { const [c, a] = process.platform == "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : process.platform == "darwin" ? ["open", [url]] : ["xdg-open", [url]];
    spawn(c, a, { detached: true, stdio: "ignore", windowsHide: true }).on("error", () => { }).unref(); }
  return { url, shown: open ? "이미 열린 화면에 보여 줌" : own ? "이 주소를 네 미리보기 창에 열 것" : "기본 브라우저에 띄움" }; }
async function call(p, body, method) { await ensure(); const r = await fetch(BASE + p, body === undefined ? {} : { method: method || "POST", headers: { "x-by": "claude" }, body: Buffer.isBuffer(body) ? body : JSON.stringify(body) });
  const j = await r.json(); if (j.error) throw new Error(j.error); return j; }
const q = o => "?" + new URLSearchParams(o); const proj = id => call("/api/project" + q({ id })); const need = (a, ...k) => { for (const x of k) if (a[x] === undefined || a[x] === "") throw new Error(`${x} 값이 필요해요`); };
const dirOf = id => path.join(ROOT, "work", path.basename(String(id)));

async function wait({ id, seconds = 240 }) { const end = Date.now() + Math.min(1500, seconds) * 1000, first = await call("/api/next" + q({ id, peek: 1 })), busy = first.job?.state == "running", had = first.human.length;
  for (;;) { const r = await call("/api/next" + q({ id, peek: 1 })); const human = r.human.length;
    if (human > (busy ? had : 0)) return { woke: "사람이 고치거나 부탁함", next: await call("/api/next" + q({ id })) };
    if (busy && r.job?.state != "running") return { woke: r.job.state == "error" ? "작업이 멈춤" : "작업이 끝남", next: await call("/api/next" + q({ id })) };
    if (Date.now() > end) return { woke: busy ? "아직 진행 중. wait 를 다시 부르세요" : "사람이 한 일이 없음", job: r.job }; await sleep(2000); } }

// 그림 여러 장을 한 장으로 붙여 돌려준다
function sheet(list, cols, w = 300) { const t = mkdtempSync(path.join(tmpdir(), "reel-")); try { let n = 0;
    for (const [f, at] of list) { const o = path.join(t, `f${n}.png`), r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", ...(at === undefined ? [] : ["-ss", String(at)]), "-i", f, "-frames:v", "1", "-vf", `scale=${w}:${Math.round(w * 16 / 9)}:force_original_aspect_ratio=decrease,pad=${w}:${Math.round(w * 16 / 9)}:(ow-iw)/2:(oh-ih)/2`, o], { env: ENV, windowsHide: true }); if (r.status === 0 && existsSync(o)) n++; }
    if (!n) throw new Error("볼 그림이 없어요"); const out = path.join(t, "sheet.jpg"); spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-start_number", "0", "-i", path.join(t, "f%d.png"), "-vf", `tile=${Math.min(cols, n)}x${Math.ceil(n / Math.min(cols, n))}`, "-frames:v", "1", "-q:v", "3", out], { env: ENV, windowsHide: true });
    return readFileSync(out).toString("base64"); } finally { rmSync(t, { recursive: true, force: true }); } }

const S = (props, req = []) => ({ type: "object", properties: props, required: req, additionalProperties: false }), str = d => ({ type: "string", description: d }), num = d => ({ type: "number", description: d }), arr = d => ({ type: "array", items: { type: "string" }, description: d }), obj = d => ({ type: "object", description: d }), ID = str("작업 id");
const STEP = { refan: "refan", analyze: "analyze", thumbs: "thumbs", covers: "covers", layout: "layout", render: "render", restage: "restage" };

export const TOOLS = {
  open: ["사람이 진행을 볼 화면을 띄운다. 서버가 꺼져 있으면 켠다. 처음 시작할 때 다른 일보다 먼저 부른다. 네 앱에 미리보기 창(내장 브라우저)이 있으면 own:true 로 주소만 받아 거기에 열고, 없으면 그냥 부른다(기본 브라우저에 뜬다).", S({ id: str("보여 줄 작업 id. 없으면 첫 화면"), own: { type: "boolean", description: "네 미리보기 창에 직접 열 때 true" } }), a => show(a.id, a.own)],
  list: ["작업 목록. 이어서 할 작업을 찾을 때.", S({}), async () => (await call("/api/projects")).projects.map(p => ({ id: p.id, name: p.name, state: p.state, refs: p.refs, sec: p.dur }))],
  setup: ["이 PC 주인의 계정을 적는다(처음 한 번). 사용자에게 이름, 어떤 계정인지, 끝 광고(없으면 빈칸)를 물어 그대로 넣는다. 나중에 바꿀 때는 바꿀 것만.", S({ name: str("계정 이름"), field: str("어떤 계정인지 한 줄"), ad: str("끝에 넣을 광고 한 줄. 없으면 빈칸") }), a => call("/api/setup", a)],
  new: ["새 릴스 작업을 만든다. 만든 뒤 next 를 부른다.", S({ name: str("작업 이름(주제)"), profile: str("프로필 id. 모르면 비워 둠 → 목록을 돌려준다") }, ["name"]), async a => { if ((await call("/api/me")).setup) throw new Error("이 PC에서 처음 쓰는 거예요. 사용자에게 계정 이름, 어떤 계정인지, 끝 광고(없으면 없음) 세 가지를 물어 setup 으로 먼저 넣으세요."); const { project: { id } } = await call("/api/new", {}); await call("/api/rename", { id, name: a.name }); const { profiles } = await call("/api/profiles"); if (a.profile) await call("/api/update", { id, profile: a.profile }); const { url } = await show(id); return { id, page: url, profiles: profiles.map(p => ({ id: p.id, name: p.name, field: p.field })) }; }],
  next: ["작업을 시작하거나 이어받을 때, 그리고 한 단계를 끝낼 때마다 가장 먼저 부른다. 사람이 고친 내용(전·후)과 부탁, 지금 상태, 다음에 할 일(todo)을 돌려준다. 상태만 물어본 것이면 peek:true(사람의 수정을 읽음으로 적지 않는다).", S({ id: ID, peek: { type: "boolean" } }, ["id"]), a => call("/api/next" + q({ id: a.id, ...(a.peek ? { peek: 1 } : {}) }))],
  wait: ["진행 중인 단계가 끝나거나 사람이 화면에서 고치거나 부탁할 때까지 기다린다. 끝나면 next 결과가 같이 온다.", S({ id: ID, seconds: num("최대 초(기본 240, 최대 1500)") }, ["id"]), wait],
  write: ["작업의 칸을 채우거나 고친다. 바꿀 것만 보낸다. 사람이 방금 고친 칸이면 거절되니 next 로 확인하고 다시 쓴다.", S({ id: ID, links: arr("레퍼런스 주소. 중점을 맨 앞에"), perf: obj("성과 {a:{views,likes,comments,saves,shares}, b:{…}}. 주소 순서대로 a,b,c"), info: str("사실 메모. 출처로 확인한 사실만"), materials: arr("출처 주소"), profile: str("프로필 id"), lines: arr("대본 전체(문장 수는 그대로). 강조할 낱말은 <mark>로"), title: str("제목"), caption: str("설명"), pinned: str("고정댓글"), covers: { type: "array", items: { type: "object" }, description: "표지 후보 [{band,l1,l2,type,why}]" }, cover: num("고른 표지 번호(0부터)"), layout: obj("화면 틀 전체(형식은 AGENTS.md)"), voice: str("목소리 id"), speed: num("말 속도 0.8~1.4"), sound: obj("{off,bgm,sfx}") }, ["id"]),
    async ({ lines, ...a }) => { const r = await call("/api/update", { ...a, ...(lines ? { finalLines: lines, applyFinal: true } : {}) }); return { changed: r.changed }; }],
  add_file: ["내려받은 사진·영상·아이콘·음악을 보관함에 넣고 이 작업에 올린다. 아이콘은 바탕이 투명한 것만.", S({ id: ID, path: str("파일 절대 경로"), kind: { type: "string", enum: ["photo", "video", "icon", "logo", "music", "sfx"] }, tags: str("쉼표로 나눈 태그"), source: str("원본 페이지 주소"), license: str("라이선스(Pexels, CC0 …). 모르면 확인 필요"), url: str("파일을 바로 받는 주소(있으면)") }, ["id", "path", "kind", "source", "license"]),
    async a => { if (!existsSync(a.path)) throw new Error("파일이 없어요: " + a.path); const name = path.basename(a.path), r = spawnSync(process.execPath, [path.join(ROOT, "tools", "assets.mjs"), "add", a.path, "--kind", a.kind, "--tags", a.tags || name, "--source", a.source, "--license", a.license, ...(a.url ? ["--url", a.url] : [])], { cwd: ROOT, encoding: "utf8", windowsHide: true }); if (r.status) throw new Error((r.stderr || r.stdout).trim().slice(-300));
      const u = await call("/api/upload" + q({ id: a.id, name }), readFileSync(a.path), "PUT"); return { file: u.name, library: r.stdout.trim().split("\n").at(-1) }; }],
  find_file: ["보관함에서 이미 받아 둔 자료를 찾고, use 에 id 를 주면 이 작업에 넣는다. 새로 받기 전에 먼저 찾는다.", S({ id: ID, query: str("찾을 말"), kind: str("photo|video|icon|logo|music|sfx"), use: str("넣을 자료 id") }, ["id"]), async a => a.use ? call("/api/asset-use", { id: a.id, asset: a.use }) : (await call("/api/assets" + q({ q: a.query || "", kind: a.kind || "" }))).assets.slice(0, 25).map(x => ({ id: x.id, file: x.file, kind: x.kind, license: x.license, tags: (x.tags || []).slice(0, 8) }))],
  run: ["한 단계를 실행하고 끝날 때까지 기다린다. refan=레퍼런스 정밀 분석, analyze=기획·대본·표지, thumbs=표지 다시 그리기, covers=표지 문구 다시 쓰기, layout=화면 틀 다시 정하기, render=영상 제작.", S({ id: ID, step: { type: "string", enum: Object.keys(STEP) }, seconds: num("기다릴 최대 초(기본 240)") }, ["id", "step"]), async a => { await show(a.id); await call("/api/" + STEP[a.step], { id: a.id }); await sleep(500); return wait({ id: a.id, seconds: a.seconds }); }],
  look: ["눈으로 확인할 그림을 돌려준다. video=완성 영상 프레임, covers=표지 후보, files=넣은 사진·영상, refs=레퍼런스 컷.", S({ id: ID, what: { type: "string", enum: ["video", "covers", "files", "refs"] }, at: { type: "array", items: { type: "number" }, description: "video 일 때 볼 시각(초). 비우면 고르게 16장" } }, ["id", "what"]), async a => { const { project: P } = await proj(a.id), d = dirOf(a.id), out = Object.values(P.vids || {}).find(v => v.role == "out"), local = u => path.join(ROOT, u.replace(/^\//, "").split("?")[0]);
      if (a.what == "video") { if (!out) throw new Error("아직 영상이 없어요"); const f = local(out.src), at = a.at?.length ? a.at.slice(0, 24) : Array.from({ length: 16 }, (_, i) => +((i + 0.5) * out.dur / 16).toFixed(1)); return { image: sheet(at.map(t => [f, t]), at.length <= 4 ? at.length : 8, at.length <= 4 ? 480 : 240), text: "왼쪽 위부터 " + at.map(t => t + "초").join(", ") }; }
      if (a.what == "covers") { const c = (P.coverFiles || []).filter(Boolean); return { image: sheet(c.map(x => [local(x)]), 4, 420), text: `표지 ${c.length}장(0번부터 왼쪽 순서)` }; }
      if (a.what == "files") { const fs = (P.sources || []).filter(f => /\.(mp4|mov|webm|jpe?g|png|webp)$/i.test(f)); return { image: sheet(fs.map(f => /\.(mp4|mov|webm)$/i.test(f) ? [path.join(d, "src", f), 1] : [path.join(d, "src", f)]), 6, 260), text: fs.join(", ") }; }
      const L = []; for (const [k, v] of Object.entries(P.vids || {})) if (v.role == "ref") for (let i = 1; i <= Math.min(8, v.cuts.length); i++) L.push([path.join(local(v.frames), String(i).padStart(2, "0") + ".jpg")]); return { image: sheet(L, 8, 220), text: "레퍼런스마다 앞쪽 컷 8장까지" }; }],
  check: ["완성 영상 검수 자료: 음성 받아쓰기 대조, 규격, 확인 필요한 사실, 권리 확인이 필요한 자료, 셀프 피드백.", S({ id: ID }, ["id"]), async a => { const { project: P } = await proj(a.id), d = dirOf(a.id), out = Object.values(P.vids || {}).find(v => v.role == "out"); if (!out) throw new Error("아직 영상이 없어요");
      const rd = f => { try { return JSON.parse(readFileSync(path.join(d, f), "utf8")); } catch { return []; } }, v = rd("out/tts/check.json"), pr = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", path.join(d, "out", path.basename(out.src))], { env: ENV, encoding: "utf8", windowsHide: true });
      let m = {}; try { m = JSON.parse(pr.stdout); } catch {} const vs = m.streams?.find(x => x.codec_type == "video"); return { size: vs ? `${vs.width}x${vs.height}` : "?", sound: !!m.streams?.some(x => x.codec_type == "audio"), sec: +(m.format?.duration || 0), voice_checked: Array.isArray(v) ? v.length : 0, voice_mismatch: (Array.isArray(v) ? v : []).filter(x => x.score < 0.95).map(x => ({ text: x.text, heard: x.heard, score: x.score })), unverified: P.unverified || [], rights: (await call("/api/rights" + q({ id: a.id }))).assets.filter(x => !x.ok), feedback: (P.fb || []).slice(0, 12), file: path.join(d, "out", path.basename(out.src)) }; }],
  say: ["사람 화면의 기록에 한 줄을 남긴다. 무엇을 왜 바꿨는지 알리거나, reply 에 번호를 주어 사람의 부탁을 끝냈다고 답한다.", S({ id: ID, text: str("한두 문장"), reply: num("답하는 부탁 번호") }, ["id", "text"]), a => call("/api/note", a)],
  export: ["통과한 작업의 대본·표지·게시 글·수치를 posts/ 에 내보낸다(영상 제외). 인스타그램 게시는 하지 않는다.", S({ id: ID }, ["id"]), a => { const r = spawnSync(process.execPath, [path.join(ROOT, "tools", "export.mjs"), path.basename(a.id)], { cwd: ROOT, encoding: "utf8", windowsHide: true }); if (r.status) throw new Error(r.stderr.trim().slice(-300)); return { folder: r.stdout.trim().split("\n").at(-1) }; }],
};

const GUIDE = `릴스를 만드는 도구. 클로드가 채우고 만들며, 사람은 화면에서 지켜보고 고치고 부탁한다.
일하는 순서: open(사람이 볼 화면부터 띄운다) → new(또는 list) → next → todo 를 위에서부터 처리 → 한 단계 끝날 때마다 next. todo 가 "look video, check"만 남으면 look 으로 직접 보고 통과 여부를 정한다.
사람이 고친 문장은 사람 것이 기준이다. 되돌리지 말고 나머지를 거기에 맞춘다. 사람의 부탁(requests)은 처리한 뒤 say 의 reply 로 답한다.
레퍼런스·사실·아이콘은 웹에서 찾아 채운다. 자세한 규칙(레퍼런스 고르는 기준, 쓸 수 있는 자료, 검수 기준, 화면 틀 형식)은 reel-maker/AGENTS.md. 인스타그램 게시는 사용자가 확인한 뒤에만.`;

const [, , cmd, json] = process.argv;
if (cmd) { // 터미널에서 쓰기
  const T = TOOLS[cmd]; if (!T) { console.log(GUIDE + "\n\n" + Object.entries(TOOLS).map(([k, [d, s]]) => `${k} ${JSON.stringify(Object.keys(s.properties))}\n  ${d}`).join("\n")); process.exit(cmd == "help" ? 0 : 1); }
  try { const a = json ? JSON.parse(json.startsWith("@") ? readFileSync(json.slice(1), "utf8") : json) : {}; const r = await T[2](a);
    if (r?.image) { const { writeFileSync } = await import("node:fs"); const f = path.join(dirOf(a.id), `look_${a.what}.jpg`); writeFileSync(f, Buffer.from(r.image, "base64")); console.log(JSON.stringify({ file: f, text: r.text }, null, 1)); } else console.log(JSON.stringify(r, null, 1)); } catch (e) { console.error(e.message); process.exitCode = 1; }
} else { // MCP(stdio, 한 줄에 JSON 하나)
  const send = m => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n"); let buf = ""; process.stdin.setEncoding("utf8");
  const handle = async m => { if (m.id === undefined) return; try {
      if (m.method == "initialize") return send({ id: m.id, result: { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "reel", version: "1.0.0" }, instructions: GUIDE } });
      if (m.method == "ping") return send({ id: m.id, result: {} });
      if (m.method == "tools/list") return send({ id: m.id, result: { tools: Object.entries(TOOLS).map(([name, [description, inputSchema]]) => ({ name, description, inputSchema, _meta: { "anthropic/alwaysLoad": true }, annotations: { readOnlyHint: ["list", "look", "check", "wait"].includes(name), destructiveHint: false } })) } });
      if (m.method == "tools/call") { const T = TOOLS[m.params?.name]; if (!T) return send({ id: m.id, error: { code: -32602, message: "없는 도구" } });
        try { const r = await T[2](m.params.arguments || {}); return send({ id: m.id, result: { content: r?.image ? [{ type: "image", data: r.image, mimeType: "image/jpeg" }, { type: "text", text: r.text }] : [{ type: "text", text: JSON.stringify(r, null, 1) }] } }); }
        catch (e) { return send({ id: m.id, result: { isError: true, content: [{ type: "text", text: e.message }] } }); } }
      send({ id: m.id, error: { code: -32601, message: "모르는 요청" } }); } catch (e) { send({ id: m.id, error: { code: -32603, message: e.message } }); } };
  process.stdin.on("data", d => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) { let m; try { m = JSON.parse(l); } catch { continue; } handle(m); } } });
  process.stdin.on("end", () => process.exit(0));
}
