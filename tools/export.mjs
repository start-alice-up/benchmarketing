// 완성한 작업을 커밋할 수 있는 가벼운 기록으로 내보낸다: node tools/export.mjs <작업id>
// 영상은 넣지 않는다(대본·표지·게시 글·수치만).
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const id = process.argv[2];
if (!id) { console.error("작업 id를 적어 주세요"); process.exit(1); }
const dir = path.join(root, "work", id);
const P = JSON.parse(readFileSync(path.join(dir, "project.json"), "utf8"));
const plain = s => String(s || "").replace(/<[^>]+>/g, "");
const d0 = new Date(P.ts || Date.now()), day = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, "0")}-${String(d0.getDate()).padStart(2, "0")}`;
const out = path.join(root, "posts", `${day}-${id}`);
mkdirSync(out, { recursive: true });

const ref = Object.values(P.vids || {}).filter(v => v.role == "ref");
const md = [
  `# ${P.name}`, "",
  `- 프로필: ${P.profile || "-"} · 상태: ${P.state} · 날짜: ${day}`,
  ...ref.map(v => `- 레퍼런스: ${v.who} ${v.link} (${v.meta})`), "",
  "## 표지", ...(P.covers || (P.cover ? [P.cover] : [])).map((c, i) => `${i == 0 ? "**" : ""}${[c.band, c.l1, c.l2].filter(Boolean).join(" / ")}${i == 0 ? "**" : ""}${c.type ? ` — ${c.type}` : ""}`), "",
  "## 제목", P.title || "", "",
  "## 대본", ...(P.plan || []).map((p, i) => `${i + 1}. ${plain(p.line)}`), "",
  "## 설명", P.caption || "", "", (P.hashtags || []).join(" "), "",
  "## 고정댓글", P.pinned || "", "",
  P.hook ? `## 후킹\n- 레퍼런스: ${P.hook.ref}\n- 약점: ${P.hook.weak}\n- 우리: ${P.hook.fix}\n` : "",
  P.follow ? `## 팔로우 이유\n${P.follow}\n` : "",
  (P.unverified || []).length ? `## 확인 필요\n${P.unverified.map(x => `- ${x}`).join("\n")}\n` : "",
  P.stats ? `## 수치\n| ${P.stats.cols.join(" | ")} |\n|${P.stats.cols.map(() => "---").join("|")}|\n${P.stats.rows.map(r => `| ${r.map(c => Array.isArray(c) ? c[0] : c).join(" | ")} |`).join("\n")}\n` : "",
].join("\n");
writeFileSync(path.join(out, "post.md"), md);

const keep = {}; for (const k of ["id", "name", "profile", "state", "created", "links", "materials", "info", "hook", "follow", "covers", "cover", "title", "caption", "hashtags", "pinned", "f10", "formula", "plan", "unverified", "stats", "score", "fb"]) if (P[k] !== undefined) keep[k] = P[k];
writeFileSync(path.join(out, "project.json"), JSON.stringify(keep, null, 1));
const cover = path.join(dir, "out", "cover.jpg"); if (existsSync(cover)) copyFileSync(cover, path.join(out, "cover.jpg"));
console.log(out);
