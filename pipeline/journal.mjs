// 작업 기록: work/<id>/log.json = {seen, items:[…]}
// 사람이 화면에서 고친 것·부탁한 것, 클로드가 바꾼 것, 제작 단계의 시작과 끝을 시간 순으로 남긴다.
// 클로드는 next(id)로 "마지막으로 본 뒤 사람이 한 일"을 받아 간다. 아직 못 본 사람의 수정은 덮어쓸 수 없다.
import path from "node:path";
import { readJ, writeJ, existsSync } from "./util.mjs";
import { statSync } from "node:fs";

const file = dir => path.join(dir, "log.json");
export const journal = dir => readJ(file(dir), null) || { seen: 0, items: [] };
const put = (dir, J) => { J.items = J.items.slice(-400); writeJ(file(dir), J); };
const plain = s => String(s ?? "").replace(/<[^>]+>/g, "").trim();
const cut = s => plain(s).slice(0, 600);

export function note(dir, x) { const J = journal(dir), n = (J.items.at(-1)?.n || 0) + 1, it = { n, t: Date.now(), ...x }; J.items.push(it); put(dir, J); return it; }
export const seen = dir => { const J = journal(dir); J.seen = Date.now(); put(dir, J); };

// 바뀐 칸을 [칸 이름, 전, 후]로
const cover = c => [c?.band, c?.l1, c?.l2].map(x => x || "").join(" / ");
const vname = id => id && ((readJ(path.join(import.meta.dirname, "..", "voices.json"), {}).list || []).find(v => v.id == id)?.name || id);
export function diff(a, b) { const out = [], add = (k, x, y) => { if (cut(x) != cut(y)) out.push([k, cut(x), cut(y)]); };
  const la = a.plan || [], lb = b.plan || []; for (let i = 0; i < Math.max(la.length, lb.length); i++) add(`대본 ${i + 1}`, la[i]?.line, lb[i]?.line);
  for (const [k, t] of [["title", "제목"], ["caption", "설명"], ["pinned", "고정댓글"], ["info", "사실 메모"], ["profile", "프로필"], ["speed", "말 속도"], ["format", "형식"], ["coverBg", "표지 배경"]]) add(t, a[k], b[k]);
  add("목소리", vname(a.voice), vname(b.voice)); add("레퍼런스", (a.links || []).join("\n"), (b.links || []).join("\n")); add("출처", (a.materials || []).join("\n"), (b.materials || []).join("\n"));
  const ca = a.covers || [], cb = b.covers || []; for (let i = 0; i < Math.max(ca.length, cb.length); i++) add(`표지 ${i + 1}`, cover(ca[i]), cover(cb[i])); add("고른 표지", cover(a.cover), cover(b.cover));
  add("화면 틀", JSON.stringify(a.layout || ""), JSON.stringify(b.layout || "")); add("캐릭터", JSON.stringify(a.cast || ""), JSON.stringify(b.cast || ""));
  add("에이전트 칸", JSON.stringify(a.agent || ""), JSON.stringify(b.agent || "")); add("성과", JSON.stringify(a.perf || ""), JSON.stringify(b.perf || ""));
  const st = p => (p.plan || []).map(x => [x.media?.file, x.media?.place, x.media?.motion, x.speaker, (x.turns || []).map(t => [t.speaker, t.voice, t.expr].join(":")).join(",")].join("|")).join("\n"); add("장면 자료", st(a), st(b));
  return out; }

// 사람이 고쳤는데 클로드가 아직 못 본 칸
export const unseen = dir => { const J = journal(dir); return J.items.filter(x => x.by == "human" && x.t > J.seen); };
export function guardHuman(dir, changes) { const late = unseen(dir).filter(x => x.field), hit = changes.filter(([k, , y]) => late.some(h => h.field == k && h.after != y)).map(c => c[0]);
  if (hit.length) throw new Error(`사람이 방금 고친 칸이에요: ${[...new Set(hit)].join(", ")}. 먼저 GET /api/next 로 고친 내용을 확인하고 그에 맞춰 다시 쓰세요.`); }
