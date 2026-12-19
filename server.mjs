// 릴스 제작기 서버: 화면(web/) + 작업 폴더(work/) + /api
// 실행: node server.mjs  →  http://localhost:4710
import http from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { OWNER, ctx, me } from "./pipeline/who.mjs";
import { cpSync, createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { capcut } from "./pipeline/capcut.mjs";
import * as J from "./pipeline/journal.mjs";
import { agentPrompt } from "./pipeline/agent_prompt.mjs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJ, writeJ } from "./pipeline/util.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(ROOT, "web"), WORK = path.join(ROOT, "work"), TRASH = path.join(WORK, "_trash"), PROFILES = path.join(ROOT, "profiles");
const PORT = +(process.env.PORT || 4710);
mkdirSync(WORK, { recursive: true }); mkdirSync(PROFILES, { recursive: true });

const okId = id => /^[a-z0-9_-]{4,40}$/i.test(id || "") && !id.startsWith("_");
const pdir = id => { if (!okId(id)) throw new Error("작업 id가 올바르지 않아요"); return path.join(WORK, id); };
// ── 이 PC에서 직접 부른 요청만 받는다(주인) ──

// 밖에서 온 요청(터널·프록시를 거쳤거나 Host가 localhost가 아님)은 받지 않는다. 다른 사람은 저장소를 받아 자기 PC에서 자기 에이전트로 돌린다
const outside = req => ["cf-connecting-ip", "cf-ray", "x-forwarded-for", "x-forwarded-host", "x-real-ip", "forwarded", "x-vercel-id"].some(h => req.headers[h])
  || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress) || !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || "");
// 화면이 영상을 보다 말면 파일을 놓아 준다(안 놓으면 작업을 지울 수 없다)
const pour = (res, st) => { res.on("close", () => st.destroy()); st.on("error", () => res.destroy()); st.pipe(res); };
const who = req => outside(req) ? null : OWNER;
const mine = p => (p.owner || "owner") == me().id;
const load = id => { const p = readJ(path.join(pdir(id), "project.json")); if (!p || !(mine(p) || me().admin)) throw new Error("작업을 찾을 수 없어요"); return p; };
const adminOnly = () => { if (!me().admin) throw new Error("이 PC에서만 쓸 수 있는 기능이에요"); };
// 밖에서 온 사용자가 넣는 주소는 공개 https 주소만(이 PC·사설망 주소로 요청을 보내게 하지 못하게)
const okLinks = a => { if (!Array.isArray(a)) throw new Error("링크 형식 오류"); if (me().admin) return a; if (a.length > 12) throw new Error("레퍼런스는 12개까지 넣을 수 있어요");
  return a.map(l => { let u; try { u = new URL(String(l)); } catch { throw new Error("링크 주소가 올바르지 않아요"); }
    if (u.protocol != "https:" || !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(u.hostname) || u.username || u.port) throw new Error("https 로 시작하는 공개 주소만 넣을 수 있어요"); return u.href; }); };
const clip = (v, n) => me().admin ? v : JSON.parse(JSON.stringify(v).length > n ? (() => { throw new Error("내용이 너무 길어요"); })() : JSON.stringify(v));
// 대본 판 번호: 화면이 불러온 뒤 다른 곳(에이전트·다른 탭·제작)에서 대본이 바뀌었으면, 그 화면의 옛 대본으로 덮어쓰지 못하게 한다
const revOf = p => createHash("sha1").update((p.plan || []).map(x => String(x.line)).join("\n")).digest("hex").slice(0, 10);
const guard = (b, p) => { if ((Array.isArray(b.lines) || Array.isArray(b.finalLines) || Array.isArray(b.staging)) && b.rev && b.rev != revOf(p)) throw new Error("대본이 다른 곳에서 바뀌었어요. 새로 불러옵니다."); };
const save = p => writeJ(path.join(pdir(p.id), "project.json"), p);
const jobOf = id => readJ(path.join(pdir(id), "job.json"), null);
const today = () => { const d = new Date(); return `${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`; };
const subOf = p => `${p.created} · 레퍼런스 ${p.links.length}개${(p.sources || []).length ? ` · 자료 ${p.sources.length}개` : ""}`;
// 프로필(브랜드·말투·색): 공용(profiles/) + 사용자 자기 것(work/_users/<id>/profiles/). 같은 id면 자기 것이 먼저
const udir = () => path.join(WORK, "_users", me().id, "profiles");
const pfIn = d => existsSync(d) ? readdirSync(d).filter(f => f.endsWith(".json")).map(f => readJ(path.join(d, f))).filter(Boolean) : [];
const profiles = () => { const own = me().admin ? [] : pfIn(udir()).map(p => ({ ...p, own: true })); return [...own, ...pfIn(PROFILES).filter(p => !own.some(o => o.id == p.id)).sort((a, b) => (b.id == "me") - (a.id == "me"))]; };
// 새로 받은 PC에서 처음 켰는지: 내 계정(profiles/me.json)도 작업도 없을 때
const needSetup = () => !existsSync(path.join(PROFILES, "me.json")) && !readdirSync(WORK).some(d => existsSync(path.join(WORK, d, "project.json")));

