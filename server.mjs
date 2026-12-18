// 릴스 제작기 서버: 화면(web/) + 작업 폴더(work/) + /api
// 실행: node server.mjs  →  http://localhost:4710
import http from "node:http";
import { createHash } from "node:crypto";
import { cpSync, createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { capcut } from "./pipeline/capcut.mjs";
import { agentPrompt } from "./pipeline/agent_prompt.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJ, writeJ } from "./pipeline/util.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(ROOT, "web"), WORK = path.join(ROOT, "work"), TRASH = path.join(WORK, "_trash"), PROFILES = path.join(ROOT, "profiles");
const PORT = +(process.env.PORT || 4710);
mkdirSync(WORK, { recursive: true }); mkdirSync(PROFILES, { recursive: true });

const okId = id => /^[a-z0-9_-]{4,40}$/i.test(id || "") && !id.startsWith("_");
const pdir = id => { if (!okId(id)) throw new Error("작업 id가 올바르지 않아요"); return path.join(WORK, id); };
const load = id => { const p = readJ(path.join(pdir(id), "project.json")); if (!p) throw new Error("작업을 찾을 수 없어요"); return p; };
// 대본 판 번호: 화면이 불러온 뒤 다른 곳(에이전트·다른 탭·제작)에서 대본이 바뀌었으면, 그 화면의 옛 대본으로 덮어쓰지 못하게 한다
const revOf = p => createHash("sha1").update((p.plan || []).map(x => String(x.line)).join("\n")).digest("hex").slice(0, 10);
const guard = (b, p) => { if ((Array.isArray(b.lines) || Array.isArray(b.finalLines) || Array.isArray(b.staging)) && b.rev && b.rev != revOf(p)) throw new Error("대본이 다른 곳에서 바뀌었어요. 새로 불러옵니다."); };
const save = p => writeJ(path.join(pdir(p.id), "project.json"), p);
const jobOf = id => readJ(path.join(pdir(id), "job.json"), null);
const today = () => { const d = new Date(); return `${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`; };
const subOf = p => `${p.created} · 레퍼런스 ${p.links.length}개${(p.sources || []).length ? ` · 자료 ${p.sources.length}개` : ""}`;
const profiles = () => readdirSync(PROFILES).filter(f => f.endsWith(".json")).map(f => readJ(path.join(PROFILES, f))).filter(Boolean);

// ── 오래 걸리는 일(분석·제작)은 뒤에서 돌리고 job.json에 진행 상황을 적는다 ──
const running = new Set();
function startJob(id, step, fn) {
  if (running.has(id)) throw new Error("이미 진행 중인 작업이에요");
  const jf = path.join(pdir(id), "job.json"), job = { state: "running", step, logs: [], error: null, started: Date.now() };
  const log = m => { job.logs.push(m); writeJ(jf, job); console.log(`[${id}] ${m}`); };
  running.add(id); writeJ(jf, job);
  fn(log).then(() => { job.state = "done"; }, e => { job.state = "error"; job.error = e.message; console.error(e);
    const p = readJ(path.join(pdir(id), "project.json")); if (p && (step == "analyze" || step == "render")) { p.state = step == "analyze" ? "new" : "planned"; save(p); } })
    .finally(() => { running.delete(id); writeJ(jf, job); });
}
// 서버가 꺼졌다 켜지면 돌던 작업은 멈춘 것으로 표시
for (const d of readdirSync(WORK)) { const jf = path.join(WORK, d, "job.json"), j = readJ(jf); if (j?.state == "running") { j.state = "error"; j.error = "서버가 다시 켜져서 멈췄어요. 다시 눌러 주세요."; writeJ(jf, j); } }

const api = {
  "GET /api/projects": () => ({ projects: readdirSync(WORK).filter(okId).map(d => readJ(path.join(WORK, d, "project.json"))).filter(Boolean)
    .sort((a, b) => b.ts - a.ts).map(p => ({ id: p.id, name: p.name, sub: subOf(p), state: p.state, created: p.created, profile: p.profile, refs: (p.links || []).length,
      dur: Object.values(p.vids || {}).find(v => v.role == "out")?.dur || null, score: p.state == "done" ? p.score || null : null })) }),
  "GET /api/project": q => { const p = load(q.id); return { project: { ...p, sub: subOf(p), rev: revOf(p) }, job: jobOf(q.id) }; },
  "GET /api/prompt": q => ({ prompt: agentPrompt(load(q.id)) }),
  "GET /api/profiles": () => ({ profiles: profiles() }),
  "GET /api/voices": () => { const c = readJ(path.join(ROOT, "voices.json"), { list: [] }), d = id => path.join(ROOT, "voice", "voices", id);
    const txt = id => { try { return readFileSync(path.join(d(id), "ref.txt"), "utf8").trim(); } catch { return ""; } };
    return { default: c.default, voices: (c.list || []).filter(v => v.engine == "google" || existsSync(path.join(d(v.ref || v.id), "ref.wav"))).map(v => ({ ...v, ref: v.engine == "google" ? null : `/voice/voices/${v.ref || v.id}/ref.wav`, text: txt(v.ref || v.id), sample: existsSync(path.join(ROOT, "voice", "samples", `voice_${v.id}.mp3`)) ? `/voice/samples/voice_${v.id}.mp3` : null })) }; },
  "POST /api/new": () => { const id = "p" + Date.now().toString(36); mkdirSync(pdir(id), { recursive: true });
    const p = { id, name: "새 작업 " + today(), created: today(), ts: Date.now(), state: "new", profile: profiles()[0]?.id || "", links: [], materials: [], info: "", sources: [], vids: {} };
    save(p); return { project: { ...p, sub: subOf(p) } }; },
  "POST /api/update": b => { const p = load(b.id); guard(b, p); for (const k of ["links", "materials", "info", "profile"]) if (b[k] !== undefined) p[k] = b[k];
    if (b.cast && typeof b.cast == "object") p.cast = Object.keys(b.cast).length ? b.cast : null;
    if (Number.isInteger(b.cover) && p.covers?.[b.cover]) { p.cover = p.covers[b.cover]; if (p.coverFiles?.[b.cover]) p.coverFile = p.coverFiles[b.cover]; }
    if (b.agent && typeof b.agent == "object") p.agent = Object.fromEntries(["account", "topic", "ego", "count"].map(k => [k, String(b.agent[k] ?? "").slice(0, 300)]));
    if (b.perf && typeof b.perf == "object") p.perf = { ...(p.perf || {}), ...b.perf };
    if (Array.isArray(b.finalLines)) { p.final = { ...(p.final || {}), lines: b.finalLines.map(String) };
      if (b.applyFinal) { if (b.finalLines.length != (p.plan || []).length) throw new Error(`문장 수가 달라요 (수정 대본 ${b.finalLines.length} · 기획 ${(p.plan || []).length})`);
        b.finalLines.forEach((l, i) => { p.plan[i].line = l; if (p.pairs?.[i]) p.pairs[i][3][1] = l; });
        // AI가 쓴 수정 대본을 적용한 것은 사용자가 고친 것이 아니다 → 배울 자료(learn/)에 들어가지 않게 초안도 같이 바꾼다
        if (p.aiDraft) p.aiDraft.lines = b.finalLines.map(l => String(l).replace(/<[^>]+>/g, "")); } }
    if (Array.isArray(b.covers)) { p.covers = b.covers.map(c => ({ band: String(c.band || ""), l1: String(c.l1 || ""), l2: String(c.l2 || ""), type: c.type || "", why: c.why || "", ...(c.from ? { from: String(c.from) } : {}), ...(c.logo ? { logo: String(c.logo) } : {}) }));
      p.cover = p.covers[Number.isInteger(b.cover) ? b.cover : 0] || p.cover; p.coverFiles = []; }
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
    save(p); return { ok: true, rev: revOf(p) }; },
  "POST /api/rename": b => { const p = load(b.id); p.name = String(b.name).slice(0, 60); save(p); return { ok: true }; },
  "POST /api/delete": b => { mkdirSync(TRASH, { recursive: true }); renameSync(pdir(b.id), path.join(TRASH, b.id + "_" + Date.now())); return { ok: true }; },
  "POST /api/profile": b => { if (!okId(b.id)) throw new Error("프로필 id는 영문·숫자로 적어 주세요"); writeJ(path.join(PROFILES, b.id + ".json"), b); return { ok: true }; },
  "POST /api/analyze": async b => { const p = load(b.id);
    if (b.links) p.links = b.links; if (b.info !== undefined) p.info = b.info;
    if (!p.links.length) throw new Error("레퍼런스 링크를 넣어 주세요");
    p.state = "analyzing"; save(p);
    const { analyze } = await import("./pipeline/analyze.mjs");
    startJob(p.id, "analyze", log => analyze(pdir(p.id), profiles().find(x => x.id == p.profile), log)); return { ok: true }; },
  "POST /api/refan": async b => { const p = load(b.id);
    if (b.links) p.links = b.links; if (b.perf && typeof b.perf == "object") p.perf = { ...(p.perf || {}), ...b.perf };
    if (!p.links.length) throw new Error("레퍼런스 링크를 넣어 주세요"); save(p);
    const { refan } = await import("./pipeline/refan.mjs");
    startJob(p.id, "refan", log => refan(pdir(p.id), log)); return { ok: true }; },
  "POST /api/thumbs": async b => { const p = load(b.id);
    if (Array.isArray(b.covers)) { p.covers = b.covers.filter(c => c && (c.l1 || c.l2)).map(c => ({ band: String(c.band || ""), l1: String(c.l1 || ""), l2: String(c.l2 || ""), type: c.type || "", why: c.why || "", ...(c.from ? { from: String(c.from) } : {}), ...(c.logo ? { logo: String(c.logo) } : {}) })); }
    if (typeof b.bg == "string") p.coverBg = b.bg;
    if (Number.isInteger(b.cover) && p.covers?.[b.cover]) p.cover = p.covers[b.cover]; else if (p.covers?.length && !p.covers.some(c => c.l1 == p.cover?.l1 && c.l2 == p.cover?.l2)) p.cover = p.covers[0];
    save(p);
    const { thumbs } = await import("./pipeline/thumbs.mjs");
    startJob(p.id, "thumbs", log => thumbs(pdir(p.id), profiles().find(x => x.id == p.profile), log)); return { ok: true }; },
  "GET /api/theory": async () => { const { THEORY } = await import("./pipeline/refan.mjs"); return THEORY; },
  "POST /api/render": async b => { const p = load(b.id); guard(b, p);
    if (!(p.plan || []).length) throw new Error("먼저 기획하기로 기획안을 만들어 주세요");
    if (Array.isArray(b.lines)) b.lines.forEach((l, i) => { if (p.plan[i] && l) { p.plan[i].line = l; p.pairs[i][3][1] = l; } });
    p.state = "rendering"; save(p);
    let mod; try { mod = await import("./pipeline/produce.mjs"); } catch (e) { p.state = "planned"; save(p); throw new Error("영상 제작 기능을 불러오지 못했어요: " + e.message); }
    startJob(p.id, "render", async log => { const pr = profiles().find(x => x.id == p.profile);
      // 사용자가 대본을 고쳤으면: 고친 내용을 learn/ 에 남기고, 고친 문장에 맞게 화면을 다시 짠 뒤 제작한다
      { const an = await import("./pipeline/analyze.mjs"); try { if (an.learnEdits(pdir(p.id))) log("고친 대본을 대본 방향 자료에 남김"); } catch {}
        const q0 = load(p.id), cur = (q0.plan || []).map(x => String(x.line).replace(/<[^>]+>/g, "")).join("\n");
        if (q0.stagedFor != null && q0.stagedFor != cur) { try { await an.restage(pdir(p.id), pr, log); } catch (e) { log("화면 다시 짜기 실패(그대로 제작): " + String(e.message || e).slice(-120)); } }
        // 화면 틀(고정판/장면 카드)은 중점 레퍼런스의 디자인에서 정한다. 대본이 바뀌었거나 아직 없으면 다시 정한다
        const q1 = load(p.id); if (q1.layout?.lock !== true && q1.layoutFor != cur) { try { await an.layout(pdir(p.id), log); } catch (e) { log("화면 틀 정하기 실패(그대로 제작): " + String(e.message || e).slice(-120)); } } }
      await mod.produce(pdir(p.id), pr, log);
      const q = load(p.id); if (q.covers?.length) { const { thumbs } = await import("./pipeline/thumbs.mjs"); await thumbs(pdir(p.id), pr, log); } }); return { ok: true }; },
  // 이번 음성이 마음에 안 들 때: 지금 대본의 음성을 전부 버리고 다시는 쓰지 않는다(다음 제작에서 새로 만든다)
  "POST /api/voice-reject": async b => { const p = load(b.id); if (!p) throw new Error("작업 없음"); const { must } = await import("./pipeline/util.mjs");
    const vc = JSON.parse(readFileSync(path.join(ROOT, "voices.json"), "utf8")), pick = (vc.list || []).find(x => x.id == (p.voice || vc.default)) || {};
    const r = await must("python", [path.join(ROOT, "pipeline", "voice_reject.py"), path.join(pdir(p.id), "out", "lines.json"), path.join(ROOT, "voice", "voices", pick.ref || pick.id || "", "ref.wav"), String(p.speed || pick.speed || 1)]);
    return { ok: true, out: String(r.out || "").trim() }; },
  "POST /api/restage": async b => { const p = load(b.id); if (!p) throw new Error("작업 없음");
    startJob(p.id, "restage", async log => { const pr = profiles().find(x => x.id == p.profile); const m = await import("./pipeline/analyze.mjs"); m.learnEdits(pdir(p.id)); await m.restage(pdir(p.id), pr, log); }); return { ok: true }; },
  "POST /api/layout": async b => { const p = load(b.id); if (!p) throw new Error("작업 없음");
    startJob(p.id, "layout", async log => { const m = await import("./pipeline/analyze.mjs"); await m.layout(pdir(p.id), log); }); return { ok: true }; },
  "POST /api/thumb1": async b => { const p = load(b.id); if (!p) throw new Error("작업 없음");
    const { thumbOne } = await import("./pipeline/thumbs.mjs"); return { ok: true, file: await thumbOne(pdir(p.id), profiles().find(x => x.id == p.profile), b.i | 0) }; },
  "POST /api/covers": async b => { const p = load(b.id); if (!p) throw new Error("작업 없음");
    startJob(p.id, "covers", async log => { const pr = profiles().find(x => x.id == p.profile); const m = await import("./pipeline/analyze.mjs"); await m.covers(pdir(p.id), pr, log);
      const { thumbs } = await import("./pipeline/thumbs.mjs"); await thumbs(pdir(p.id), pr, log); }); return { ok: true }; },
  "GET /api/rights": async q => { const lib = await import("./pipeline/assets.mjs"); return { assets: lib.find("", "").filter(a => (a.used || []).includes(q.id)).map(a => ({ id: a.id, file: a.file, kind: a.kind, source: a.source, license: a.license, ok: lib.licensed(a) })) }; },
  "GET /api/assets": async q => { const lib = await import("./pipeline/assets.mjs"); return { assets: lib.find(q.q || "", q.kind || "").slice(0, 60).map(a => ({ ...a, ok: lib.licensed(a) })) }; },
  "POST /api/asset-use": async b => { const lib = await import("./pipeline/assets.mjs"); const p = load(b.id), name = lib.use(b.asset, pdir(p.id), p.id);
    if (!p.sources.includes(name)) p.sources.push(name); save(p); return { name }; },
  "POST /api/capcut": b => ({ capcut: capcut(pdir(b.id), load(b.id)) }),
  "POST /api/duplicate": b => { const p = load(b.id), id = "p" + Date.now().toString(36);
    cpSync(pdir(b.id), pdir(id), { recursive: true, filter: s => !/[\\/]out[\\/](capcut|frames)([\\/]|$)/.test(s) });
    const f = path.join(pdir(id), "project.json"), q = JSON.parse(readFileSync(f, "utf8").split(`/work/${b.id}/`).join(`/work/${id}/`));
    q.id = id; q.name = (p.name + " 복사본").slice(0, 60); q.created = new Date().toISOString().slice(0, 10); writeFileSync(f, JSON.stringify(q, null, 1));
    rmSync(path.join(pdir(id), "job.json"), { force: true }); return { id }; },
};

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".mp4": "video/mp4", ".mov": "video/quicktime", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".srt": "text/plain; charset=utf-8" };
function sendFile(req, res, base, rel) {
  const f = path.normalize(path.join(base, rel));
  if (!f.startsWith(base) || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404).end("not found"); return; }
  const size = statSync(f).size, type = MIME[path.extname(f).toLowerCase()] || "application/octet-stream", m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
  if (m) { const s = m[1] ? +m[1] : 0, e = m[2] ? Math.min(+m[2], size - 1) : size - 1;   // 영상 탐색용 부분 전송
    res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${s}-${e}/${size}`, "Accept-Ranges": "bytes", "Content-Length": e - s + 1 }); createReadStream(f, { start: s, end: e }).pipe(res);
  } else { res.writeHead(200, { "Content-Type": type, "Content-Length": size, "Accept-Ranges": "bytes", "Cache-Control": "no-cache" }); createReadStream(f).pipe(res); }
}
const body = req => new Promise((ok, no) => { let s = ""; req.on("data", d => { s += d; if (s.length > 2e6) req.destroy(); }); req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { no(new Error("요청 형식 오류")); } }); });

http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x"), p = decodeURIComponent(u.pathname);
  const json = (code, v) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(v)); };
  try {
    if (p == "/api/upload" && req.method == "PUT") {       // 소재 파일 올리기
      const P = load(u.searchParams.get("id")), name = path.basename(u.searchParams.get("name") || "file").replace(/[^\w.\-가-힣 ]/g, "_");
      const dir = path.join(pdir(P.id), "src"); mkdirSync(dir, { recursive: true });
      await new Promise((ok, no) => req.pipe(createWriteStream(path.join(dir, name))).on("finish", ok).on("error", no));
      if (!P.sources.includes(name)) P.sources.push(name); save(P); return json(200, { name });
    }
    if (p.startsWith("/api/")) {
      const h = api[`${req.method} ${p}`]; if (!h) return json(404, { error: "없는 기능이에요" });
      return json(200, await h(req.method == "GET" ? Object.fromEntries(u.searchParams) : await body(req)));
    }
    if (p.startsWith("/work/")) return sendFile(req, res, WORK, p.slice(6));
    if (p == "/chars.js") return sendFile(req, res, path.join(ROOT, "pipeline", "scene"), "chars.js");
    if (p.startsWith("/voice/")) return sendFile(req, res, path.join(ROOT, "voice"), p.slice(7));
    if (p.startsWith("/assets/")) return sendFile(req, res, path.join(ROOT, "assets"), p.slice(8));
    if (p.startsWith("/profiles/")) return sendFile(req, res, PROFILES, p.slice(10));
    return sendFile(req, res, WEB, p == "/" ? "index.html" : p.slice(1));
  } catch (e) { json(400, { error: e.message }); }
}).listen(PORT, "127.0.0.1", () => console.log(`http://localhost:${PORT}`));
