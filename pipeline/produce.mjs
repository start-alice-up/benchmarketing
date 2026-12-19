// 제작하기: 대본 → AI 음성 → 장면 캡처 → MP4 → 숫자 비교 → 셀프 피드백
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { askJSON } from "./ai.mjs";
import { refTable, styleNote } from "./analyze.mjs";
import { duration, fitBg, frames, lufs } from "./media.mjs";
import { must, readJ, writeJ, pad, existsSync, ENV } from "./util.mjs";
import { coverBg, coverScene, coverBoard } from "./thumbs.mjs";
import { measureRefs, pickSound, mixSound } from "./sound.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(import.meta.url)("playwright-core");   // 상위 폴더(benchmarketing)의 node_modules 사용
const FPS = 30, W = 1080, H = 1920; let GAP = 0.24, TURN_GAP = 0.13;   // 파일럿의 말 사이 간격(0.12~0.145초)에 맞춤
// 표시용 태그를 지운 읽을 글. 강조 표시는 그냥 떼고(띄어쓰기를 만들지 않음), 줄바꿈만 띄어쓰기로 바꾼다
const plain = s => String(s).replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/○+/g, " ").replace(/\s+/g, " ").replace(/\s+([.,!?])/g, "$1").trim();
// 한 줄을 문장으로 나눈다(화면의 문장별 화자 선택과 같은 규칙)
// 문장부호로 나누되, 한두 낱말짜리 토막("코다이.")은 앞 문장에 붙인다 — 따로 읽히면 발음이 뭉개진다
// 고정판(P.layout.type == "board"): 항목마다 나오는 시각을 단다. key 낱말을 말하는 순간, 없으면 그 문장이 시작할 때
export function boardData(P, scenes, dir) { const L = P.layout; if (!L) return null;
  if (L.type == "panel") { const last = scenes.at(-1), adLast = last?.scene == "cta", tn = adLast ? last.turns || [] : [], adAt = tn.length > 1 ? Math.max(last.start, tn.at(-2).e - 0.1) : last?.start;
    // 카드는 그 문장을 말하는 동안 떠 있다(key 낱말이 있으면 그 낱말부터)
    const bare = x => String(x || "").replace(/[^0-9A-Za-z가-힣]/g, ""), cards = (L.cards || []).map(c => { const S = scenes[Math.min(scenes.length - 1, Math.max(0, (c.line | 0) - 1))] || {}, W = S.words || [], k = bare(c.key);
      const w = k ? W.find((x, i) => bare(W.slice(i, i + 3).map(y => y.w).join("")).startsWith(k.slice(0, Math.max(2, Math.min(4, k.length))))) : null;
      return { ...c, s: +(w ? w.s : (S.speak?.[0] ?? S.start ?? 0)).toFixed(2), e: +Math.min(S.end ?? 1e9, adLast && S == last ? adAt : 1e9).toFixed(2) }; });
    cards.forEach((c, i) => { const nx = cards[i + 1]; if (nx && nx.s > c.s && nx.s < c.e) c.e = nx.s; });   // 한 문장에 카드가 둘이면 다음 카드가 뜰 때 바꾼다
    // 장면 컷(cuts): 그 문장을 말하는 동안 배경을 다른 영상으로 바꾼다(인물 → 휴대폰 쓰는 손처럼)
    const shots = (L.cuts || []).map(c => { const S = scenes[(c.line | 0) - 1]; return S && { file: c.bg, s: S.start, e: S == last && adLast ? adAt : S.end }; }).filter(Boolean);
    // 카드 줄마다 동그라미가 있고, 그 줄을 말하는 순간 칠해진다. 줄의 낱말을 못 찾으면 카드가 떠 있는 시간을 나눠 쓴다
    cards.forEach(c => { const S = scenes[(c.line | 0) - 1], W = (S?.words || []).filter(w => w.s >= c.s - 0.01 && w.s < c.e), n = (c.rows || []).length; let from = 0;
      c.at = (c.rows || []).map((r, k) => { const toks = String(r).split(/\s+/).map(bare).filter(x => x.length > 1); let hit = -1;
        for (const tk of toks) { const i = W.findIndex((w, j) => j >= from && bare(w.w).startsWith(tk.slice(0, 2))); if (i >= 0 && (hit < 0 || i < hit)) hit = i; }
        if (hit >= 0) from = hit + 1; return +(hit >= 0 ? W[hit].s : c.s + (c.e - c.s) * 0.7 * k / Math.max(1, n)).toFixed(2); });
      c.at.forEach((t, k) => { if (k && t < c.at[k - 1]) c.at[k] = c.at[k - 1] + 0.2; }); });
    const icf = L.icon && path.join(dir, "src", path.basename(L.icon));
    return { ...L, icon: icf && existsSync(icf) ? pathToFileURL(icf).href : null, cards, shots, adLast, adAt }; }
  if (L.type != "board" || !(L.items || []).length) return null;
  const bare = x => String(x || "").replace(/[^0-9A-Za-z가-힣]/g, ""), src = f => { const p = f && path.join(dir, "src", path.basename(f)); return p && existsSync(p) ? pathToFileURL(p).href : null; };
  let prev = 0; const items = L.items.map(it => { const S = scenes[Math.min(scenes.length - 1, Math.max(0, (it.line | 0) - 1))] || {}, W = S.words || [], k = bare(it.key);
    let w = k ? W.find((x, i) => x.s >= prev - 0.01 && bare(W.slice(i, i + 3).map(y => y.w).join("")).startsWith(k.slice(0, Math.max(2, Math.min(4, k.length))))) : null;
    const t = Math.max(prev, w ? w.s : (S.speak?.[0] ?? S.start ?? 0)); prev = t + 0.05; return { text: it.text, t: +t.toFixed(2) }; });
  const last = scenes.at(-1), adLast = last?.scene == "cta", endS = adLast ? scenes.at(-2) : last;
  // 마지막 줄이 "고정댓글 안내 + 팔로우 + 광고"처럼 여러 문장이면 광고 화면은 마지막 문장에서만 나오고, 그 앞 문장 동안은 판과 끝 라벨이 남는다
  const tn = adLast ? last.turns || [] : [], multi = tn.length > 1, adAt = multi ? Math.max(last.start, tn.at(-2).e - 0.1) : last?.start;
  return { ...L, items, icons: (L.icons || []).map(src).filter(Boolean), adLast, adAt, endAt: L.endLabel ? +((multi ? last.speak?.[0] ?? last.start : endS?.speak?.[0] ?? endS?.start ?? 0) + 0.2).toFixed(2) : null }; }