// ── 오래 걸리는 일(분석·제작)은 뒤에서 돌리고 job.json에 진행 상황을 적는다 ──
// 영상 제작(그래픽카드)은 한 번에 한 편, 분석·기획·표지는 한 번에 두 건. 나머지는 순서를 기다린다
const running = new Set(), LIM = { gpu: 1, ai: 2 }, act = { gpu: 0, ai: 0 }, waitq = { gpu: [], ai: [] }, busy = new Map();
const take = lane => new Promise(ok => { if (act[lane] < LIM[lane]) { act[lane]++; ok(); } else waitq[lane].push(ok); });
const give = lane => { const n = waitq[lane].shift(); if (n) n(); else act[lane]--; };
function startJob(id, step, fn) {
  if (running.has(id)) throw new Error("이미 진행 중인 작업이에요");
  const u = me(), lane = step == "render" ? "gpu" : "ai";
  if (!u.admin && (busy.get(u.id) || 0) >= 1) throw new Error("진행 중인 작업이 끝난 뒤에 눌러 주세요");
  const jf = path.join(pdir(id), "job.json"), job = { state: "running", step, logs: [], error: null, started: Date.now() };
  const at = [], log = m => { job.logs.push(m); at.push(Math.round((Date.now() - job.started) / 1000)); writeJ(jf, job); console.log(`[${id}] ${m}`); };
  J.note(pdir(id), { by: u.by || "claude", kind: "job", step, state: "start" });
  const was = readJ(path.join(pdir(id), "project.json"));   // 이 단계가 바꾼 글을 기록에 남긴다
  running.add(id); busy.set(u.id, (busy.get(u.id) || 0) + 1); writeJ(jf, job);
  const ahead = act[lane] >= LIM[lane] ? waitq[lane].length + 1 : 0; if (ahead) log(`순서를 기다리는 중 · 앞에 ${ahead}건`);
  take(lane).then(() => { if (ahead) { job.started = Date.now(); log("시작"); } return fn(log).finally(() => give(lane)); }).then(() => { job.state = "done"; }, e => { job.state = "error"; job.error = e.message; console.error(e);
    const p = readJ(path.join(pdir(id), "project.json")); if (p && (step == "analyze" || step == "render")) { p.state = step == "analyze" ? "new" : "planned"; save(p); } })
    .finally(() => { running.delete(id); busy.set(u.id, Math.max(0, (busy.get(u.id) || 1) - 1)); writeJ(jf, job); try { J.record(pdir(id), "claude", J.diff(was, readJ(path.join(pdir(id), "project.json"))).filter(c => /^(대본|제목|설명|고정댓글|표지|고른 표지)/.test(c[0]))); } catch (e) { console.error(e); } J.note(pdir(id), { by: "system", kind: "job", step, state: job.state, sec: Math.round((Date.now() - job.started) / 1000), ...(job.error ? { text: String(job.error).slice(0, 300) } : {}) });
      // 걸린 시간 기록: work/<id>/times.json = [{step, state, sec, steps:[[시작 초, 할 일]…]}]
      const tf = path.join(pdir(id), "times.json"); writeJ(tf, [...(readJ(tf, []) || []), { step, state: job.state, date: new Date(job.started).toISOString(), sec: Math.round((Date.now() - job.started) / 1000), steps: job.logs.map((m, i) => [at[i], m]) }].slice(-30)); });
}
// 서버가 꺼졌다 켜지면 돌던 작업은 멈춘 것으로 표시
for (const d of readdirSync(WORK)) { const jf = path.join(WORK, d, "job.json"), j = readJ(jf); if (j?.state == "running") { j.state = "error"; j.error = "서버가 다시 켜져서 멈췄어요. 다시 눌러 주세요."; writeJ(jf, j); } }

