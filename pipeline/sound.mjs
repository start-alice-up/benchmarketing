// 배경음·효과음: 레퍼런스의 소리를 재서(audio_ref.py) 보관함의 음악·효과음을 비슷하게 고르고, 목소리 위에 섞는다.
//  - 레퍼런스에 배경음이 있으면 박자(BPM)·밝기가 가장 가까운 곡을 고른다. 없으면 깔지 않는다.
//  - 레퍼런스가 컷이 바뀔 때 소리를 넣었으면(컷의 절반 이상) 장면 전환마다 효과음을 넣는다.
//  - 글자·목록이 뜨는 순간에는 짧은 팝, 큰 숫자에는 알림음. 목소리가 나올 때 배경음은 자동으로 내려간다.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { must, run, readJ, writeJ, existsSync } from "./util.mjs";
// 파일의 평균 크기(dB)
const meanDb = async f => { const r = await run("ffmpeg", ["-v", "info", "-i", f, "-af", "volumedetect", "-f", "null", "-"]); const m = String(r.err || r.stderr || r.out || "").match(/mean_volume:\s*(-?[\d.]+)/); return m ? +m[1] : -20; };
import { list, ASSETS } from "./assets.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.dirname(here);
const qwPy = path.join(root, "tools", "qw", "Scripts", "python.exe");
const tag = (a, k) => { const t = (a.tags || []).find(x => x.startsWith(k + ":")); return t ? t.slice(k.length + 1) : null; };

// 레퍼런스마다 refs/<k>/audio.json 을 만든다(이미 있으면 건너뜀)
export async function measureRefs(dir, log = () => {}) {
  const P = readJ(path.join(dir, "project.json")), out = {};
  for (const [k, V] of Object.entries(P.vids || {})) { if (V.role != "ref") continue;
    const rd = path.join(dir, "refs", k), af = path.join(rd, "audio.json"), src = path.join(rd, "reference.mp4");
    if (!existsSync(af) && existsSync(src) && existsSync(qwPy)) { log(`레퍼런스 ${k.toUpperCase()} 배경음·효과음 재는 중…`);
      const cf = path.join(rd, "cuts.json"); writeJ(cf, V.cuts || []);
      try { await must(qwPy, [path.join(here, "audio_ref.py"), src, path.join(rd, "transcript.json"), cf, af], { timeout: 600000 }); } catch (e) { log("소리 분석 실패: " + String(e.message || e).slice(-120)); } }
    const a = readJ(af, null); if (a) out[k] = a; }
  return out;
}

// 보관함에서 고른다 → { bgm, under, sfx:{transition,pop,tick,ding}, why }
export function pickSound(P, refAudio) {
  const keys = Object.keys(refAudio), main = refAudio[keys[0]], lib = list();
  const music = lib.filter(a => a.kind == "music"), sfx = role => lib.find(a => a.kind == "sfx" && tag(a, "role") == role);
  const withMusic = keys.filter(k => refAudio[k].music);
  const S = { bgm: null, under: 15, sfx: {}, why: [] };
  if (!main) { S.why.push("레퍼런스 소리를 재지 못해 배경음 없이 만듭니다"); return S; }
  if (main.music || withMusic.length >= keys.length / 2) {
    const bpm = main.music ? main.bpm : refAudio[withMusic[0]].bpm, bright = main.bright_hz || 2000;
    const best = music.map(a => [Math.abs((+tag(a, "bpm") || 110) - bpm) + Math.abs((+tag(a, "bright") || 2000) - bright) / 120, a]).sort((x, y) => x[0] - y[0])[0]?.[1];
    if (best) { S.bgm = best.id; S.why.push(`중점 레퍼런스 배경음 ${bpm}BPM·밝기 ${bright}Hz → 가장 가까운 '${tag(best, "title") || best.file}'(${tag(best, "bpm")}BPM)`); }
    // 레퍼런스에서 잰 '말보다 몇 dB 작게'를 따른다(없으면 18dB). 너무 크거나 작지 않게 14~24dB
    const u = keys.map(k => refAudio[k].music_under_voice_db).filter(x => typeof x == "number");
    if (u.length) { S.under = Math.min(16.5, Math.max(12, Math.round(u.sort((a, b) => a - b)[u.length >> 1]))); S.why.push(`배경음 크기: 말보다 ${S.under}dB 작게(레퍼런스 측정값)`); }
  } else S.why.push("중점 레퍼런스에 배경음이 없어 깔지 않습니다");
  const atCuts = keys.map(k => refAudio[k].sfx_at_cuts).filter(x => typeof x == "number");
  if (atCuts.length && atCuts[0] >= 0.5) { S.sfx.transition = sfx("transition")?.id; S.why.push(`레퍼런스가 컷 전환의 ${Math.round(atCuts[0] * 100)}%에서 소리를 넣음 → 장면 전환마다 효과음`); }
  S.sfx.pop = sfx("pop")?.id; S.sfx.tick = sfx("tick")?.id; S.sfx.ding = sfx("ding")?.id;
  return S;
}

