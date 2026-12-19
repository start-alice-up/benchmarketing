// 영상 받기 · 컷 감지 · 썸네일 · 받아쓰기 · 수치 측정
import { mkdirSync, readdirSync, rmSync, copyFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { run, must, readJ, pad, existsSync } from "./util.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

// 레퍼런스 링크(또는 PC의 영상 파일 경로) → dir/reference.mp4 + 좋아요·댓글 수
export async function fetchRef(link, dir) {
  mkdirSync(dir, { recursive: true });
  const out = path.join(dir, "reference.mp4");
  if (!/^https?:\/\//.test(link)) {            // 파일 경로를 직접 넣은 경우
    if (!existsSync(link)) throw new Error("파일을 찾을 수 없어요: " + link);
    copyFileSync(link, out);
    return { file: out, who: path.basename(link), title: path.basename(link), likes: null, comments: null, views: null, caption: "" };
  }
  for (const f of readdirSync(dir)) if (/^reference\./.test(f)) rmSync(path.join(dir, f));
  const r = await run("yt-dlp", ["--no-playlist", "--no-warnings", "--write-info-json", "-S", "ext:mp4:m4a,res:1080",
    "--merge-output-format", "mp4", "-o", path.join(dir, "reference.%(ext)s"), link], { timeout: 180000 });
  if (r.code !== 0 || !existsSync(out)) {
    const why = (r.err || r.out).trim().split("\n").slice(-1)[0] || "";
    throw new Error(`레퍼런스를 받지 못했어요(${/login|cookie|rate/i.test(why) ? "인스타 로그인 필요" : why.slice(0, 120)}). 영상 파일을 직접 넣어 주세요.`);
  }
  const info = readJ(path.join(dir, "reference.info.json"), {});
  return { file: out, who: "@" + (info.channel || info.uploader_id || info.uploader || "unknown"), title: (info.description || info.title || "").split("\n")[0].slice(0, 60),
    likes: info.like_count ?? null, comments: info.comment_count ?? null, views: info.view_count ?? null, caption: info.description || "" };
}

export async function duration(file) {
  const r = await must("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  return +(+r.out.trim()).toFixed(2);
}

// 장면 전환 감지 → 컷 시작 시각 배열
export async function detectCuts(file, dur, thr = 0.27) {
  const r = await run("ffmpeg", ["-hide_banner", "-i", file, "-vf", `select='gt(scene,${thr})',showinfo`, "-an", "-f", "null", "-"]);
  const ts = [...r.err.matchAll(/pts_time:([\d.]+)/g)].map(m => +m[1]);
  const cuts = [0];
  for (const t of ts) if (t - cuts[cuts.length - 1] >= 0.4 && dur - t >= 0.3) cuts.push(+t.toFixed(2));
  return cuts;
}

// 컷마다 썸네일 01.jpg, 02.jpg …
export async function frames(file, cuts, dur, dir) {
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  for (let i = 0; i < cuts.length; i++) {
    const end = cuts[i + 1] ?? dur, t = cuts[i] + Math.min(0.25, (end - cuts[i]) / 2);
    await must("ffmpeg", ["-y", "-loglevel", "error", "-ss", t.toFixed(2), "-i", file, "-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "4", path.join(dir, pad(i + 1) + ".jpg")]);
  }
}

// 받아쓰기(단어 시각 포함)
export async function transcribe(file, outJson) {
  await must("python", [path.join(here, "transcribe.py"), file, outJson], { timeout: 900000 });
  return readJ(outJson, { text: "", words: [] });
}

// 평균 음량(LUFS)
export async function lufs(file) {
  const r = await run("ffmpeg", ["-hide_banner", "-i", file, "-af", "loudnorm=print_format=json", "-vn", "-f", "null", "-"]);
  const m = r.err.match(/"input_i"\s*:\s*"(-?[\d.]+|-inf)"/);
  return m && m[1] !== "-inf" ? +(+m[1]).toFixed(1) : null;
}

// 단어를 컷에 나눠 담는다
export function cutText(words, cuts) {
  const out = cuts.map(() => []);
  for (const w of words) {
    const mid = (w.s + w.e) / 2; let k = 0;
    for (let i = 0; i < cuts.length; i++) if (mid >= cuts[i]) k = i;
    out[k].push(w.w.trim());
  }
  return out.map(a => a.join(" ").replace(/\s+/g, " ").trim());
}

// 영상 하나 통째로 분석 → 화면이 쓰는 vid 정보 + 수치
export async function analyzeVideo(file, dir, log = () => {}) {
  const dur = await duration(file);
  log("컷 나누는 중…");
  // 촬영 영상은 0.27에서 잘 잡히고, 모션그래픽 릴스는 전환이 약해 기준을 낮춰 다시 본다
  let cuts = [0];
  for (const thr of [0.27, 0.15, 0.08]) { cuts = await detectCuts(file, dur, thr); if (dur / cuts.length <= 3) break; }
  await frames(file, cuts, dur, path.join(dir, "frames"));
  log("받아쓰는 중…");
  const tr = await transcribe(file, path.join(dir, "transcript.json"));
  const chars = tr.text.replace(/[\s.,!?"'“”‘’·…~\-]/g, "").length;
  const span = tr.words.length ? tr.words[tr.words.length - 1].e - tr.words[0].s : 0;
  log("음량 재는 중…");
  return {
    dur, cuts, cut_text: cutText(tr.words, cuts), text: tr.text,
    m: { dur, ncuts: cuts.length, avgCut: +(dur / cuts.length).toFixed(2), chars, cps: span > 1 ? +(chars / span).toFixed(1) : null, lufs: await lufs(file) },
  };
}

// 세로 화면에 맞춰 자르고, 제목판이 얼굴을 가리면 영상을 아래로 내린다(내려서 빈 위쪽은 영상 맨 윗줄을 늘여 채운다).
// head = {top, chin}: 화면 높이를 1로 봤을 때 머리 위·턱 자리. 제목판 아래(610)까지 내리되 턱이 말자막(1236)에 닿지 않게
export function fitBg(head) {
  const fit = "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1", top = +head?.top, chin = +head?.chin;
  if (!(top >= 0 && chin > top && chin <= 1)) return fit;
  const y = Math.round(Math.max(0, Math.min(610 - top * 1920, 1205 - chin * 1920, 640)) / 2) * 2; if (y < 8) return fit;
  return `${fit},split[a][b];[a]crop=1080:8:0:0,scale=12:2:flags=area,scale=1080:${y}:flags=bicubic[t];[b]crop=1080:${1920 - y}:0:0[m];[t][m]vstack`;
}