const sentences = s => plain(s).split(/(?<=[.?!])\s+/).filter(Boolean).reduce((a, x) => { if (a.length && x.replace(/[^0-9A-Za-z가-힣]/g, "").length < 6) a[a.length - 1] += " " + x; else a.push(x); return a; }, []);
// 말투: 캐릭터의 기본 말투 + 표정에 따른 변화 → edge-tts 의 속도·높낮이·세기
const STYLES = { normal: [0, 0], bright: [4, 22], calm: [-6, -14], cute: [6, 40], heavy: [-4, -26] };       // [속도 %, 높낮이 Hz]
const MOODS = { neutral: [0, 0, 0], angry: [8, 14, 18], worried: [-6, -8, -8], happy: [4, 18, 6], surprised: [6, 30, 10], smug: [-4, -6, 0] };   // [속도, 높낮이, 세기]
const sign = (n, u) => (n >= 0 ? "+" : "") + Math.round(n) + u;
function delivery(c, expr, baseRate) { const st = STYLES[c?.style] || STYLES.normal, m = MOODS[expr] || MOODS.neutral;
  return { rate: sign((parseInt(baseRate) || 0) + st[0] + m[0], "%"), pitch: sign(st[1] + m[1], "Hz"), volume: sign(m[2], "%") }; }
