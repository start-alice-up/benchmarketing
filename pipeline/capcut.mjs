// 캡컷 프로젝트로 받기: 이 PC 캡컷의 기존 초안 하나를 틀로 복사해, 완성 영상을 장면(컷)마다 잘라 놓은 초안을 만든다.
// 초안은 work/<id>/out/capcut/<이름>/ 에 만들고, 캡컷 초안 폴더에도 복사한다. 자막은 같은 폴더의 subtitles.srt (캡컷: 텍스트 → 자막 가져오기).
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const uid = () => randomUUID().toUpperCase();
const readJ = f => JSON.parse(readFileSync(f, "utf8"));
const US = 1e6;

export function draftsRoot() {
  const r = path.join(process.env.LOCALAPPDATA || "", "CapCut", "User Data", "Projects", "com.lveditor.draft");
  return existsSync(r) ? r : null;
}
function template(root) {
  for (const d of readdirSync(root, { withFileTypes: true })) { if (!d.isDirectory() || d.name.startsWith(".")) continue;
    const f = path.join(root, d.name, "draft_content.json");
    try { const j = readJ(f); if (j.materials?.videos?.length && j.tracks?.some(t => t.type == "video" && t.segments.length)) return path.join(root, d.name); } catch { }
  }
  return null;
}

export function capcut(dir, P) {
  const root = draftsRoot(); if (!root) throw new Error("캡컷이 설치돼 있지 않습니다");
  const tpl = template(root); if (!tpl) throw new Error("캡컷에서 아무 영상이나 넣은 프로젝트를 하나 만들어 두면 그 틀로 내보냅니다");
  const o = Object.values(P.vids || {}).find(v => v.role == "out"); if (!o) throw new Error("완성 영상 없음");
  const mp4 = path.join(dir, "out", path.basename(o.src.split("?")[0])); if (!existsSync(mp4)) throw new Error("완성 영상 파일 없음");
  const name = ("Reel " + (P.name || P.id)).replace(/[\\/:*?"<>|]/g, " ").trim().slice(0, 50);
  const dst = path.join(dir, "out", "capcut", name);
  rmSync(dst, { recursive: true, force: true }); mkdirSync(path.dirname(dst), { recursive: true });
  cpSync(tpl, dst, { recursive: true });
  const media = path.join(dst, "media"); mkdirSync(media, { recursive: true });
  copyFileSync(mp4, path.join(media, "reel.mp4"));
  const srt = path.join(dir, "out", "subtitles.srt"); if (existsSync(srt)) copyFileSync(srt, path.join(media, "subtitles.srt"));

  const live = path.join(root, name), fwd = p => p.replace(/\\/g, "/");
  const D = readJ(path.join(dst, "draft_content.json")), total = Math.round(o.dur * US);
  const vt = D.tracks.find(t => t.type == "video"), seg0 = vt.segments[0], mat = D.materials.videos.find(m => m.id == seg0.material_id);
  Object.assign(mat, { id: uid(), path: fwd(path.join(live, "media", "reel.mp4")), duration: total, width: 1080, height: 1920, has_audio: true, material_name: "reel.mp4" });
  D.materials.videos = [mat];
  // 조각마다 딸린 소재(속도·캔버스 등)를 따로 복제한다
  const pools = Object.entries(D.materials).filter(([, v]) => Array.isArray(v));
  const find = id => { for (const [k, v] of pools) { const m = v.find(x => x.id == id); if (m) return [k, m]; } return null; };
  const base = seg0.extra_material_refs.map(find).filter(Boolean);
  for (const [k] of base) D.materials[k] = D.materials[k].filter(m => !seg0.extra_material_refs.includes(m.id));
  const cuts = [...new Set([0, ...(o.cuts || [])].map(c => Math.round(c * US)))].filter(c => c < total - 100000).sort((a, b) => a - b);
  vt.segments = cuts.map((s, i) => { const d = (cuts[i + 1] ?? total) - s, refs = base.map(([k, m]) => { const c = { ...structuredClone(m), id: uid() }; D.materials[k].push(c); return c.id; });
    return { ...structuredClone(seg0), id: uid(), material_id: mat.id, extra_material_refs: refs, source_timerange: { start: s, duration: d }, target_timerange: { start: s, duration: d } }; });
  D.tracks = [vt]; D.id = uid(); D.duration = total; D.name = name;
  D.canvas_config = { ...D.canvas_config, ratio: "9:16", width: 1080, height: 1920 };
  const body = JSON.stringify(D);
  writeFileSync(path.join(dst, "draft_content.json"), body); writeFileSync(path.join(dst, "draft_content.json.bak"), body);
  // 타임라인 폴더(새 버전)도 같은 내용으로
  const tl = path.join(dst, "Timelines");
  if (existsSync(path.join(tl, "project.json"))) { const pj = readJ(path.join(tl, "project.json")), old = pj.main_timeline_id;
    if (existsSync(path.join(tl, old))) { cpSync(path.join(tl, old), path.join(tl, D.id), { recursive: true }); rmSync(path.join(tl, old), { recursive: true, force: true });
      writeFileSync(path.join(tl, D.id, "draft_content.json"), body); writeFileSync(path.join(tl, D.id, "draft_content.json.bak"), body); }
    pj.id = uid(); pj.main_timeline_id = D.id; pj.timelines = [{ ...pj.timelines[0], id: D.id }];
    writeFileSync(path.join(tl, "project.json"), JSON.stringify(pj)); writeFileSync(path.join(tl, "project.json.bak"), JSON.stringify(pj)); }
  const mf = path.join(dst, "draft_meta_info.json");
  if (existsSync(mf)) { const m = readJ(mf), now = Date.now() * 1000;
    Object.assign(m, { draft_fold_path: fwd(live), draft_id: uid(), draft_name: name, tm_draft_create: now, tm_draft_modified: now, tm_duration: total, draft_materials: (m.draft_materials || []).map(x => ({ ...x, value: [] })) });
    writeFileSync(mf, JSON.stringify(m)); }
  const cover = path.join(dir, "out", "cover.jpg"); if (existsSync(cover)) copyFileSync(cover, path.join(dst, "draft_cover.jpg"));
  let placed = false;
  try { rmSync(live, { recursive: true, force: true }); cpSync(dst, live, { recursive: true }); placed = true; } catch { }
  return { name, folder: dst, placed, cuts: cuts.length };
}