// 사람이 글을 이어 치는 동안은 한 줄로 합친다(5분 안, 같은 칸)
export function record(dir, by, changes) { for (const [field, before, after] of changes) { const J = journal(dir), last = J.items.findLast(x => x.field == field);
    if (last && last.by == by && last === J.items.filter(x => x.kind == "edit").at(-1) && Date.now() - last.t < 300000 && !(by == "human" && last.t <= J.seen)) { last.after = after; last.t = Date.now(); if (last.before == after) J.items.splice(J.items.indexOf(last), 1); put(dir, J); }
    else note(dir, { by, kind: "edit", field, before, after }); } }

// 지금 상태와 다음에 할 일
export function next(dir, P, job) { const J = journal(dir), refs = Object.entries(P.vids || {}).filter(([, v]) => v.role == "ref"), out = Object.values(P.vids || {}).find(v => v.role == "out"), ra = Object.keys(P.ra || {}).length, plan = P.plan || [];
  const human = J.items.filter(x => x.by == "human" && x.t > J.seen), open = J.items.filter(x => x.kind == "ask" && !x.done);
  const made = out && path.join(dir, "out", path.basename(out.src)), madeAt = made && existsSync(made) ? statSync(made).mtimeMs : 0;
  const stale = madeAt ? J.items.filter(x => x.kind == "edit" && x.t > madeAt && /^(대본|화면 틀|장면 자료|캐릭터|목소리|말 속도)/.test(x.field)).map(x => x.field) : [];
  const todo = []; const add = (tool, why) => todo.push({ do: tool, why });
  if (job?.state == "running") add("wait", `${job.step} 진행 중: ${job.logs?.at(-1) || ""}`);
  else {
    if (job?.state == "error") add("run " + job.step, "지난번에 멈춤: " + job.error);
    for (const a of open) add("reply", `사람의 부탁 #${a.n}: ${a.text}`);
    if (!(P.links || []).length) add("write links, perf", "레퍼런스가 없음. 중점 1개를 맨 앞에, 관련 여러 개. 조회 10만 이상 우선");
    if (!plain(P.info)) add("write info, materials", "사실 메모가 없음. 출처로 확인한 것만");
    if (!(P.sources || []).some(f => /\.(mp4|mov|jpe?g|png|webp)$/i.test(f))) add("add_file", "사람이 말하는 영상이나 사진이 없음. 표지 배경이 비게 됨");
    if (!(P.sources || []).some(f => /icon|logo|아이콘|로고/i.test(f))) add("add_file", "설명하는 앱·서비스의 아이콘이 없음(바탕 투명)");
    if ((P.links || []).length && !ra) add("run refan", "레퍼런스 정밀 분석");
    else if (ra && !plan.length) add("run analyze", "기획·대본·표지");
    else if (plan.length && !out) add("run render", "대본 확인 뒤 영상 제작");
    else if (stale.length) add("run render", "영상에 아직 반영 안 된 수정: " + [...new Set(stale)].join(", "));
    else if (out) add("look video, check", "영상을 눈으로 검수. 통과하면 export");
  }
  return { id: P.id, name: P.name, state: P.state, job: job ? { step: job.step, state: job.state, last: job.logs?.at(-1), error: job.error || undefined } : null,
    human: human.map(({ n, t, kind, field, before, after, text, page }) => ({ n, at: new Date(t).toLocaleTimeString("ko-KR"), kind, field, before, after, text, page })), requests: open.map(x => ({ n: x.n, text: x.text, page: x.page })), todo,
    have: { links: (P.links || []).length, refs: refs.length, refs_analyzed: ra, info: !!plain(P.info), files: P.sources || [], covers: (P.covers || []).map(cover), video: out ? { file: made, sec: out.dur } : null },
    script: plan.map((p, i) => `${i + 1}. ${plain(p.line)}`), post: { title: P.title || "", caption: P.caption || "", pinned: P.pinned || "" }, unverified: P.unverified || [] }; }