// 표지 배경(인물 영상)과 글자판은 화면 틀에서 나온다. 틀이 아직 없으면 표지보다 먼저 정한다
async function withLayout(id, log) { const q = load(id); if (q.layout || !(q.plan || []).length) return; const an = await import("./pipeline/analyze.mjs");
  try { await an.layout(pdir(id), log); } catch (e) { log("화면 틀 정하기 실패: " + String(e.message || e).slice(-120)); } }
// 이 PC의 다운로드 폴더(옮겨 둔 경우까지)
let DL; const downloads = () => DL ??= (() => { try { const r = spawnSync("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8;(New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path"], { encoding: "utf8", windowsHide: true, timeout: 15000 }).stdout.trim(); if (r && existsSync(r)) return r; } catch {} return path.join(homedir(), "Downloads"); })();

const api = {
  "GET /api/projects": () => ({ projects: readdirSync(WORK).filter(okId).map(d => readJ(path.join(WORK, d, "project.json"))).filter(p => p && mine(p))
    .sort((a, b) => b.ts - a.ts).map(p => ({ id: p.id, name: p.name, sub: subOf(p), state: p.state, created: p.created, profile: p.profile, refs: (p.links || []).length,
      dur: Object.values(p.vids || {}).find(v => v.role == "out")?.dur || null, score: p.state == "done" ? p.score || null : null })) }),
  "GET /api/project": q => { const p = load(q.id); const L = J.journal(pdir(q.id)); return { project: { ...p, sub: subOf(p), rev: revOf(p) }, job: jobOf(q.id), v: statSync(path.join(pdir(q.id), "project.json")).mtimeMs, log: L.items.at(-1)?.n || 0, logT: Math.max(0, ...L.items.slice(-5).map(x => x.done || x.t)) }; },
  "GET /api/prompt": q => ({ prompt: agentPrompt(load(q.id), `http://localhost:${PORT}`, ROOT) }),
  "GET /api/profiles": () => ({ profiles: profiles() }),
  "GET /api/voices": () => { const c = readJ(path.join(ROOT, "voices.json"), { list: [] }), d = id => path.join(ROOT, "voice", "voices", id);
    const txt = id => { try { return readFileSync(path.join(d(id), "ref.txt"), "utf8").trim(); } catch { return ""; } };
    return { default: c.default, voices: (c.list || []).filter(v => existsSync(path.join(d(v.ref || v.id), "ref.wav")) || existsSync(path.join(ROOT, "voice", "samples", `voice_${v.id}.mp3`))).map(v => ({ ...v, ref: existsSync(path.join(d(v.ref || v.id), "ref.wav")) ? `/voice/voices/${v.ref || v.id}/ref.wav` : null, text: txt(v.ref || v.id), sample: existsSync(path.join(ROOT, "voice", "samples", `voice_${v.id}.mp3`)) ? `/voice/samples/voice_${v.id}.mp3` : null })) }; },
  "POST /api/new": () => { const id = "p" + Date.now().toString(36) + (me().admin ? "" : randomBytes(5).toString("hex"));
    if (!me().admin && api["GET /api/projects"]().projects.length >= 40) throw new Error("작업은 40개까지 만들 수 있어요. 안 쓰는 작업을 지워 주세요");
    mkdirSync(pdir(id), { recursive: true });
    const p = { id, ...(me().admin ? {} : { owner: me().id }), name: "새 작업 " + today(), created: today(), ts: Date.now(), state: "new", profile: profiles()[0]?.id || "", links: [], materials: [], info: "", sources: [], vids: {} };
    save(p); return { project: { ...p, sub: subOf(p) } }; },
  "POST /api/update": b => { const p = load(b.id), was = structuredClone(p), by = me().by || "claude"; guard(b, p); clip(b, 200000); if (b.links !== undefined) b.links = okLinks(b.links); if (b.layout) adminOnly(); for (const k of ["links", "materials", "info", "profile"]) if (b[k] !== undefined) p[k] = b[k];
    if (b.cast && typeof b.cast == "object") p.cast = Object.keys(b.cast).length ? b.cast : null;
    if (Number.isInteger(b.cover) && !b.covers && p.covers?.[b.cover]) { p.cover = p.covers[b.cover]; if (p.coverFiles?.[b.cover]) p.coverFile = p.coverFiles[b.cover]; }
    if (b.agent && typeof b.agent == "object") p.agent = Object.fromEntries(["account", "topic", "ego", "count"].map(k => [k, String(b.agent[k] ?? "").slice(0, 300)]));
    if (b.perf && typeof b.perf == "object") p.perf = { ...(p.perf || {}), ...b.perf };
    if (Array.isArray(b.finalLines)) { p.final = { ...(p.final || {}), lines: b.finalLines.map(String) };
      if (b.applyFinal) { if (b.finalLines.length != (p.plan || []).length) throw new Error(`문장 수가 달라요 (수정 대본 ${b.finalLines.length} · 기획 ${(p.plan || []).length})`);
        b.finalLines.forEach((l, i) => { p.plan[i].line = l; if (p.pairs?.[i]) p.pairs[i][3][1] = l; });
        // AI가 쓴 수정 대본을 적용한 것은 사용자가 고친 것이 아니다 → 배울 자료(learn/)에 들어가지 않게 초안도 같이 바꾼다
        if (p.aiDraft) p.aiDraft.lines = b.finalLines.map(l => String(l).replace(/<[^>]+>/g, "")); } }
    if (Array.isArray(b.covers)) { const key = c => [c?.band || "", c?.l1 || "", c?.l2 || ""].join("|"), had = new Map((p.covers || []).map((c, i) => [key(c), p.coverFiles?.[i]])), sameBg = typeof b.coverBg != "string" || b.coverBg == (p.coverBg || "");
      p.covers = b.covers.map(c => ({ band: String(c.band || ""), l1: String(c.l1 || ""), l2: String(c.l2 || ""), type: c.type || "", why: c.why || "", ...(c.from ? { from: String(c.from) } : {}), ...(c.logo ? { logo: String(c.logo) } : {}) }));
      // 글자와 배경이 그대로인 표지는 그려 둔 이미지를 계속 쓴다
      p.cover = p.covers[Number.isInteger(b.cover) ? b.cover : 0] || p.cover; p.coverFiles = p.covers.map(c => sameBg && had.get(key(c)) || null); p.coverFile = p.coverFiles[Math.max(0, p.covers.indexOf(p.cover))] || p.coverFile; }
    if (typeof b.coverBg == "string") p.coverBg = b.coverBg;
    if (b.sound && typeof b.sound == "object") p.sound = { ...(b.sound.off ? { off: true } : {}), ...(typeof b.sound.bgm == "string" && b.sound.bgm ? { bgm: b.sound.bgm } : {}), ...(b.sound.sfx === false ? { sfx: false } : {}) };
    if (b.format == "dialog" || b.format == "solo") p.format = b.format;
    if (typeof b.voice == "string") p.voice = b.voice || undefined; if (b.speed !== undefined) p.speed = b.speed ? Math.min(1.4, Math.max(0.8, +b.speed)) : undefined;
    for (const k of ["title", "caption", "pinned"]) if (typeof b[k] == "string") p[k] = b[k];
    // 고친 대본 저장
    if (Array.isArray(b.lines)) b.lines.forEach((l, i) => { if (p.plan?.[i] && l) { p.plan[i].line = l; if (p.pairs?.[i]) p.pairs[i][3][1] = l; } });
    // 문장별 화자·미디어 선택
    if (b.layout && typeof b.layout == "object") { p.layout = { ...b.layout, lock: true }; p.coverFiles = []; }
    if (Array.isArray(b.staging)) b.staging.forEach((s, i) => { if (p.plan?.[i]) { p.plan[i].speaker = s.speaker || null; p.plan[i].expr = s.expr || "neutral"; p.plan[i].turns = Array.isArray(s.turns) ? s.turns.map(t => ({ speaker: t.speaker || null, expr: t.expr || "neutral", ...(t.voice ? { voice: t.voice } : {}) })) : undefined; p.plan[i].media = s.media?.file ? s.media : null; } });
    const ch = J.diff(was, p); if (by != "human") J.guardHuman(pdir(p.id), ch);
    save(p); J.record(pdir(p.id), by, ch); return { ok: true, rev: revOf(p), changed: ch.map(c => c[0]) }; },
  // 클로드가 일을 이어받는 곳: 사람이 고친 것·부탁한 것 + 다음에 할 일. 부르면 "봤음"으로 적힌다(peek=1 이면 안 적음)
  "GET /api/next": q => { const p = load(q.id), r = J.next(pdir(p.id), p, jobOf(p.id)); if (!q.peek) J.seen(pdir(p.id)); return r; },
  "GET /api/log": q => { load(q.id); const L = J.journal(pdir(q.id)); return { seen: L.seen, items: L.items.slice(-120) }; },
  // 사람의 부탁(화면) / 클로드의 한 줄 보고·답
  "POST /api/note": b => { load(b.id); const text = clip(String(b.text || "").trim(), 4000); if (!text) throw new Error("내용을 적어 주세요"); const d = pdir(b.id), human = me().by == "human";
    if (b.reply) { const L = J.journal(d), q = L.items.find(x => x.n == b.reply && x.kind == "ask"); if (!q) throw new Error("없는 부탁 번호예요"); q.done = Date.now(); writeJ(path.join(d, "log.json"), L); }
    return J.note(d, { by: human ? "human" : "claude", kind: human ? "ask" : "say", text, ...(b.page ? { page: String(b.page).slice(0, 80) } : {}), ...(b.reply ? { reply: b.reply } : {}) }); },
  "GET /api/me": () => ({ user: me(), setup: needSetup(), root: ROOT, page: Date.now() - PAGE_AT }),
  // 열린 화면이 4초마다 부른다. 에이전트가 보여 달라고 한 작업(SHOW)을 화면이 따라간다
  "GET /api/ping": () => { PAGE_AT = Date.now(); return { show: SHOW, setup: needSetup() }; },
  "POST /api/show": b => { load(b.id); SHOW = { id: b.id, n: Date.now() }; return { ok: true }; },
  // 처음 켰을 때 받는 세 가지. 다시 부르면 보낸 칸만 바뀐다. me.json 은 커밋되지 않는다
  "POST /api/setup": b => { adminOnly(); const f = path.join(PROFILES, "me.json"), o = readJ(f) || { ...readJ(path.join(PROFILES, "free.json")), id: "me", name: "", field: "", ad: "" };
    for (const k of ["name", "field", "ad"]) if (b[k] !== undefined) o[k] = String(b[k]).trim().slice(0, 300);
    if (!o.name || !o.field) throw new Error("이름과 어떤 계정인지 적어 주세요"); writeJ(f, o); return { profile: o }; },
  "POST /api/rename": b => { const p = load(b.id); p.name = String(b.name).slice(0, 60); save(p); return { ok: true }; },
  "POST /api/delete": async b => { load(b.id); mkdirSync(TRASH, { recursive: true }); if (running.has(b.id)) throw new Error("만드는 중이에요. 끝난 뒤에 지워 주세요");
    for (let i = 0; ; i++) try { renameSync(pdir(b.id), path.join(TRASH, b.id + "_" + Date.now())); return { ok: true }; } catch (e) { if (i >= 10) throw new Error("영상이 다른 프로그램에서 열려 있어요. 닫고 다시 지워 주세요"); await new Promise(r => setTimeout(r, 300)); } },
  "POST /api/profile": b => { if (!okId(b.id)) throw new Error("프로필 id는 영문·숫자로 적어 주세요"); clip(b, 60000);
    if (me().admin) writeJ(path.join(PROFILES, b.id + ".json"), b);
    else { if (pfIn(udir()).length >= 20 && !existsSync(path.join(udir(), b.id + ".json"))) throw new Error("프로필은 20개까지 만들 수 있어요"); mkdirSync(udir(), { recursive: true }); const { own, ...v } = b; writeJ(path.join(udir(), b.id + ".json"), v); }
    return { ok: true }; },
  "POST /api/analyze": async b => { const p = load(b.id);
    if (b.links) p.links = okLinks(b.links); if (b.info !== undefined) p.info = clip(b.info, 40000);
    if (!p.links.length) throw new Error("레퍼런스 링크를 넣어 주세요");
    p.state = "analyzing"; save(p);
    const { analyze } = await import("./pipeline/analyze.mjs");
    startJob(p.id, "analyze", async log => { const pr = profiles().find(x => x.id == p.profile); await analyze(pdir(p.id), pr, log);
      // 기획이 끝나면 화면 틀과 표지까지 이어서 만든다(썸네일 화면을 열었을 때 바로 보이게)
      try { await withLayout(p.id, log); const { thumbs } = await import("./pipeline/thumbs.mjs"); await thumbs(pdir(p.id), pr, log); } catch (e) { log("표지는 썸네일 화면에서 다시: " + String(e.message || e).slice(-120)); } }); return { ok: true }; },
  "POST /api/refan": async b => { const p = load(b.id);
    if (b.links) p.links = okLinks(b.links); if (b.perf && typeof b.perf == "object") p.perf = { ...(p.perf || {}), ...b.perf };
    if (!p.links.length) throw new Error("레퍼런스 링크를 넣어 주세요"); save(p);
    const { refan } = await import("./pipeline/refan.mjs");
    startJob(p.id, "refan", log => refan(pdir(p.id), log)); return { ok: true }; },
  "POST /api/thumbs": async b => { const p = load(b.id);
    if (Array.isArray(b.covers)) { p.covers = b.covers.filter(c => c && (c.l1 || c.l2)).map(c => ({ band: String(c.band || ""), l1: String(c.l1 || ""), l2: String(c.l2 || ""), type: c.type || "", why: c.why || "", ...(c.from ? { from: String(c.from) } : {}), ...(c.logo ? { logo: String(c.logo) } : {}) })); }
    if (typeof b.bg == "string") p.coverBg = b.bg;
    if (Number.isInteger(b.cover) && p.covers?.[b.cover]) p.cover = p.covers[b.cover]; else if (p.covers?.length && !p.covers.some(c => c.l1 == p.cover?.l1 && c.l2 == p.cover?.l2)) p.cover = p.covers[0];
    save(p);
    const { thumbs } = await import("./pipeline/thumbs.mjs");
    startJob(p.id, "thumbs", async log => { await withLayout(p.id, log); await thumbs(pdir(p.id), profiles().find(x => x.id == p.profile), log); }); return { ok: true }; },
  "GET /api/theory": async () => { const { THEORY } = await import("./pipeline/refan.mjs"); return THEORY; },
  "POST /api/render": async b => { const p = load(b.id); guard(b, p);
    if (!(p.plan || []).length) throw new Error("먼저 기획하기로 기획안을 만들어 주세요");
    if (Array.isArray(b.lines)) b.lines.forEach((l, i) => { if (p.plan[i] && l) { p.plan[i].line = l; p.pairs[i][3][1] = l; } });
    p.state = "rendering"; save(p);
    let mod; try { mod = await import("./pipeline/produce.mjs"); } catch (e) { p.state = "planned"; save(p); throw new Error("영상 제작 기능을 불러오지 못했어요: " + e.message); }
    startJob(p.id, "render", async log => { const pr = profiles().find(x => x.id == p.profile);
      // 사용자가 대본을 고쳤으면: 고친 내용을 learn/ 에 남기고, 고친 문장에 맞게 화면을 다시 짠 뒤 제작한다
      { const an = await import("./pipeline/analyze.mjs"); try { if (me().admin && an.learnEdits(pdir(p.id))) log("고친 대본을 대본 방향 자료에 남김"); } catch {}
        const q0 = load(p.id), cur = (q0.plan || []).map(x => String(x.line).replace(/<[^>]+>/g, "")).join("\n");
        if (q0.stagedFor != null && q0.stagedFor != cur) { try { await an.restage(pdir(p.id), pr, log); } catch (e) { log("화면 다시 짜기 실패(그대로 제작): " + String(e.message || e).slice(-120)); } }
        // 화면 틀(고정판/장면 카드)은 중점 레퍼런스의 디자인에서 정한다. 대본이 바뀌었거나 아직 없으면 다시 정한다
        const q1 = load(p.id); const held = q1.layout?.lock === true; if (held ? an.stale(q1) : q1.layoutFor != cur) { try { await an.layout(pdir(p.id), log, { keep: held }); } catch (e) { log("화면 틀 정하기 실패(그대로 제작): " + String(e.message || e).slice(-120)); } } }
      await mod.produce(pdir(p.id), pr, log);
      const q = load(p.id); if (q.covers?.length) { const { thumbs } = await import("./pipeline/thumbs.mjs"); await thumbs(pdir(p.id), pr, log); } }); return { ok: true }; },
  // 이번 음성이 마음에 안 들 때: 지금 대본의 음성을 전부 버리고 다시는 쓰지 않는다(다음 제작에서 새로 만든다)
  "POST /api/voice-reject": async b => { adminOnly(); const p = load(b.id); if (!p) throw new Error("작업 없음"); const { must } = await import("./pipeline/util.mjs");
    const vc = JSON.parse(readFileSync(path.join(ROOT, "voices.json"), "utf8")), pick = (vc.list || []).find(x => x.id == (p.voice || vc.default)) || {};
    const r = await must("python", [path.join(ROOT, "pipeline", "voice_reject.py"), path.join(pdir(p.id), "out", "lines.json"), path.join(ROOT, "voice", "voices", pick.ref || pick.id || "", "ref.wav"), String(p.speed || pick.speed || 1)]);
    return { ok: true, out: String(r.out || "").trim() }; },
  "POST /api/restage": async b => { const p = load(b.id); if (!p) throw new Error("작업 없음");
    startJob(p.id, "restage", async log => { const pr = profiles().find(x => x.id == p.profile); const m = await import("./pipeline/analyze.mjs"); if (me().admin) m.learnEdits(pdir(p.id)); await m.restage(pdir(p.id), pr, log); }); return { ok: true }; },
  "POST /api/layout": async b => { const p = load(b.id); if (!p) throw new Error("작업 없음");
    startJob(p.id, "layout", async log => { const m = await import("./pipeline/analyze.mjs"); await m.layout(pdir(p.id), log); }); return { ok: true }; },
  "POST /api/thumb1": async b => { const p = load(b.id); if (!p) throw new Error("작업 없음");
    const { thumbOne } = await import("./pipeline/thumbs.mjs"); return { ok: true, file: await thumbOne(pdir(p.id), profiles().find(x => x.id == p.profile), b.i | 0) }; },
  // 내려받기: 브라우저를 거치지 않고 이 PC의 다운로드 폴더에 바로 넣는다(앱 안 브라우저는 저장을 막는 경우가 있다)
  "POST /api/save": b => { adminOnly(); const p = load(b.id), src = b.what == "video" ? Object.values(p.vids || {}).find(v => v.role == "out")?.src : p.coverFiles?.[b.i | 0];
    const f = src && path.join(pdir(p.id), "out", path.basename(src)); if (!f || !existsSync(f)) throw new Error("아직 파일이 없어요");
    const d = downloads(); mkdirSync(d, { recursive: true }); const base = String(p.name).replace(/[\\/:*?"<>|]/g, " ").trim().slice(0, 60) + (b.what == "video" ? "" : ` 썸네일 ${(b.i | 0) + 1}`), ext = path.extname(f);
    let name = base + ext; for (let n = 2; existsSync(path.join(d, name)); n++) name = `${base} (${n})${ext}`;
    cpSync(f, path.join(d, name)); return { name, dir: d }; },
  "POST /api/covers": async b => { const p = load(b.id); if (!p) throw new Error("작업 없음");
    startJob(p.id, "covers", async log => { const pr = profiles().find(x => x.id == p.profile); const m = await import("./pipeline/analyze.mjs"); await m.covers(pdir(p.id), pr, log);
      const { thumbs } = await import("./pipeline/thumbs.mjs"); await thumbs(pdir(p.id), pr, log); }); return { ok: true }; },
  "GET /api/rights": async q => { const lib = await import("./pipeline/assets.mjs"); return { assets: lib.find("", "").filter(a => (a.used || []).includes(q.id)).map(a => ({ id: a.id, file: a.file, kind: a.kind, source: a.source, license: a.license, ok: lib.licensed(a) })) }; },
  "GET /api/assets": async q => { const lib = await import("./pipeline/assets.mjs"); return { assets: lib.find(q.q || "", q.kind || "").slice(0, 60).map(a => ({ ...a, ok: lib.licensed(a) })) }; },
  "POST /api/asset-use": async b => { const lib = await import("./pipeline/assets.mjs"); const p = load(b.id), name = lib.use(b.asset, pdir(p.id), p.id);
    if (!p.sources.includes(name)) p.sources.push(name); save(p); return { name }; },
  "POST /api/capcut": b => (adminOnly(), { capcut: capcut(pdir(b.id), load(b.id)) }),
  "POST /api/duplicate": b => { const p = load(b.id), id = "p" + Date.now().toString(36) + (me().admin ? "" : randomBytes(5).toString("hex"));
    if (!me().admin && api["GET /api/projects"]().projects.length >= 40) throw new Error("작업은 40개까지 만들 수 있어요");
    cpSync(pdir(b.id), pdir(id), { recursive: true, filter: s => !/[\\/]out[\\/](capcut|frames)([\\/]|$)/.test(s) });
    const f = path.join(pdir(id), "project.json"), q = JSON.parse(readFileSync(f, "utf8").split(`/work/${b.id}/`).join(`/work/${id}/`));
    for (const [k, v] of Object.entries(q.vids || {})) if (v.framesDir) v.framesDir = path.join(pdir(id), "refs", k, "frames");
    q.id = id; if (!me().admin) q.owner = me().id; q.name = (p.name + " 복사본").slice(0, 60); q.created = new Date().toISOString().slice(0, 10); writeFileSync(f, JSON.stringify(q, null, 1));
    for (const f of ["job.json", "log.json"]) rmSync(path.join(pdir(id), f), { force: true }); return { id }; },
};

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".mp4": "video/mp4", ".mov": "video/quicktime", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".srt": "text/plain; charset=utf-8" };
function sendFile(req, res, base, rel) {
  const f = path.normalize(path.join(base, rel));
  if (!f.startsWith(base) || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404).end("not found"); return; }
  const size = statSync(f).size, type = MIME[path.extname(f).toLowerCase()] || "application/octet-stream", m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
  if (m) { const s = m[1] ? +m[1] : 0, e = m[2] ? Math.min(+m[2], size - 1) : size - 1;   // 영상 탐색용 부분 전송
    res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${s}-${e}/${size}`, "Accept-Ranges": "bytes", "Content-Length": e - s + 1 }); pour(res, createReadStream(f, { start: s, end: e }));
  } else { res.writeHead(200, { "Content-Type": type, "Content-Length": size, "Accept-Ranges": "bytes", "Cache-Control": "no-cache" }); pour(res, createReadStream(f)); }
}
let PAGE_AT = 0, SHOW = null;
const body = req => new Promise((ok, no) => { let s = ""; req.on("data", d => { s += d; if (s.length > 2e6) req.destroy(); }); req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { no(new Error("요청 형식 오류")); } }); });

http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x"), p = decodeURIComponent(u.pathname);
  const json = (code, v, h = {}) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...h }); res.end(JSON.stringify(v)); };
  try {
    const user = who(req), open = !/^\/(api|work|voice|assets|profiles)\//.test(p);   // 화면 파일(web/)만 로그인 없이
    if (!user && !open) return json(403, { error: "이 PC에서만 열 수 있어요" });
    // 화면이 다른 주소에 있으면(같은 사이트가 아니면) 쓰기 요청을 받지 않는다
    if (req.method != "GET" && req.headers.origin && ![req.headers["x-forwarded-host"], req.headers.host].includes(new URL(req.headers.origin).host)) return json(403, { error: "허용되지 않은 요청이에요" });
    return await ctx.run({ ...(user || OWNER), by: req.headers["x-by"] == "page" ? "human" : "claude" }, async () => {
    if (p == "/api/upload" && req.method == "PUT") {       // 소재 파일 올리기
      const P = load(u.searchParams.get("id")), name = path.basename(u.searchParams.get("name") || "file").replace(/[^\w.\-가-힣 ]/g, "_");
      if (!me().admin && (!/\.(jpe?g|png|webp|svg|mp4|mov|mp3|wav|m4a)$/i.test(name) || P.sources.length >= 40)) throw new Error("올릴 수 없는 파일이에요");
      const dir = path.join(pdir(P.id), "src"), dst = path.join(dir, name), MAX = me().admin ? Infinity : 300e6; mkdirSync(dir, { recursive: true });
      let n = 0; req.on("data", d => { n += d.length; if (n > MAX) req.destroy(new Error("파일이 너무 커요 (300MB까지)")); });
      try { await new Promise((ok, no) => { req.on("error", no); req.pipe(createWriteStream(dst)).on("finish", ok).on("error", no); }); if (n > MAX) throw new Error("파일이 너무 커요 (300MB까지)"); }
      catch (e) { rmSync(dst, { force: true }); throw e; }
      if (!P.sources.includes(name)) P.sources.push(name); save(P); J.note(pdir(P.id), { by: me().by, kind: "file", text: name }); return json(200, { name });
    }
    if (p.startsWith("/api/")) {
      const h = api[`${req.method} ${p}`]; if (!h) return json(404, { error: "없는 기능이에요" });
      return json(200, await h(req.method == "GET" ? Object.fromEntries(u.searchParams) : await body(req)));
    }
    if (p.startsWith("/work/")) { const seg = p.slice(6).split("/")[0]; if (seg.startsWith("_")) adminOnly(); else load(seg); return sendFile(req, res, WORK, p.slice(6)); }
    if (p == "/chars.js") return sendFile(req, res, path.join(ROOT, "pipeline", "scene"), "chars.js");
    if (p.startsWith("/voice/")) { if (!me().admin && !/^\/voice\/(voices\/[\w-]+\/ref\.wav|samples\/[\w.-]+)$/.test(p)) throw new Error("없는 파일이에요"); return sendFile(req, res, path.join(ROOT, "voice"), p.slice(7)); }
    if (p.startsWith("/assets/")) return sendFile(req, res, path.join(ROOT, "assets"), p.slice(8));
    if (p.startsWith("/profiles/")) return sendFile(req, res, PROFILES, p.slice(10));
    return sendFile(req, res, WEB, p == "/" ? "index.html" : p.slice(1));
    });
  } catch (e) { if (!res.headersSent) json(400, { error: e.message }); }
}).on("error", e => { console.error(e.code == "EADDRINUSE" ? `${PORT} 포트를 이미 쓰고 있어요. 이미 켜진 서버면 http://localhost:${PORT} 를 열면 되고, 다른 폴더의 서버면 node tools/reel.mjs open 으로 켜세요.` : e.message); process.exit(1); })
  .listen(PORT, "127.0.0.1", () => console.log(`http://localhost:${PORT}`));