const countChars = s => plain(s).replace(/[\s.,!?"'“”‘’·…~\-]/g, "").length;
const KEY_SCENES = new Set(["number", "compare"]);
const VOICES = { male: "ko-KR-InJoonNeural", female: "ko-KR-SunHiNeural", third: "ko-KR-HyunsuMultilingualNeural" };
const fileUrl = f => pathToFileURL(f).href;

// 등장 캐릭터: 기획안이 정한 출연진(cast)이 있으면 그것, 없으면 프로필의 기본 캐릭터
function castOf(P, profile, dir) {
  const src = P.cast || {}, out = {}, used = new Set();   // 캐릭터는 기획에서 정했을 때만 나온다
  for (const [k, c] of Object.entries(src).slice(0, 3)) {
    let voice = /Neural$/.test(c.voice || "") ? c.voice : VOICES[c.voice] || VOICES.female;
    if (used.has(voice)) voice = Object.values(VOICES).find(v => !used.has(v)) || voice;   // 목소리가 겹치지 않게
    used.add(voice);
    out[k] = { ...c, voice, url: c.file ? fileUrl(path.join(dir, "src", path.basename(c.file))) : c.img ? fileUrl(path.join(here, "..", "profiles", c.img)) : undefined };
  }
  return out;
}
// 문장에 넣은 사진·영상 준비: 사진은 그대로, 영상은 그 장면 길이만큼 프레임으로 풀어 둔다
async function prepMedia(m, i, s, dir, out) {
  if (!m?.file) return null;
  const f = path.join(dir, "src", path.basename(m.file));
  const base = { place: m.place || "bg", motion: m.place == "logo" ? "none" : m.motion || "zoomin" };
  if (/\.(jpe?g|png|webp|gif|svg)$/i.test(f)) return { ...base, type: "image", url: fileUrl(f) };
  const d = path.join(out, "_media", String(i)); mkdirSync(d, { recursive: true });
  await must("ffmpeg", ["-y", "-loglevel", "error", "-ss", String(m.from || 0), "-i", f, "-t", (s.end - s.start + 0.2).toFixed(2), "-vf", `fps=${FPS},scale=1080:-2`, "-q:v", "3", path.join(d, "%05d.jpg")], { timeout: 300000 });
  const { readdirSync } = await import("node:fs"); const n = readdirSync(d).length;
  if (!n) throw new Error(`영상에서 장면을 뽑지 못했어요: ${m.file}`);
  return { ...base, type: "video", dir: fileUrl(d), n, fps: FPS };
}

export async function produce(dir, profile, log) {
  const pf = path.join(dir, "project.json"), P = readJ(pf), out = path.join(dir, "out");
  if (P.plan.some(p => /○○/.test(p.line))) throw new Error("대본에 ○○(확인 안 된 내용)가 남아 있어요. 수정하기로 채우거나 지운 뒤 다시 눌러 주세요.");
  // 이전 결과 지우기. 완성 영상·표지·컷 그림은 새것이 다 될 때까지 남긴다(제작 중에도 화면에서 보고 내려받을 수 있게)
  const KEEP = /^(result_.*\.mp4|cover.*\.jpg|frames)$/;
  if (existsSync(out)) for (const f of readdirSync(out)) if (!KEEP.test(f)) try { rmSync(path.join(out, f), { recursive: true, force: true, maxRetries: 3 }); } catch { }
  mkdirSync(path.join(out, "tts"), { recursive: true });

  // 1) AI 음성
  log("AI 음성 만드는 중…");
  const lines = P.plan.map(p => plain(p.line)), cast = castOf(P, profile, dir);
  const speakerOf = p => cast[p.speaker] ? p.speaker : null;
  // 읽을 단위 = 문장. 문장마다 화자·표정이 다를 수 있다(묻는 말과 답하는 말을 다른 목소리로)
  const units = [], baseRate = profile?.rate || "+25%";
  P.plan.forEach((p, i) => sentences(p.line).forEach((text, k) => { const tn = p.turns?.[k] || {}, sp = speakerOf({ speaker: tn.speaker ?? p.speaker }), expr = tn.expr || p.expr || "neutral";
    units.push({ line: i, text, speaker: sp, expr, role: tn.voice || p.voice || null, voice: cast[sp]?.voice || profile?.voice, ...delivery(cast[sp], sp ? expr : "neutral", baseRate) }); }));
  writeFileSync(path.join(out, "lines.json"), JSON.stringify(units));
  const edge = () => must("python", [path.join(here, "tts.py"), path.join(out, "lines.json"), path.join(out, "tts"), profile?.voice || "ko-KR-SunHiNeural", profile?.rate || "+25%"], { timeout: 300000 });
  // 음성 엔진: GPT-SoVITS(참조 음성의 목소리·억양을 따라 읽음)가 설치돼 있으면 그것, 아니면 edge-tts. profile.tts = "edge" 로 강제할 수 있다.
  let gsSpeed = 1.1; const root = path.join(here, ".."), gsPy = path.join(root, "tools", "gsv", "Scripts", "python.exe");
  // 구글 음성(Gemini TTS): voices.json 에서 engine 이 google 인 목소리. 대본 전체를 한 번에 읽혀 문장마다 자른다.
  const vcAll = readJ(path.join(root, "voices.json"), { list: [] }); let pick = (vcAll.list || []).find(x => x.id == (P.voice || profile?.voiceId || vcAll.default));
  let made = false;
  if (profile?.tts != "edge" && pick?.engine == "google" && !units.some(u => u.role) && !units.some(u => u.speaker)) {
    log(`목소리: ${pick.name}`);
    try { const r = await must("python", [path.join(here, "tts_google.py"), path.join(out, "lines.json"), path.join(out, "tts"), pick.voice || "Kore", pick.model || "", pick.style || profile?.voiceStyle || ""], { timeout: 900000 }); made = true;
      const used = readJ(path.join(out, "tts", "check.json"), {}); if (used.engine) log(`음성 모델: ${used.engine} · 일치 ${used.score}`); }
    catch (e) { log("구글 음성 실패 → 다른 엔진으로 만듭니다: " + String(e.message || e).slice(-160)); }
  }
  // Qwen3-TTS 음성 복제(Orca-Reels 파일럿과 같은 방식): engine 이 qwen 인 목소리. voice/voices/<이름>/ref.wav + ref.txt
  GAP = 0.24; TURN_GAP = 0.13;
  const qwPy = path.join(root, "tools", "qw", "Scripts", "python.exe"), qdOf = v => v ? path.join(root, "voice", "voices", v.ref || v.id) : ""; let qd = qdOf(pick);
  // 2인 대화: 문장에 역할(host 진행자 / analyst 해설자)이 있으면 voices.json 의 roles 가 가리키는 목소리로 읽는다
  const roles = vcAll.roles || {}, dialog = units.some(u => u.role);
  if (dialog) { pick = (vcAll.list || []).find(x => x.id == roles.analyst) || pick; qd = qdOf(pick);
    for (const u of units) { const d = path.join(root, "voice", "voices", roles[u.role || "analyst"] || ""); if (existsSync(path.join(d, "ref.wav"))) { u.ref = path.join(d, "ref.wav"); u.ref_text = path.join(d, "ref.txt"); } }
    writeFileSync(path.join(out, "lines.json"), JSON.stringify(units)); }
  // 기본 엔진(engine: "qwen1"): 사용자가 고른 08:50 영상의 음성 코드 그대로(tts_qwen_v1.py). 문장마다 한 목소리로 읽고, 문장 사이 쉼은 고정값(GAP·TURN_GAP).
  // 목소리에 flow: true 가 있으면 여러 문장을 이어서 한 번에 읽힌다(tts_flow.py). 쉼은 실제로 쉰 길이(gaps.json)
  if (!made && profile?.tts != "edge" && pick?.engine == "qwen1" && existsSync(qwPy) && existsSync(path.join(qd, "ref.wav"))) {
    log(`목소리: ${pick.name}`);
    try { rmSync(path.join(out, "tts", "gaps.json"), { force: true }); GAP = 0.3; TURN_GAP = 0.16;   // 그때 영상의 문장 사이 쉼
      // 대본·목소리·속도가 그대로면 지난번에 만든 음성을 그대로 쓴다(화면만 고쳐 다시 만들 때 10분을 아낀다). 음성 코드는 건드리지 않는다
      const { createHash } = await import("node:crypto"), { cpSync, readFileSync } = await import("node:fs");
      const key = createHash("sha1").update(readFileSync(path.join(qd, "ref.wav"))).update(String(P.speed || pick.speed || 1) + "|" + units.map(u => u.text).join("\n")).digest("hex").slice(0, 20), kd = path.join(root, "voice", "cache", (pick.flow ? "f1_" : "q1_") + key);
      if (existsSync(path.join(kd, "timings.json"))) { cpSync(kd, path.join(out, "tts"), { recursive: true }); log("지난번 음성 그대로 사용"); }
      else { await must(qwPy, [path.join(here, pick.flow ? "tts_flow.py" : "tts_qwen_v1.py"), path.join(out, "lines.json"), path.join(out, "tts"), path.join(qd, "ref.wav"), path.join(qd, "ref.txt"), String(P.speed || pick.speed || 1)], { timeout: 3000000 }); cpSync(path.join(out, "tts"), kd, { recursive: true }); }
      made = true; }
    catch (e) { log("음성 실패 → 다른 엔진으로 만듭니다: " + String(e.message || e).slice(-160)); }
  }
  // Chatterbox Multilingual V3: engine 이 chatterbox 인 목소리. 후보 2개 중 대본 일치·화자 유사도·높낮이로 고르고, 문장 사이 쉼(gaps.json)은 중점 레퍼런스에서 추정한다
  const cbPy = path.join(root, "tools", "cb", "Scripts", "python.exe");
  if (!made && profile?.tts != "edge" && pick?.engine == "chatterbox" && existsSync(cbPy) && existsSync(path.join(qd, "ref.wav")) && !units.some(u => u.speaker)) {
    log(`목소리: ${pick.name}`);
    const refKey = Object.keys(P.vids || {}).find(k => P.vids[k].role == "ref"), style = refKey ? path.join(dir, "refs", refKey, "reference.mp4") : "";
    const keep = ENV.STYLE_REFERENCE; ENV.STYLE_REFERENCE = existsSync(style) ? style : "";
    try { await must(cbPy, [path.join(here, "tts_chatterbox.py"), path.join(out, "lines.json"), path.join(out, "tts"), path.join(qd, "ref.wav"), path.join(qd, "ref.txt"), String(P.speed || pick.speed || 1)], { timeout: 3000000 }); made = true;
      const ck = readJ(path.join(out, "tts", "check.json"), []), rv = ck.filter(r => r.review).length; if (rv) log(`음성 확인 권장 ${rv}문장`); }
    catch (e) { log("Chatterbox 음성 실패 → 다른 엔진으로 만듭니다: " + String(e.message || e).slice(-160)); }
    finally { if (keep === undefined) delete ENV.STYLE_REFERENCE; else ENV.STYLE_REFERENCE = keep; }
  }
  if (!made && profile?.tts != "edge" && ["qwen", "chatterbox"].includes(pick?.engine) && existsSync(qwPy) && existsSync(path.join(qd, "ref.wav")) && !units.some(u => u.speaker)) {
    log(`목소리: ${pick.name}`);
    try { await must(qwPy, [path.join(here, "tts_qwen.py"), path.join(out, "lines.json"), path.join(out, "tts"), path.join(qd, "ref.wav"), path.join(qd, "ref.txt"), String(P.speed || pick.speed || 1)], { timeout: 3000000 }); made = true; }
    catch (e) { log("Qwen 음성 실패 → 다른 엔진으로 만듭니다: " + String(e.message || e).slice(-160)); }
  }
  if (made) {} else if (profile?.tts != "edge" && existsSync(gsPy) && !cast[units.find(u => u.speaker)?.speaker]) {
    // 참조 음성: voice/ref.wav + voice/ref.txt(직접 녹음). 없으면 기본 목소리로 한 문장을 만들어 참조로 쓴다.
    // 목소리: 작업에서 고른 것 → 프로필 → voices.json 의 기본값. voice/voices/<이름>/ref.wav + ref.txt
    const vc = readJ(path.join(root, "voices.json"), { list: [] }), vid = [P.voice, profile?.voiceId, vc.default, "host"].find(v => v && existsSync(path.join(root, "voice", "voices", v, "ref.wav")));
    const ve = (vc.list || []).find(x => x.id == vid) || {}; gsSpeed = P.speed || ve.speed || profile?.speed || 1.1;
    let ref = path.join(root, "voice", vid ? "voices/" + vid : ".", "ref.wav"), refTxt = path.join(root, "voice", vid ? "voices/" + vid : ".", "ref.txt");
    log(`목소리: ${ve.name || vid || "기본"} · ${gsSpeed}배`);
    if (!existsSync(ref) || !existsSync(refTxt)) {
      const dd = path.join(root, "voice", "_default"); ref = path.join(dd, "ref.wav"); refTxt = path.join(dd, "ref.txt");
      if (!existsSync(ref)) { mkdirSync(dd, { recursive: true }); const say = "기본은 매주 일억 토큰 무료예요. 초대 코드를 넣으면 한 번에 더 받아요.";
        writeFileSync(path.join(dd, "l.json"), JSON.stringify([say])); writeFileSync(refTxt, say);
        await must("python", [path.join(here, "tts.py"), path.join(dd, "l.json"), dd, profile?.voice || "ko-KR-SunHiNeural", "+10%"], { timeout: 120000 });
        await must("ffmpeg", ["-y", "-loglevel", "error", "-i", path.join(dd, "line_00.mp3"), "-ar", "32000", "-ac", "1", ref]); } }
    try { await must(gsPy, [path.join(here, "tts_gs.py"), path.join(out, "lines.json"), path.join(out, "tts"), ref, refTxt, String(gsSpeed), profile?.gsModel || "v5turbo"], { timeout: 900000, env: { ...process.env, PYTHONIOENCODING: "utf-8" } }); }
    catch (e) { log("GPT-SoVITS 실패 → 기본 음성으로 만듭니다: " + String(e.message || e).slice(-200)); await edge(); }
  } else await edge();
  const tim = readJ(path.join(out, "tts", "timings.json"), []);
  // 문장 앞 쉼: 엔진이 gaps.json 을 냈으면 그 값을 쓴다. 화자가 바뀌는 자리는 앞말이 끊기지 않게 최소 0.2초
  const G = made ? readJ(path.join(out, "tts", "gaps.json"), null) : null;
  const gapBefore = u => { if (u >= units.length) return TURN_GAP; const who = x => (dialog ? x?.role || "analyst" : "") + "|" + (x?.speaker || ""), turn = who(units[u]) != who(units[u - 1]); return Math.max(G?.[u] ?? TURN_GAP, turn ? 0.2 : 0); };
  let t = 0.25; const scenes = [];
  for (let i = 0; i < lines.length; i++) {
    const start = +(i ? t - GAP / 2 : 0).toFixed(2), t0 = t, words = [], turns = [];
    for (let u = 0; u < units.length; u++) { if (units[u].line != i) continue; const U = units[u];
      const d = await duration(path.join(out, "tts", `line_${pad(u)}.mp3`));
      let ws = (tim[u] || []).map(w => ({ w: w.w, s: +(t + w.s).toFixed(2), e: +(t + w.e).toFixed(2), ...(U.role == "host" ? { q: 1 } : {}) }));
      if (!ws.length) { const sp = U.text.split(" "); ws = sp.map((w, k) => ({ w, s: +(t + d * k / sp.length).toFixed(2), e: +(t + d * (k + 1) / sp.length).toFixed(2) })); }
      words.push(...ws); U.at = t; turns.push({ s: +t.toFixed(2), e: +(t + d + gapBefore(u + 1)).toFixed(2), speaker: U.speaker, expr: U.expr });
      t += d + gapBefore(u + 1); }
    t += G ? 0.06 : GAP - TURN_GAP;
    scenes.push({ scene: P.plan[i].scene || "quote", data: P.plan[i].data || { big: lines[i] }, speaker: turns[0]?.speaker || null, expr: turns[0]?.expr || "neutral", turns, react: P.plan[i].react || {}, start, speak: [t0, t - GAP], words,
      marks: [...String(P.plan[i].line || "").matchAll(/<mark>(.*?)<\/mark>/g)].map(m => m[1].replace(/<[^>]+>/g, "")) });
  }
  const dur = +(t + 0.6).toFixed(2);
  scenes.forEach((s, i) => s.end = scenes[i + 1]?.start ?? dur);
  // 음성 이어 붙이기(문장 사이 간격 포함)
  const ins = units.flatMap((_, i) => ["-i", path.join(out, "tts", `line_${pad(i)}.mp3`)]);
  const fc = units.map((U, i) => `[${i}:a]adelay=${Math.round(U.at * 1000)}:all=1[a${i}]`).join(";") + ";" + units.map((_, i) => `[a${i}]`).join("") + `amix=inputs=${units.length}:normalize=0,apad=whole_dur=${dur}[m]`;
  await must("ffmpeg", ["-y", "-loglevel", "error", ...ins, "-filter_complex", fc, "-map", "[m]", "-t", String(dur), "-ar", "48000", path.join(out, "voice.wav")]);

  // 배경음·효과음: 레퍼런스 소리를 재서 비슷하게 고른다. 작업에 sound.off 가 있으면 넣지 않고, sound.bgm 을 정해 두었으면 그 곡을 쓴다.
  let audioFile = path.join(out, "voice.wav");
  if (!P.sound?.off) { try {
    const refAudio = await measureRefs(dir, log), S = pickSound(P, refAudio);
    if (P.sound?.bgm) S.bgm = P.sound.bgm == "none" ? null : P.sound.bgm;
    if (P.sound?.sfx === false) S.sfx = {};
    const mx = await mixSound(out, dur, scenes, S, log); audioFile = mx.file;
    P.soundUsed = { ...S, refAudio, events: mx.events, used: mx.used };
    { const lib = await import("./assets.mjs"); for (const id of mx.used) { const a = lib.list().find(x => x.id == id); if (a) try { lib.add(path.join(lib.ASSETS, a.file), { project: P.id }); } catch {} } }
    for (const w of S.why) log(w);
  } catch (e) { log("배경음·효과음 실패 → 목소리만: " + String(e.message || e).slice(-160)); } }

  // 넣은 사진·영상 준비
  // 한 번 쓴 자료는 보관함에 남긴다(출처·라이선스는 이미 적혀 있으면 그대로)
  { const lib = await import("./assets.mjs"); for (const p of P.plan) if (p.media?.file) { const f = path.join(dir, "src", path.basename(p.media.file));
      try { lib.add(f, { project: P.id, tags: [P.name, p.role].filter(Boolean), kind: p.media.place == "logo" ? "logo" : undefined }); } catch {} } }
  for (let i = 0; i < scenes.length; i++) if (P.plan[i].media?.file) { log(`넣은 자료 준비하는 중… ${P.plan[i].media.file}`); scenes[i].media = await prepMedia(P.plan[i].media, i, scenes[i], dir, out); }

  // 2) 장면 캡처
  log(`장면 그리는 중… (${Math.round(dur)}초 · ${scenes.length}장면)`);
  const board = boardData(P, scenes, dir);
  // 고정판 배경: 사람이 말하는 영상 한 개를 프레임으로 풀어 둔다(레퍼런스가 인물 영상일 때)
  if (board && P.layout.bg) { const f = path.join(dir, "src", path.basename(P.layout.bg));
    if (existsSync(f) && /\.(mp4|mov|webm)$/i.test(f)) { log(`배경 영상 준비하는 중… ${P.layout.bg}`); const d = path.join(out, "_media", "board"); mkdirSync(d, { recursive: true });
      await must("ffmpeg", ["-y", "-loglevel", "error", "-i", f, "-vf", `fps=${FPS},` + (P.layout.type == "panel" ? fitBg(P.layout.heads?.[path.basename(f)]) : fitBg()), "-q:v", "3", path.join(d, "%05d.jpg")], { timeout: 600000 });
      const n = readdirSync(d).length; if (n) { board.bg = { dir: fileUrl(d), n, fps: FPS }; board.person = true; }
      const clips = {}; for (const sh of board.shots || []) { const g = path.join(dir, "src", path.basename(sh.file || "")); if (!existsSync(g) || !/\.(mp4|mov|webm)$/i.test(g)) continue;
        if (!clips[g]) { const gd = path.join(out, "_media", "cut" + Object.keys(clips).length); mkdirSync(gd, { recursive: true }); log(`배경 영상 준비하는 중… ${path.basename(g)}`);
          await must("ffmpeg", ["-y", "-loglevel", "error", "-i", g, "-vf", `fps=${FPS},` + fitBg(P.layout.heads?.[path.basename(g)]), "-q:v", "3", path.join(gd, "%05d.jpg")], { timeout: 600000 });
          clips[g] = { dir: fileUrl(gd), n: readdirSync(gd).length, fps: FPS, t: 0 }; }
        sh.clip = { ...clips[g], from: clips[g].t }; clips[g].t += sh.e - sh.s; }   // 같은 영상을 또 쓰면 지난번에 멈춘 곳부터
    } }
  const data = { board, who: profile?.handle || profile?.name || "", disclaimer: profile?.disclaimer || "", theme: profile?.theme, dur, scenes, chars: cast };
  const fdir = path.join(out, "_frames"); mkdirSync(fdir, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(path.join(here, "scene", "scene.html")).href);
    await page.evaluate(() => document.fonts.ready);
    const shot = async (tt, f) => { await page.evaluate(x => window.seek(x), tt); await page.screenshot({ path: f, clip: { x: 0, y: 0, width: W, height: H }, type: "jpeg", quality: 92 }); };
    if (P.cover) { await page.evaluate(d => window.setup(d), { ...data, board: coverBoard(P, dir, P.cover), cover: true, dur: 1, scenes: [coverScene(P.cover, await coverBg(P, dir))] });
      await shot(0.5, path.join(out, "cover.jpg")); P.coverFile = `/work/${P.id}/out/cover.jpg`; }
    await page.evaluate(d => window.setup(d), data);
    const n = Math.round(dur * FPS);
    for (let i = 0; i < n; i++) { await shot(i / FPS, path.join(fdir, `f${String(i).padStart(5, "0")}.jpg`)); if (i % 150 == 149) log(`장면 그리는 중… ${Math.round(i / n * 100)}%`); }
  } finally { await browser.close(); }

  // 3) 합치기 + 음량 -14 LUFS
  log("영상으로 합치는 중…");
  const mp4name = `result_${Date.now().toString(36)}.mp4`, mp4 = path.join(out, mp4name);
  await must("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", path.join(fdir, "f%05d.jpg"), "-i", audioFile,
    "-af", "loudnorm=I=-14:TP=-1.5:LRA=11", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-shortest", "-movflags", "+faststart", mp4], { timeout: 600000 });
  rmSync(fdir, { recursive: true, force: true }); rmSync(path.join(out, "_media"), { recursive: true, force: true });
  const cuts = scenes.map(s => s.start);
  await frames(mp4, cuts, dur, path.join(out, "frames"));
  // 자막 파일도 같이
  const ts = x => { const ms = Math.round(x * 1000); return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, "0")}`; };
  writeFileSync(path.join(out, "subtitles.srt"), scenes.map((s, i) => `${i + 1}\n${ts(s.speak[0])} --> ${ts(s.speak[1])}\n${lines[i]}\n`).join("\n"));

  // 4) 숫자 비교
  log("숫자 비교하는 중…");
  const chars = lines.reduce((a, l) => a + countChars(l), 0), spoken = scenes.reduce((a, s) => a + s.speak[1] - s.speak[0], 0);
  const firstKey = scenes.find(s => KEY_SCENES.has(s.scene)), keyDur = scenes.filter(s => KEY_SCENES.has(s.scene)).reduce((a, s) => a + s.end - s.start, 0);
  const M = { dur, ncuts: scenes.length, avgCut: +(dur / scenes.length).toFixed(2), chars, cps: +(chars / spoken).toFixed(1), lufs: await lufs(mp4), firstKey: firstKey ? firstKey.start : null, keyShare: Math.round(keyDur / dur * 100) };
  const refs = Object.keys(P.vids).filter(k => P.vids[k].role == "ref");
  for (const k of refs) { const V = P.vids[k], st = P.ref_an[k].scene_types || [], isKey = s => s && (s == P.keyScene || s.includes(P.keyScene) || P.keyScene.includes(s));
    const idx = st.findIndex(isKey); let kd = 0; st.forEach((s, i) => { if (isKey(s)) kd += (V.cuts[i + 1] ?? V.dur) - V.cuts[i]; });
    Object.assign(P.metrics[k], { firstKey: idx >= 0 ? V.cuts[idx] : null, keyShare: st.length ? Math.round(kd / V.dur * 100) : null }); }
  P.metrics.o = M;
  const R = P.metrics[refs[0]], f = (v, u, d = 1) => v == null ? "—" : (+v).toFixed(d) + u;
  const flag = (v, r, tol, lowBad = false) => v == null || r == null ? null : Math.abs(v - r) <= tol * Math.abs(r || 1) ? "good" : (lowBad ? v < r : true) ? "warn" : null;
  const row = (name, get, u, d, tol, lowBad) => [name, ...refs.map(k => f(get(P.metrics[k]), u, d)), (() => { const v = get(M), fl = tol ? flag(v, get(R), tol, lowBad) : null; return fl ? [f(v, u, d), fl] : f(v, u, d); })()];
  P.stats = { cols: [...refs.map(k => P.vids[k].badge), "완성 릴스"], rows: [
    row("길이", m => m.dur, "초", 1, 0.25), row("평균 컷 길이", m => m.avgCut, "초", 2, 0.3), row("말 속도", m => m.cps, "자/초", 1, 0.15),
    row("대본 글자 수", m => m.chars, "자", 0), row(`첫 ${P.keyScene}`, m => m.firstKey, "초", 1), row(`${P.keyScene} 비중`, m => m.keyShare, "%", 0, 0.3, true),
    ["평균 음량", ...refs.map(k => f(P.metrics[k].lufs, " LUFS")), M.lufs != null && Math.abs(M.lufs + 14) <= 1.5 ? [f(M.lufs, " LUFS"), "good"] : [f(M.lufs, " LUFS"), "warn"]] ] };
  P.vids.o = { role: "out", badge: "완성 릴스", who: profile?.name || "우리 릴스", src: `/work/${P.id}/out/${mp4name}`, frames: `/work/${P.id}/out/frames`, dur, cuts };
  P.timeline = scenes.map((s, i) => ({ start: s.start, end: s.end, scene: s.scene, line: lines[i] }));
  P.pairs.forEach((p, i) => { p[3][0] = `${scenes[i].start.toFixed(1)}–${scenes[i].end.toFixed(1)}s`; p[3][2] = [i + 1]; });
  P.state = "done"; P.fb = null; writeJ(pf, P);
  for (const f of readdirSync(out)) if (/^result_.*\.mp4$/.test(f) && f != mp4name) try { rmSync(path.join(out, f), { force: true }); } catch { }   // 새 영상이 등록된 뒤에 옛 영상을 지운다(재생 중이면 남는다)

  // 5) 셀프 피드백
  log("셀프 피드백 쓰는 중…");
  const j = await askJSON({ dir, name: "feedback", log, check: x => !Array.isArray(x.fb) || x.fb.length < 3 ? "fb 항목이 3개 이상이어야 함" : x.fb.some(b => !["ok", "mid", "no"].includes(b.grade)) ? "grade는 ok|mid|no" : null,
    prompt: `완성한 릴스를 레퍼런스와 비교해 셀프 피드백을 씁니다. 급한 순서(no → mid → ok)로 6~9개.

## 레퍼런스
${refTable(P)}

## 완성 릴스 (${dur}초 · ${scenes.length}장면)
${scenes.map((s, i) => `#${i + 1} ${s.start.toFixed(1)}s [${s.scene}${s.speaker ? " · " + (cast[s.speaker].name || s.speaker) : ""}${s.media ? " · " + s.media.type + " " + s.media.place : ""}] ${lines[i]}`).join("\n")}

## 숫자 비교
${P.stats.rows.map(r => r.map(c => Array.isArray(c) ? c[0] : c).join(" | ")).join("\n")}  (열: 항목 | ${P.stats.cols.join(" | ")})

## 확인이 필요하다고 표시된 것
${(P.unverified || []).join("\n") || "(없음)"}

## 내 계정 규칙
${(profile?.rules || []).join(" / ") || "(없음)"}
${styleNote()}
수정 대본(final.lines)은 위 "대본 방향"을 지킵니다 — 사용자가 뺀 단서·경고·출처 문장을 되살리지 않고, 사용자가 직접 고친 문장의 전개와 말투는 그대로 두고 길이·리듬만 다듬습니다. 지금 대본과 문장 수를 같게 하고, 평소에 안 쓰는 말투("댓글에 놓을게요", "~랍니다", "~을 만나 보세요", 문어체·번역 투)를 쓰지 않습니다. 소리 내어 읽어 어색하면 더 흔한 말로 바꿉니다.

## 출력 형식
{"fb":[{"grade":"no|mid|ok","title":"한 줄 제목","ref":{"v":"${refs[0]}","text":"레퍼런스는 어떻게 했는지","cuts":[1]},"out":{"text":"완성 릴스는 어떤지","cuts":[1]},"fix":"고칠 것(ok면 '그대로 두세요' + 이유)"}],
 "note":"올리기 전에 꼭 확인할 사실 한두 문장",
 "final":{"meta":"약 n자 · 예상 길이 · 무엇을 줄였는지","lines":["레퍼런스 리듬에 맞춘 수정 대본 문장", "…"]}}
사실 메모에 없는 내용은 수정 대본에도 넣지 않습니다. 사실 메모: ${P.info}` });
  const P2 = readJ(pf);
  P2.fb = j.fb.map(b => [b.grade, b.title, [b.ref?.v || refs[0], b.ref?.text || "—", b.ref?.cuts || []], ["o", b.out?.text || "—", b.out?.cuts || []], b.fix || ""]);
  P2.score = ["ok", "mid", "no"].map(g => j.fb.filter(b => b.grade == g).length);
  P2.note = j.note || ""; P2.final = j.final || null;
  writeJ(pf, P2);
}
