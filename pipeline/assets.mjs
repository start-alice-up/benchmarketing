// 에셋 보관함: 한 번 구한 사진·아이콘·로고·영상을 assets/ 에 모아 두고 다시 쓴다.
// assets/index.json = [{ id, file, kind, tags[], source, license, author, added, used[] }]
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ASSETS = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), "assets");
const IDX = path.join(ASSETS, "index.json");
export const KINDS = ["photo", "video", "icon", "logo", "shape", "music", "sfx"];
// 상업적 이용이 되는 것으로 확인한 출처만 '확인됨'으로 본다
export const OK_LICENSES = ["Unsplash", "Pexels", "Pixabay", "Mixkit", "CC0", "Apache-2.0", "MIT", "ISC", "자체 제작", "자사 자료", "공식 브랜드 자료"];

export const list = () => existsSync(IDX) ? JSON.parse(readFileSync(IDX, "utf8")) : [];
const save = a => { mkdirSync(ASSETS, { recursive: true }); writeFileSync(IDX, JSON.stringify(a, null, 1)); };
const hash = f => createHash("sha1").update(readFileSync(f)).digest("hex").slice(0, 10);
const kindOf = f => /\.(mp4|mov|webm)$/i.test(f) ? "video" : /\.svg$/i.test(f) ? "icon" : "photo";

// 낱말이 태그·파일 이름·출처에 들어 있는 것, 많이 맞는 순
export function find(q, kind) {
  const ws = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
  return list().filter(a => !kind || a.kind == kind).map(a => { const hay = [a.file, a.source, a.author, ...(a.tags || [])].join(" ").toLowerCase();
    return [ws.filter(w => hay.includes(w)).length, a]; }).filter(x => !ws.length || x[0]).sort((x, y) => y[0] - x[0] || (y[1].used || []).length - (x[1].used || []).length).map(x => x[1]);
}

// 파일을 보관함에 넣는다. 같은 내용이 이미 있으면 태그만 합친다.
export function add(file, meta = {}) {
  if (!existsSync(file) || !statSync(file).isFile()) throw new Error("파일이 없어요: " + file);
  const all = list(), id = hash(file), kind = KINDS.includes(meta.kind) ? meta.kind : kindOf(file);
  let a = all.find(x => x.id == id);
  if (!a) { const name = (meta.name || path.basename(file)).replace(/[^\w.\-가-힣]/g, "_"), rel = `${kind}/${id}_${name}`;
    mkdirSync(path.join(ASSETS, kind), { recursive: true }); copyFileSync(file, path.join(ASSETS, rel));
    a = { id, file: rel, kind, tags: [], source: meta.source || "", license: meta.license || "확인 필요", author: meta.author || "", added: new Date().toISOString().slice(0, 10), used: [] }; all.push(a); }
  a.tags = [...new Set([...(a.tags || []), ...(meta.tags || [])])];
  for (const k of ["source", "license", "author", "url"]) if (meta[k]) a[k] = meta[k];
  if (meta.project && !a.used.includes(meta.project)) a.used.push(meta.project);
  save(all); return a;
}

// 보관함의 에셋을 작업 폴더로 가져온다 → 소재 파일 이름을 돌려준다
export function use(id, projectDir, projectId) {
  const all = list(), a = all.find(x => x.id == id); if (!a) throw new Error("없는 에셋이에요: " + id);
  const name = path.basename(a.file).replace(/^[0-9a-f]{10}_/, ""), dir = path.join(projectDir, "src"); mkdirSync(dir, { recursive: true });
  copyFileSync(path.join(ASSETS, a.file), path.join(dir, name));
  if (projectId && !a.used.includes(projectId)) { a.used.push(projectId); save(all); }
  return name;
}

export const licensed = a => OK_LICENSES.includes(a.license);
