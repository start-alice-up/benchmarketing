// 썸네일(표지) 후보를 전부 그려 out/cover_0.jpg … 로 저장한다
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readJ, writeJ, existsSync } from "./util.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(import.meta.url)("playwright-core");

// 표지 배경: 고른 파일 → 없으면 대본에서 처음 쓰인 배경 사진
export function coverBg(P, dir) {
  const name = P.coverBg || (P.plan || []).map(p => p.media).find(m => m?.file && m.place == "bg" && /\.(jpe?g|png|webp)$/i.test(m.file))?.file;
  if (name == "none") return null;
  // 대본에 배경 사진이 없어도 넣은 사진이 있으면 표지에는 쓴다(글자만 있는 표지는 피드에서 묻힌다)
  if (!name) { const ph = (P.sources || []).find(f => /\.(jpe?g|png|webp)$/i.test(f)); if (!ph) return null; const pf = path.join(dir, "src", ph); return existsSync(pf) ? { type: "image", url: pathToFileURL(pf).href, place: "bg", motion: "none" } : null; }
  const f = path.join(dir, "src", path.basename(name));
  return existsSync(f) ? { type: "image", url: pathToFileURL(f).href, place: "bg", motion: "none" } : null;
}
export const coverScene = (c, media, logo) => ({ scene: "hook", start: 0, end: 1, data: { label: c.band, big: c.l1, sub: c.l2, logo }, words: [], media });
const logoUrl = (c, dir) => { const f = c.logo && path.join(dir, "src", path.basename(c.logo)); return f && existsSync(f) ? pathToFileURL(f).href : null; };

export async function thumbs(dir, profile, log = () => {}) {
  const pf = path.join(dir, "project.json"), P = readJ(pf), out = path.join(dir, "out"); mkdirSync(out, { recursive: true });
  const list = P.covers?.length ? P.covers : P.cover ? [P.cover] : [];
  if (!list.length) throw new Error("표지 문구가 없어요. 먼저 기획을 만들어 주세요.");
  const media = coverBg(P, dir), ts = Date.now().toString(36);
  log("썸네일 그리는 중…");
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(path.join(here, "scene", "scene.html")).href);
    await page.evaluate(() => document.fonts.ready);
    P.coverFiles = [];
    for (let i = 0; i < list.length; i++) {
      await page.evaluate(d => window.setup(d), { theme: profile?.theme, cover: true, dur: 1, scenes: [coverScene(list[i], media, logoUrl(list[i], dir))], chars: {} });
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
