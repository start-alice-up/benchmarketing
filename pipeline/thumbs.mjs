// 썸네일(표지) 후보를 전부 그려 out/cover_0.jpg … 로 저장한다
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { must, readJ, writeJ, existsSync } from "./util.mjs";
import { fitBg } from "./media.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(import.meta.url)("playwright-core");

// 표지 배경: 고른 파일 → 없으면 대본에서 처음 쓰인 배경 사진
export async function coverBg(P, dir) {
  const name = P.coverBg || (P.plan || []).map(p => p.media).find(m => m?.file && m.place == "bg" && /\.(jpe?g|png|webp)$/i.test(m.file))?.file;
  if (name == "none") return null;
  // 제목판인데 표지 사진을 따로 안 골랐으면 배경 인물 영상의 한 장면을 쓴다(눈 뜬 장면 고르기: layout.coverAt 초)
  const L = P.layout, bv = L?.type == "panel" && !P.coverBg && L.bg && path.join(dir, "src", path.basename(L.bg));
  if (bv && existsSync(bv)) { const cf = path.join(dir, "out", "cover_bg.jpg"); mkdirSync(path.dirname(cf), { recursive: true });
    await must("ffmpeg", ["-y", "-loglevel", "error", "-ss", String(+L.coverAt || 1), "-i", bv, "-frames:v", "1", "-vf", fitBg(L.heads?.[path.basename(bv)]), "-q:v", "2", cf]);
    return { type: "image", url: pathToFileURL(cf).href + "?" + Date.now(), place: "bg", motion: "none" }; }
  // 대본에 배경 사진이 없어도 넣은 사진이 있으면 표지에는 쓴다(글자만 있는 표지는 피드에서 묻힌다)
  if (!name) { const ph = (P.sources || []).find(f => /\.(jpe?g|png|webp)$/i.test(f)); if (!ph) return null; const pf = path.join(dir, "src", ph); return existsSync(pf) ? { type: "image", url: pathToFileURL(pf).href, place: "bg", motion: "none" } : null; }
  const f = path.join(dir, "src", path.basename(name));
  return existsSync(f) ? { type: "image", url: pathToFileURL(f).href, place: "bg", motion: "none" } : null;
}
// 고정판 레이아웃이면 표지도 같은 판으로: 띠 = 윗줄 작은 글, l1 = 제목(노랑), l2 = 강조(빨강) 둘째 줄, 번호 목록은 비워 둔다(무엇이 채워질지 궁금하게)
export function coverBoard(P, dir, c) { const L = P.layout; if (!L || !c) return null;
  if (L.type == "panel") return { ...L, icon: (x => x && existsSync(x) ? pathToFileURL(x).href : null)(L.icon && path.join(dir, "src", path.basename(L.icon))), title: c.l1 || L.title, title2: c.l2 || "", cards: [], bg: null, person: !!L.bg };
  if (L.type != "board") return null;
  const src = f => { const p = f && path.join(dir, "src", path.basename(f)); return p && existsSync(p) ? pathToFileURL(p).href : null; };
  return { ...L, kicker: c.band || "", title: (c.l1 || "") + (c.l2 ? `\n<mark>${c.l2}</mark>` : ""), icons: [c.logo, ...(L.icons || [])].filter((x, i, a) => x && a.indexOf(x) == i).map(src).filter(Boolean), items: (L.items || []).map(x => ({ text: x.text, t: 1e9 })), endLabel: null, bg: null, person: !!L.bg }; }
export const coverScene = (c, media, logo) => ({ scene: "hook", start: 0, end: 1, data: { label: c.band, big: c.l1, sub: c.l2, logo }, words: [], media });
const logoUrl = (c, dir) => { const f = c.logo && path.join(dir, "src", path.basename(c.logo)); return f && existsSync(f) ? pathToFileURL(f).href : null; };

// 표지 하나만 바로 그린다(썸네일 화면에서 글자를 고친 즉시 실제 이미지로 보고 내려받기)
export async function thumbOne(dir, profile, i) {
  const pf = path.join(dir, "project.json"), P = readJ(pf), out = path.join(dir, "out"); mkdirSync(out, { recursive: true });
  const c = (P.covers || [])[i]; if (!c) throw new Error("표지 없음");
  const name = `cover_${i}_${Date.now().toString(36)}.jpg`;
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(path.join(here, "scene", "scene.html")).href);
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(d => window.setup(d), { theme: profile?.theme, board: coverBoard(P, dir, c), cover: true, dur: 1, scenes: [coverScene(c, await coverBg(P, dir), logoUrl(c, dir))], chars: {} });
    await page.evaluate(() => window.seek(0.5));
    await page.screenshot({ path: path.join(out, name), clip: { x: 0, y: 0, width: 1080, height: 1920 }, type: "jpeg", quality: 92 });
  } finally { await browser.close(); }
  const Q = readJ(pf); Q.coverFiles = Q.coverFiles || []; Q.coverFiles[i] = `/work/${Q.id}/out/${name}`;
  if (Q.covers?.[i]?.l1 == Q.cover?.l1 && Q.covers?.[i]?.l2 == Q.cover?.l2) Q.coverFile = Q.coverFiles[i];
  writeJ(pf, Q); return Q.coverFiles[i];
}

export async function thumbs(dir, profile, log = () => {}) {
  const pf = path.join(dir, "project.json"), P = readJ(pf), out = path.join(dir, "out"); mkdirSync(out, { recursive: true });
  const list = P.covers?.length ? P.covers : P.cover ? [P.cover] : [];
  if (!list.length) throw new Error("표지 문구가 없어요. 먼저 기획을 만들어 주세요.");
  const media = await coverBg(P, dir), ts = Date.now().toString(36);
  log("썸네일 그리는 중…");
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(path.join(here, "scene", "scene.html")).href);
    await page.evaluate(() => document.fonts.ready);
    P.coverFiles = [];
    for (let i = 0; i < list.length; i++) {
      await page.evaluate(d => window.setup(d), { theme: profile?.theme, board: coverBoard(P, dir, list[i]), cover: true, dur: 1, scenes: [coverScene(list[i], media, logoUrl(list[i], dir))], chars: {} });
      await page.evaluate(() => window.seek(0.5));
      const name = `cover_${i}_${ts}.jpg`;
      await page.screenshot({ path: path.join(out, name), clip: { x: 0, y: 0, width: 1080, height: 1920 }, type: "jpeg", quality: 92 });
      P.coverFiles.push(`/work/${P.id}/out/${name}`);
    }
  } finally { await browser.close(); }
  const cur = Math.max(0, list.findIndex(c => c.l1 == P.cover?.l1 && c.l2 == P.cover?.l2));
  P.coverFile = P.coverFiles[cur];
  writeJ(pf, P);
}