const fileOf = id => { const a = list().find(x => x.id == id); return a ? path.join(ASSETS, a.file) : null; };

// 장면 시각에서 효과음 넣을 자리를 뽑는다
export function sfxEvents(scenes, S) {
  const ev = [];
  scenes.forEach((s, i) => {
    if (i > 0 && S.sfx.transition) ev.push({ t: Math.max(0, s.start - 0.12), id: S.sfx.transition, vol: 0.32 });
    if (i == 0 && S.sfx.pop) ev.push({ t: 0.05, id: S.sfx.pop, vol: 0.5 });
    const items = s.data?.items || [];
    if (s.scene == "list" && S.sfx.tick) items.slice(0, 4).forEach((_, k) => ev.push({ t: s.start + 0.3 + k * 0.6, id: S.sfx.tick, vol: 0.4 }));
    if (s.scene == "number" && S.sfx.ding) ev.push({ t: s.start + 0.2, id: S.sfx.ding, vol: 0.3 });
    if ((s.scene == "quote" || s.scene == "date" || s.scene == "compare") && i > 0 && S.sfx.pop) ev.push({ t: s.start + 0.18, id: S.sfx.pop, vol: 0.42 });
  });
  return ev.filter(e => e.id && fileOf(e.id));
}

// voice.wav + 배경음 + 효과음 → mix.wav. 쓴 자료의 id 목록을 돌려준다.
export async function mixSound(out, dur, scenes, S, log = () => {}) {
  const voice = path.join(out, "voice.wav"), mix = path.join(out, "mix.wav"), bgm = S.bgm && fileOf(S.bgm), ev = sfxEvents(scenes, S);
  if (!bgm && !ev.length) return { file: voice, used: [], events: [] };
  log("배경음·효과음 넣는 중…");
  const ins = ["-i", voice], fc = []; let n = 1; const parts = [];
  // 배경음 크기: 목소리 평균보다 under dB 작게 맞춘다(곡마다 원래 크기가 달라서 실제로 재서 맞춤)
  const gain = bgm ? (await meanDb(voice)) - S.under - (await meanDb(bgm)) : 0;
  if (bgm) { ins.push("-stream_loop", "-1", "-i", bgm);
    // 목소리(약 -16dB) 기준으로 under 만큼 작게, 말할 때는 더 눌러 주고(사이드체인), 앞뒤는 부드럽게
    fc.push(`[0:a]asplit=2[v][sc]`, `[${n}:a]atrim=0:${dur},volume=${gain.toFixed(1)}dB,afade=t=in:d=0.4,afade=t=out:st=${Math.max(0, dur - 1.2).toFixed(2)}:d=1.2[b0]`,
      `[b0][sc]sidechaincompress=threshold=0.05:ratio=2.5:attack=20:release=400[b]`); parts.push("[v]", "[b]"); n++; }
  else parts.push("[0:a]");
  ev.forEach((e, k) => { ins.push("-i", fileOf(e.id)); fc.push(`[${n}:a]volume=${e.vol},adelay=${Math.round(e.t * 1000)}:all=1[s${k}]`); parts.push(`[s${k}]`); n++; });
  fc.push(`${parts.join("")}amix=inputs=${parts.length}:normalize=0:duration=first[m]`);
  await must("ffmpeg", ["-y", "-loglevel", "error", ...ins, "-filter_complex", fc.join(";"), "-map", "[m]", "-t", String(dur), "-ar", "48000", mix], { timeout: 300000 });
  return { file: mix, used: [...new Set([S.bgm, ...ev.map(e => e.id)].filter(Boolean))], events: ev.map(e => ({ t: +e.t.toFixed(2), id: e.id })) };
}
