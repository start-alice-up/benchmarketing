// 레퍼런스 정밀 분석: 첫 3초를 프레임마다 뽑고, 화면이 바뀌는 시각을 0.01초 단위로 적고,
// 성과 검증 → 후킹·공식·형식·타임라인·디자인·썸네일을 이론에 맞춰 분석한다.
import { mkdirSync, rmSync, readdirSync } from "node:fs";
import path from "node:path";
import { askJSON } from "./ai.mjs";
import { ingest } from "./analyze.mjs";
import { run, must, readJ, writeJ, existsSync } from "./util.mjs";

export const THEORY = {
  formulas: ["숫자의 원칙", "특이한 장면", "유행하는 음악", "유행하는 장면", "박자에 맞추기", "1초의 법칙", "어? 잘못봤나?", "스토리텔링", "감성", "논란거리 제공", "언매칭", "귀여움", "특이한 배경", "표본이론", "가치 깎기", "꼬아주기", "팔로워할 이유", "변화서사"],
  copy: ["상식 파괴", "추상어의 저주(구체화)", "자아 훔쳐내기", "금지·위험", "권위 부여", "마인드리딩", "뭐야 이게?(결론 숨김)"],
  hook3: ["욕망 자극", "사회적 증거", "궁금증 유발"],
  hook16: ["예언자", "검증자", "해결사", "금고털이", "파괴자", "경보원", "권위자", "소속감", "국뽕러", "편가르기", "추락자", "언매칭", "군중몰이", "실시간"],
  formats: ["템플릿형", "비포애프터형", "밈·이벤트형", "정보제공형", "문제해결형", "스토리텔링형", "캡션형"],
  selling: ["고객 후기", "오래된 경력", "수상 내역", "유명인 사용 인증", "협력관계·회사규모", "매스컴 기사 출연", "지인 추천 대다수 유입", "누적 판매 수", "반품 이력 없음", "재구매율", "국가공인·전문기관 인증", "학력·직함", "기부내역", "좋은 원재료 사용", "오프라인 업체(멀리서 찾아옴)", "내 자녀·가족이 사용", "간접증명(경험)"],
};
const numbered = a => a.map((x, i) => `${i + 1}. ${x}`).join(" / ");

// 성과 판정: 조회 1,000 미만이면 따라 할 가치가 낮다고 본다
export function verdict(perf) {
  const v = Number(perf?.views);
  if (!perf || perf.views == null || perf.views === "" || Number.isNaN(v)) return { level: "unknown", text: "조회수 미입력" };
  if (v < 1000) return { level: "low", text: "조회 1,000 미만" };
  if (v >= 1000000) return { level: "hit", text: "100만 이상" };
  if (v >= 100000) return { level: "good", text: "10만 이상" };
  return { level: "mid", text: "10만 미만" };
}

// 첫 3초 전체 프레임 + 화면이 바뀌는 시각(0.01초 단위)
export async function dense(file, dir) {
  const pr = await must("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=r_frame_rate", "-of", "csv=p=0", file]);
  const [a, b] = pr.out.trim().split(/[\/,\s]/).map(Number), fps = +(a / (b || 1)).toFixed(3) || 30;
  const hd = path.join(dir, "hook"); rmSync(hd, { recursive: true, force: true }); mkdirSync(hd, { recursive: true });
  await must("ffmpeg", ["-y", "-loglevel", "error", "-i", file, "-t", "3", "-vf", "scale=270:-2", "-q:v", "5", path.join(hd, "%03d.jpg")]);
  await must("ffmpeg", ["-y", "-loglevel", "error", "-i", file, "-frames:v", "1", "-vf", "scale=540:-2", "-q:v", "3", path.join(dir, "cover.jpg")]);
  // 작은 변화(자막·카드가 뜨는 순간)까지 잡는다
  const r = await run("ffmpeg", ["-hide_banner", "-i", file, "-vf", "select='gt(scene,0.012)',showinfo", "-an", "-f", "null", "-"]);
  const ev = []; for (const m of r.err.matchAll(/pts_time:([\d.]+)/g)) { const t = +(+m[1]).toFixed(2); if (!ev.length || t - ev[ev.length - 1] >= 0.05) ev.push(t); }
  return { fps, hookN: readdirSync(hd).length, events: ev.slice(0, 600) };
}

function prompt(P, k, perf, vd) {
  const V = P.vids[k], A = P.ref_an[k], hookDir = path.join(V.framesDir, "..", "hook").replace(/\\/g, "/");
  const ev3 = (V.events || []).filter(t => t <= 3);
  return `당신은 인스타그램 릴스를 장면 단위로 뜯어보는 분석가입니다. 아래 레퍼런스 한 편을 분석해 정해진 형식으로 답합니다. 추측은 추측이라고 적고, 화면에서 직접 확인한 것만 사실로 씁니다.

## 이론 (번호·이름을 그대로 씁니다)
성공 공식 18: ${numbered(THEORY.formulas)}
핵심 카피 7: ${numbered(THEORY.copy)}
영상 후킹 3유형: ${numbered(THEORY.hook3)}
심화 훅: ${THEORY.hook16.join(" / ")}
영상 형식 7: ${numbered(THEORY.formats)}
셀링포인트 17: ${numbered(THEORY.selling)}
노출 콘텐츠(조회·도달, 넓은 타겟) vs 전환 콘텐츠(문의·구매, 좁은 타겟)

## 레퍼런스
${V.who} · ${V.dur}초 · ${V.cuts.length}컷 · ${V.fps}fps
캡션: ${(V.caption || "").slice(0, 400)}
성과: ${["views:조회", "likes:좋아요", "comments:댓글", "saves:저장", "shares:공유"].map(x => { const [f, n] = x.split(":"); return `${n} ${perf?.[f] ?? "모름"}`; }).join(" · ")} → 판정: ${vd.text}
${vd.level == "low" ? "성과가 낮은 영상입니다. 왜 안 됐는지와 보완점을 verdict.text에 씁니다." : vd.level == "unknown" ? "조회수를 모릅니다. 구조만 분석하고, 성과에 대한 단정은 하지 않습니다." : "성과가 난 영상입니다. 왜 됐는지를 verdict.text에 씁니다."}

### 컷과 받아쓰기
${V.cuts.map((s, i) => `#${i + 1} ${s.toFixed(2)}s | ${A.cut_text[i] || "(말 없음)"}`).join("\n")}

### 화면이 바뀐 시각 (0.01초 단위, 첫 3초)
${ev3.join(", ") || "(없음)"}

### 볼 파일 (Read로 엽니다)
- 첫 3초 전체 프레임: ${hookDir}/001.jpg ~ ${String(V.hookN).padStart(3, "0")}.jpg — n번째 프레임의 시각은 (n-1)/${V.fps}초. 위 "화면이 바뀐 시각"에 해당하는 프레임과 그 앞뒤를 열어 무엇이 나타났는지 확인합니다(최소 8장).
- 표지(첫 화면): ${path.join(V.framesDir, "..", "cover.jpg").replace(/\\/g, "/")}
- 컷 대표 장면: ${V.framesDir.replace(/\\/g, "/")}/01.jpg ~ ${String(V.cuts.length).padStart(2, "0")}.jpg (전부 엽니다)

## 답할 내용
- hook.beats: 첫 3초 동안 화면·소리에 무엇이 언제 나타나는지 시각순으로. t는 0.01초 단위(예: 0.00, 0.47, 1.23).
- hook.formulas: 첫 3초에 쓰인 성공 공식 번호와 구체적인 연출. hook.copy: 쓰인 카피·후킹·심화 훅과 심리 자극 방식.
- formulas: 영상 전체에 쓰인 성공 공식(번호, 어디서 어떻게).
- timeline: 컷 흐름대로 [시작~끝] 내레이션 / 화면 자막 / 장면.
- script: 받아쓰기를 처음부터 끝까지 읽고 적습니다. tone(누구에게 어떤 사이로 말하는지, 문장 길이, 속도감 한두 문장), endings(실제로 쓴 말끝 3~6개, 예: ~거 아셨어요?, ~하시면 돼요), phrases(말을 걸거나 넘어갈 때 쓴 짧은 말 2~5개), points(말한 내용을 순서대로 3~8줄, 사례·비유·이유까지), facts(시청자에게 쓸모 있는 정보: 기능 이름·누르는 순서·숫자·조건. 받아쓰기나 화면에 실제로 나온 것만, 잘못 받아쓴 말은 화면 글자로 바로잡아서).
- design: 글씨체(굵기·크기 느낌·정렬), 자막 방식(위치·줄 수·강조 방법), 배치(화면을 어떻게 나눠 쓰는지), 주요 색(#hex 3~5개), take(가져올 것 3~5개), drop(빼야 할 것 2~4개 — 조잡하거나 읽기 어려운 것).
- thumb: 표지에 적힌 글, 배치, take, drop, 그리고 "표지 = [..] + [..]" 꼴의 공식.

## 출력 형식
{"summary":{"topic":"","category":"","keywords":[""]},"fixed":"계정명·대표 태그",
 "verdict":{"text":"왜 됐는지 / 왜 안 됐는지 2~3문장"},
 "hook":{"sub":"최초 노출 자막","line":"초반 멘트","scene":"장면 분석","beats":[{"t":0.00,"what":""}],"formulas":[{"n":6,"how":""}],"copy":[{"group":"카피|후킹|심화훅","type":"","how":""}]},
 "formulas":[{"n":1,"how":"","at":"#2"}],
 "format":{"types":[4],"goal":"노출|전환","intro":"","mid":"","outro":""},
 "timeline":[{"s":0.00,"e":9.80,"narr":"","sub":"","scene":""}],
 "script":{"tone":"","endings":[""],"phrases":[""],"points":[""],"facts":[""]},
 "selling":[{"n":17,"how":""}],
 "design":{"font":"","caption":"","layout":"","colors":["#000000"],"take":[""],"drop":[""]},
 "thumb":{"text":"","layout":"","take":[""],"drop":[""],"formula":""}}`;
}

const check = j => !j.hook || !Array.isArray(j.hook.beats) ? "hook.beats 필요" : !Array.isArray(j.timeline) || !j.timeline.length ? "timeline 필요" : !j.design || !j.thumb ? "design·thumb 필요" : null;

export async function refan(dir, log) {
  const pf = path.join(dir, "project.json");
  await ingest(dir, log);
  let P = readJ(pf); P.ra ||= {}; P.perf ||= {};
  for (const [k, v] of Object.entries(P.vids || {})) if (v.framesDir) v.framesDir = path.join(dir, "refs", k, "frames");   // 폴더를 옮겨도 사진을 찾게
  for (const k of Object.keys(P.vids).filter(x => P.vids[x].role == "ref")) {
    const V = P.vids[k], rd = path.join(dir, "refs", k), tag = Object.keys(P.vids).length > 1 ? k.toUpperCase() + " " : "";
    log(`레퍼런스 ${tag}첫 3초 프레임 뽑는 중…`);
    Object.assign(V, await dense(path.join(rd, "reference.mp4"), rd));
    V.hook = `/work/${P.id}/refs/${k}/hook`; V.coverRef = `/work/${P.id}/refs/${k}/cover.jpg`;
    P.perf[k] = { views: V.stats?.views ?? "", likes: V.stats?.likes ?? "", comments: V.stats?.comments ?? "", saves: "", shares: "", ...Object.fromEntries(Object.entries(P.perf[k] || {}).filter(([, v]) => v !== "" && v != null)) };
    writeJ(pf, P);
    const vd = verdict(P.perf[k]);
    log(`레퍼런스 ${tag}정밀 분석 중…`);
    const j = await askJSON({ dir, name: "refan_" + k, prompt: prompt(P, k, P.perf[k], vd), check, log });
    P = readJ(pf); P.ra ||= {}; P.ra[k] = { ...j, verdict: { ...vd, ...(j.verdict || {}), level: vd.level, label: vd.text } }; writeJ(pf, P);
  }
}
