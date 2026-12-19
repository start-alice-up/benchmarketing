// 기획하기: 레퍼런스 받기 → 컷·받아쓰기·수치 → AI가 성공 공식 10 + 기획안
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync, mkdirSync } from "node:fs";
import { fetchRef, analyzeVideo, duration } from "./media.mjs";
import { askJSON } from "./ai.mjs";
import { must, readJ, writeJ, pad, existsSync } from "./util.mjs";

const KEYS = "abcdefgh";
const n = v => (v == null ? null : Number(v).toLocaleString("ko-KR"));
const tm = (a, b) => `${a.toFixed(1)}–${b.toFixed(1)}s`;

export function refTable(P) {
  return Object.entries(P.vids).filter(([, v]) => v.role == "ref").map(([k, v]) => {
    const ct = P.ref_an[k].cut_text;
    return `### 레퍼런스 ${k.toUpperCase()} — ${v.who} · ${v.dur}초 · ${v.cuts.length}컷 · ${v.meta}\n캡션: ${(v.caption || "").slice(0, 300)}\n` +
      v.cuts.map((s, i) => `${k.toUpperCase()}#${i + 1} ${s.toFixed(1)}s | ${ct[i] || "(말 없음)"}`).join("\n") +
      `\n컷 썸네일: ${v.framesDir.replace(/\\/g, "/")}/01.jpg ~ ${pad(v.cuts.length)}.jpg (필요하면 Read로 몇 장 확인)`;
  }).join("\n\n");
}

function prompt(P, profile) {
  const refs = Object.keys(P.vids).filter(k => P.vids[k].role == "ref");
  return `당신은 인스타그램 릴스 기획자입니다. 아래 레퍼런스 릴스가 왜 잘 됐는지 분석해 "성공 공식 10"을 뽑고, 그 공식을 차례로 적용한 우리 릴스 기획안(대본)을 씁니다.

## 내 계정
${profile ? `이름: ${profile.name} · 분야: ${profile.field}\n말투: ${profile.tone}\n지켜야 할 규칙: ${(profile.rules || []).join(" / ")}${profile.id == "me" ? "\n대본 방향과 예시에 나오는 다른 회사·서비스 이름과 광고는 다른 계정의 것이니 쓰지 않음" + (profile.ad ? "" : "\n끝 광고: 없음. 마지막 cta 문장은 고정댓글 안내와 팔로우 이유로 끝냄") : ""}${profile.ad ? `\n끝 광고(마지막 cta 문장에만): ${profile.ad}` : ""}` : "(프로필 없음 — 중립적인 정보 전달 말투)"}
${styleNote()}
## 사실 메모 (대본에 쓸 사실은 먼저 여기서 가져옵니다)
${P.info || "(비어 있음)"}

## 소재 링크
${(P.materials || []).join("\n") || "(없음)"}

## 넣을 수 있는 사진·영상 파일
${(P.sources || []).join("\n") || "(없음)"}

## 레퍼런스
${refTable(P)}
${raNote(P)}
## 규칙
${refs.length > 1 ? `- 레퍼런스 A가 중점 레퍼런스입니다. 구성(문장 순서·단계 수), 길이와 리듬, 장면 종류, 화면 디자인(글자 위치·크기·강조 방식·색 쓰임), 훅과 마무리 방식은 A를 거의 그대로 따르고 단어와 사실만 우리 것으로 바꿉니다. plan의 각 줄 ref는 가능한 한 A의 대응 문장을 가리킵니다.
- 나머지(${refs.slice(1).map(k => k.toUpperCase()).join("·")})는 관련 레퍼런스입니다. A에 없는 좋은 요소(더 센 훅 문구, 댓글 유도, 표지 문구 방식)를 보탤 때만 쓰고, 구성을 섞어서 A의 흐름을 깨지 않습니다.
` : `- 레퍼런스의 구성(문장 순서·단계 수), 길이와 리듬, 장면 종류, 화면 디자인, 훅과 마무리 방식을 거의 그대로 따르고 단어와 사실만 우리 것으로 바꿉니다.
`}- 공식은 정확히 10개. 각 공식은 [이름, 수식, 근거]. 수식은 "훅 = [대상] + [숫자] (0–2초)"처럼 빈칸을 대괄호로 둔 틀. 근거는 레퍼런스에서 실제로 본 것을 쓰고 끝에 장면 번호를 (${refs.length > 1 ? "A#1·2" : "#1·2"}) 형식으로 붙입니다.
- 마지막 공식 하나는 리듬(길이 × 컷 길이 × 말 속도 × 자막 방식)입니다.
- keyScene: 이 레퍼런스에서 시청자를 붙잡는 "핵심 장면" 종류를 한 낱말로(예: 음식 컷, 숫자 카드, 화면 시연). 그리고 레퍼런스 컷마다 장면 종류를 붙입니다.
- 기획안은 레퍼런스의 전개 순서(단계의 역할)를 따릅니다. 문장은 새로 쓰되 말투·내용·정보는 레퍼런스에서 가져옵니다.
  · 말투: ${refs.length > 1 ? "A의" : "레퍼런스의"} 말끝·호흡·문장 길이를 따릅니다(내 계정 말투, 대본 방향과 부딪히면 그쪽이 먼저). 받아쓰기를 처음부터 읽고 말의 리듬을 익힌 뒤 씁니다.
  · 내용: 레퍼런스가 든 상황·이유·순서 가운데 시청자가 공감할 것을 우리 주제에 맞게 살립니다.
  · 정보: 레퍼런스에 나온 기능 이름·누르는 순서·조건은 쓸 수 있습니다. 사실 메모에 같은 내용이 없으면 unverified에 "레퍼런스 A에서 가져옴: …"으로 적습니다. 메모와 다르면 메모를 따릅니다.
  · 문장을 그대로 옮기지는 않습니다(같은 낱말이 다섯 개 이상 이어지면 고쳐 씁니다).
  · 레퍼런스가 대화체여도 캐릭터가 없으면 묻고 답하는 말("자, ○○!", "에이 아니에요", "아니 저…")을 흉내 내지 않고 한 사람이 말하는 해설로 씁니다. 핵심 단어는 <mark>…</mark>로 감쌉니다.
- 길이: 6~8문장, 문장마다 45자 이내, 전체 35초 안팎.
- 사실 메모에도 레퍼런스에도 없는 숫자·날짜·조건·고유명사는 만들지 않습니다. 레퍼런스의 개인 경험·성과 숫자는 우리 것처럼 쓰지 않습니다. 꼭 필요한데 없으면 ○○로 비워 두고 unverified에 무엇을 확인해야 하는지 적습니다.
- 구성: 시청자에게 쓸모 있는 소식·팁이 본문입니다(무슨 일인지 → 나에게 뭐가 좋은지 → 어떻게 하는지 → 주의할 점). 내 서비스 광고는 맨 마지막 cta 문장 하나에만 넣고, 그 전까지는 서비스 이름을 꺼내지 않습니다. 광고가 본문과 이어지지 않으면 "이런 정리, 팔로우해 두세요"로만 끝냅니다.
- 평소에 안 쓰는 말투를 쓰지 않습니다. 나쁜 예 → 고친 예: "댓글에 놓을게요/둘게요" → "댓글에 있어요", "~해 두면 계속 올라와요" → "~하려면 팔로우하세요", "~을 만나 보세요", "~해 보시는 건 어떨까요", "~랍니다", "~하답니다", "~되겠습니다". 번역한 듯한 말, 문어체, 광고 문구 투도 안 됩니다. 쓰기 전에 소리 내어 읽었을 때 실제로 친구나 손님에게 하는 말인지 따져 보고, 어색하면 더 흔한 말로 바꿉니다. 제목·설명·고정댓글에도 똑같이 적용합니다.
- AI가 만든 티가 나는 표현을 쓰지 않습니다: "~의 시대", "혁신", "놀라운", "지금 바로", 뜻 없는 감탄, 같은 틀의 문장 반복, 이모지 나열. 사람이 친구에게 말하듯 짧게 씁니다.
- 화면 요소: 레퍼런스가 쓴 요소(브랜드 로고·아이콘·화면 캡처·사진)의 종류와 쓰임새를 보고 같은 자리에 같은 종류를 씁니다. 앱·서비스를 설명하는 릴스면 그 앱의 아이콘이 꼭 있어야 합니다. 필요한데 파일 목록에 없으면 need에 [{"kind":"photo|icon|logo|video","query":"찾을 말","for":"몇 번째 문장에 어떻게 쓸지"}]로 적습니다.
${P.format == "dialog" ? `- 형식은 2인 대화입니다(화면에 캐릭터는 없고 목소리만 둘). 진행자(host)와 해설자(analyst)가 번갈아 말합니다. 묻고 답하는 틀을 줄마다 반복하지 말고, 위 "대본 방향"의 전개를 두 목소리가 나눠 맡습니다(진행자: 소개·예고·집중 요청, 해설자: 방법·결과·마무리). 질문은 꼭 필요할 때 한두 번만. plan의 각 줄은 "진행자의 질문 한 문장 + 해설자의 답 한두 문장"이고, turns에 문장 순서대로 [{"voice":"host"},{"voice":"analyst"}]를 적습니다.
  · 첫 줄: 진행자가 주제와 질문을 한 문장에 함께 말합니다(표지 문구와 같은 약속). 해설자는 결론이나 원인부터 짧게 답합니다.
  · 다음 질문은 바로 앞의 답을 이어받습니다("아, 그래서 ~예요?", "그럼 ~는요?"). 질문은 20자 이내, 답은 40자 이내.
  · 진행자는 시청자가 속으로 할 법한 질문만 합니다. 감탄만 하는 줄("와 대박")은 쓰지 않습니다.
  · 마지막 cta 줄은 해설자 혼자 말합니다(turns 는 [{"voice":"analyst"}]).
  · 5~6줄, 전체 35~40초.
` : ""}- 기본은 캐릭터 없는 해설 형식입니다: cast는 null, 모든 문장의 speaker는 null. 캐릭터는 두 입장이 맞서는 구도를 보여 주지 않으면 내용이 전달되지 않을 때만 씁니다. 재미나 장식을 위해 넣지 않습니다. 쓸 경우 castWhy에 이유를 한 줄로 적습니다.
- (캐릭터를 쓸 때만) cast 2~3명: 이 소재에 실제로 나오는 기관·회사·인물·시청자 입장을 세웁니다. 누구인지 한눈에 알 수 있게 특징을 살립니다 — shape(blob|box|chip|building|coin|person: 기관은 building, 반도체·테크 회사는 chip, 사람은 person), color(그 대상을 떠올리게 하는 색 #hex), badge(가슴 이름표, 8자 이내), 사람이면 hair(short|side|long|bun|bald)·glasses·jacket(#hex), 그 밖에 hat(cap|hardhat|crown|judge)·tie·antenna, voice(male|female). 실제 로고는 그리지 않고 색과 이름표로만 나타냅니다. 실존 인물은 사실적인 얼굴이 아니라 옷·머리·안경 같은 알려진 특징만 단순하게 씁니다.
- 한 줄(line)에 문장이 둘 이상이고 말하는 캐릭터가 바뀌면 turns에 문장 순서대로 [{"speaker":"a","expr":"angry"},{"speaker":"b","expr":"worried"}]를 적습니다. 묻는 말과 답하는 말은 반드시 다른 캐릭터가 말합니다. 캐릭터마다 말투(반말/존댓말)를 끝까지 같게 유지합니다. cast에는 style(말투: normal|bright|calm|cute|heavy)도 정합니다.
- 대화 형식이면 문장마다 speaker(cast의 키)와 expr(말하는 캐릭터의 표정: neutral|angry|worried|happy|surprised|smug), react(듣는 캐릭터들의 표정)를 붙입니다. 해설 형식이면 speaker는 null.
- 화면이 글자와 아이콘만으로 비어 보이면 안 됩니다. 파일 목록에 사진이 있으면 훅을 포함해 전체 문장의 절반 안팎에 배경 사진(bg)을 깔고, 아이콘·로고(logo)는 나머지 문장에만 씁니다. 같은 사진을 연달아 쓰지 않습니다. list·date 장면의 items는 빈칸 없이 화면에 보일 글을 채웁니다. 확인하지 못한 값(○○)은 화면 글(data)에 넣지 않습니다.
- media: 위 파일 목록에 어울리는 것이 있을 때만 {"file":"파일 이름","place":"bg(배경 사진)|card(화면 캡처를 카드로)|logo(로고·아이콘을 박스 없이)|full(화면 전체)","motion":"zoomin|zoomout|panleft|panright|panup|none"}, 없으면 null. 목록에 없는 파일은 쓰지 않습니다.
- 후킹 진단(hook): 레퍼런스의 표지(첫 화면)·표지 문구·첫 문장·캡션 첫 줄이 스크롤을 멈추게 하는지 평가합니다. {"ref":"레퍼런스 표지·첫 2초가 실제로 한 것","weak":"후킹에서 약한 점","fix":"우리가 다르게 할 점"}.
- 표지 문구 후보(covers) 4개: 표지는 후킹의 전부입니다. 정밀 분석의 표지 공식·첫 화면 제목·훅 카피 유형·표지에서 뺄 것(약점)을 **빠짐없이** 반영합니다.
  · 첫 번째 후보는 중점 레퍼런스 A의 첫 화면 제목 구조(예: [주제 이름] + [놀람·질문] + [숫자 약속])를 그대로 옮기고 단어만 우리 것으로 바꿉니다.
  · 나머지 3개는 관련 레퍼런스의 표지 공식이나 A의 훅 카피 유형(욕망 자극·궁금증·마인드리딩·결론 숨김 등)을 하나씩 적용해 서로 다르게 씁니다.
  · 모든 후보가 지킬 것: ① 주제 이름(무슨 이야기인지)이 보일 것 ② 숫자나 구체적 결과가 큰 글자에 있을 것 ③ 결론을 다 말하지 않고 '그래서 어떻게?'를 남길 것 ④ 피드의 작은 썸네일에서도 읽히게 줄당 10자 안팎 ⑤ 레퍼런스 분석이 짚은 표지 약점을 반복하지 않을 것.
  · band는 8자 이내 띠(주제 이름), l1·l2는 각각 12자 이내 큰 글자 두 줄(l2가 색 강조 줄). 넣은 파일 중 주제 로고·앱 아이콘이 있으면 logo에 그 파일명을 적습니다(없으면 뺌).
  · 사실 메모나 대본에 쓴 숫자·이름만 씁니다. 과장·낚시(내용에 없는 약속)는 금지.
  · 각 후보에 type(쓴 훅 유형), from(어느 레퍼런스의 어떤 분석 항목을 옮겼는지 한 줄), why(왜 멈추게 되는지)를 붙이고, 가장 강한 것을 첫 번째에 둡니다.
- 첫 문장(plan[0])은 표지 문구와 같은 약속을 2초 안에 말로 다시 겁니다.
- 팔로우 이유(follow): 레퍼런스 계정은 조회 수에 비해 팔로워 전환이 좋습니다 — "이 계정을 팔로우하면 계속 도움이 된다"는 판단을 주기 때문입니다. 이 릴스 하나로 끝나지 않는, 계정이 꾸준히 주는 것을 한 줄 약속으로 씁니다(예: "매주 월요일 공시 한 장 요약"). 마지막 cta 문장과 캡션, 고정댓글에 이 약속을 넣습니다.
- 게시 글: title(릴스 제목, 30자 이내, 표지 문구와 다른 표현), caption(설명: 첫 줄에 핵심 숫자나 질문 → 본문 3~5줄 요약 → 팔로우 이유 → 프로필 규칙의 안내 문구), hashtags(5~8개), pinned(고정댓글: 댓글을 쓰게 만드는 질문 하나 + 팔로우 이유). 레퍼런스 캡션의 구조를 참고하되 문장은 새로 씁니다.
- 공식 10 가운데 하나는 표지·첫 화면 후킹, 하나는 팔로우 전환에 관한 것이어야 합니다.
- 각 문장의 scene은 hook(큰 질문) / number(숫자 하나 강조) / date(날짜·기한 하나: data.big에 날짜 숫자, data.sub에 "12월 · 수" 같은 월·요일, data.items에 [["",할 일]] 1~3개) / compare(두 값 비교) / list(항목 2~4개) / quote(인용·설명 한 줄) / cta(저장·팔로우) 중 하나이고, data에 그 장면에 띄울 값을 넣습니다.

## 출력 형식
{"cast":null,"castWhy":"","need":[],
 "hook":{"ref":"…","weak":"…","fix":"…"},"follow":"팔로우 이유 한 줄",
 "keyScene":"…","sceneTypes":{"a":["훅","숫자 카드",…컷 수만큼]${refs.length > 1 ? ',"b":[…]' : ""}},
 "f10":[["이름","수식","근거 (#n)"],… 10개],
 "formula":"① … → ② … → ③ … 한 줄 요약",
 "plan":[{"role":"① 단계 이름","why":"이 단계가 하는 일","ref":{"v":"a","cuts":[1,2],"line":"레퍼런스 문장(<mark>바뀔 단어</mark>)"} 또는 null,
          "line":"우리 문장(<mark>바꾼 단어</mark>)","kind":"keep|swap|add","note":"무엇을 무엇으로 바꿨는지","formulas":[1,2],
          "speaker":null,"media":null,
          "scene":"hook|number|compare|list|quote|cta","data":{"label":"띠 문구","big":"큰 글자","sub":"보조 문구","items":[["이름","값"]]}}, …],
 "unverified":["확인이 필요한 것", …],
 "covers":[{"band":"띠","l1":"큰 글자 첫 줄","l2":"강조 둘째 줄","logo":"넣은 파일명(없으면 뺌)","type":"궁금증 유발","from":"A 첫 화면 제목 구조","why":"…"}, … 4개],
 "title":"릴스 제목","caption":"설명 글","hashtags":["#…"],"pinned":"고정댓글"}`;
}

function check(j, P) {
  if (!Array.isArray(j.f10) || j.f10.length !== 10 || j.f10.some(f => !Array.isArray(f) || f.length < 3)) return "f10은 [이름,수식,근거] 10개여야 함";
  if (!Array.isArray(j.plan) || j.plan.length < 3) return "plan 문장이 3개 이상이어야 함";
  if (!Array.isArray(j.covers) || j.covers.length < 3 || j.covers.some(c => !c.l1)) return "covers는 {band,l1,l2,type,why} 3개여야 함";
  if (!j.title || !j.caption || !j.pinned) return "title·caption·pinned 필요";
  for (const p of j.plan) {
    if (!p.line || !p.role) return "plan 항목에 role·line 필요";
    if (p.ref && !P.vids[p.ref.v]) return `plan의 ref.v(${p.ref.v})가 레퍼런스 키가 아님`;
  }
  return null;
}

// 레퍼런스 받기·컷·받아쓰기. 같은 링크를 이미 받았으면 다시 받지 않는다.
export async function ingest(dir, log) {
  const pf = path.join(dir, "project.json");
  const P = readJ(pf);
  const old = { vids: P.vids || {}, an: P.ref_an || {}, m: P.metrics || {} };
  P.vids = {}; P.ref_an = {}; P.metrics = {};
  for (const [k, v] of Object.entries(old.vids)) if (v.role == "out") { P.vids[k] = v; if (old.m[k]) P.metrics[k] = old.m[k]; }
  for (let i = 0; i < P.links.length; i++) {
    const k = KEYS[i], rd = path.join(dir, "refs", k);
    const had = Object.keys(old.vids).find(x => old.vids[x].role == "ref" && old.vids[x].link == P.links[i] && x == k && old.an[x] && existsSync(path.join(rd, "reference.mp4")));
    if (had) { P.vids[k] = old.vids[k]; P.ref_an[k] = old.an[k]; P.metrics[k] = old.m[k]; continue; }
    log(`레퍼런스 ${P.links.length > 1 ? k.toUpperCase() + " " : ""}받는 중…`);
    const r = await fetchRef(P.links[i], rd);
    const a = await analyzeVideo(r.file, rd, s => log(`레퍼런스 ${P.links.length > 1 ? k.toUpperCase() + " " : ""}${s}`));
    const meta = [r.views != null && `조회 ${n(r.views)}`, r.likes != null && `좋아요 ${n(r.likes)}`, r.comments != null && `댓글 ${n(r.comments)}`, `${Math.round(a.dur)}초`, `${a.cuts.length}컷`].filter(Boolean).join(" · ");
    P.vids[k] = { role: "ref", badge: P.links.length > 1 ? `레퍼런스 ${k.toUpperCase()}` : "레퍼런스", who: r.who, src: `/work/${P.id}/refs/${k}/reference.mp4`, frames: `/work/${P.id}/refs/${k}/frames`,
      framesDir: path.join(rd, "frames"), dur: a.dur, cuts: a.cuts, link: P.links[i], title: `${r.who} · ${r.title}`.slice(0, 70), meta, caption: r.caption, stats: { views: r.views, likes: r.likes, comments: r.comments } };
    P.ref_an[k] = { cut_text: a.cut_text, text: a.text };
    P.metrics[k] = a.m;
    writeJ(pf, P);
  }
  writeJ(pf, P);
}

// 정밀 분석 결과가 있으면 기획에 넘긴다
function raNote(P) {
  const out = Object.entries(P.ra || {}).map(([k, r]) => `### 레퍼런스 ${k.toUpperCase()} 정밀 분석\n성과 판정: ${r.verdict?.label || "-"} — ${r.verdict?.text || ""}\n첫 3초: ${(r.hook?.beats || []).map(b => `${b.t}s ${b.what}`).join(" → ")}\n쓰인 공식: ${(r.formulas || []).map(f => `${f.n}번(${f.how})`).join(" / ")}\n형식: ${(r.format?.types || []).join("+")}번 · ${r.format?.goal || ""}\n디자인에서 가져올 것: ${(r.design?.take || []).join(" / ")}\n디자인에서 뺄 것: ${(r.design?.drop || []).join(" / ")}${r.script ? `\n말투: ${r.script.tone || ""} · 말끝: ${(r.script.endings || []).join(", ")} · 자주 쓰는 말: ${(r.script.phrases || []).join(", ")}\n말한 내용: ${(r.script.points || []).join(" → ")}\n담긴 정보: ${(r.script.facts || []).join(" / ")}` : ""}\n첫 화면 제목: ${r.hook?.sub || ""} · 첫 문장: ${r.hook?.line || ""}\n훅 카피 유형: ${(r.hook?.copy || []).map(c => `${c.type}(${c.how})`).join(" / ")}\n표지에 적힌 글: ${r.thumb?.text || ""} · 배치: ${r.thumb?.layout || ""}\n표지 공식: ${r.thumb?.formula || ""} · 가져올 것: ${(r.thumb?.take || []).join(" / ")} · 뺄 것(약점): ${(r.thumb?.drop || []).join(" / ")}`);
  return out.length ? `\n## 정밀 분석 (분석 탭에서 한 것 — 이 결과를 우선합니다)\n${out.join("\n\n")}\n` : "";
}

// 표지만 다시 쓴다: 정밀 분석 전체 + 지금 대본을 보고 후킹에만 집중
export async function covers(dir, profile, log) {
  const pf = path.join(dir, "project.json"), P = readJ(pf);
  if (!P.plan?.length) throw new Error("먼저 기획을 만들어 주세요.");
  const rule = prompt(P, profile).split("\n"), i0 = rule.findIndex(l => l.startsWith("- 표지 문구 후보(covers)")), i1 = rule.findIndex((l, k) => k > i0 && l.startsWith("- "));
  log("표지 문구 다시 쓰는 중…");
  const j = await askJSON({ dir, name: "covers", log, check: x => !Array.isArray(x.covers) || x.covers.length < 4 || x.covers.some(c => !c.l1 || !c.from) ? "covers는 {band,l1,l2,logo?,type,from,why} 4개여야 함" : null,
    prompt: `인스타그램 릴스의 표지(피드와 첫 화면에 보이는 한 장) 문구만 씁니다. 스크롤을 멈추게 하는 것이 유일한 목표입니다.\n${raNote(P)}\n## 후킹 진단\n${JSON.stringify(P.hook || {})}\n\n## 우리 영상 대본\n${P.plan.map((p, i) => `${i + 1}. ${String(p.line).replace(/<[^>]+>/g, "")}`).join("\n")}\n\n## 사실 메모\n${P.info || ""}\n\n## 넣은 파일\n${(P.sources || []).join(", ")}\n\n## 규칙\n${rule.slice(i0, i1).join("\n")}\n\nJSON만 답합니다: {"covers":[{"band":"","l1":"","l2":"","logo":"","type":"","from":"","why":""}, … 4개]}` });
  const Q = readJ(pf); Q.covers = j.covers; Q.cover = j.covers[0]; Q.coverFiles = []; writeJ(pf, Q);
}

// ── 사용자가 고친 대본에서 배우기 ──
const LEARN = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), "learn");
const strip = s => String(s || "").replace(/<[^>]+>/g, "");
// 기획 프롬프트에 넣는 '대본 방향': learn/script_style.md + 최근에 고친 예시 3건
export function styleNote() {
  const f = path.join(LEARN, "script_style.md"), ed = readJ(path.join(LEARN, "script_edits.json"), []);
  const rules = existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(l => !l.startsWith("# ") && l.trim()).slice(3).join("\n") : "";
  const ex = ed.slice(-3).map(e => `### ${e.topic || e.id}\n제목  AI: ${e.before.title}\n제목  고침: ${e.after.title}\n${e.after.lines.map((l, i) => `${i + 1}. AI: ${e.before.lines[i] ?? "(없음)"}\n   고침: ${l}`).join("\n")}\n고정댓글 AI: ${String(e.before.pinned).replace(/\n/g, " / ")}\n고정댓글 고침: ${String(e.after.pinned).replace(/\n/g, " / ")}`).join("\n\n");
  return rules || ex ? `\n## 대본 방향 (사용자가 직접 고친 대본에서 나온 것 — 아래 다른 규칙과 부딪히면 이쪽을 따릅니다)\n${rules}\n${ex ? `\n### 사용자가 실제로 고친 예 (AI가 쓴 것 → 사용자가 고친 것). 고친 쪽의 전개·말투·길이를 따릅니다\n${ex}\n` : ""}` : "";
}
// AI가 쓴 초안과 지금 대본이 다르면 learn/script_edits.json 에 남긴다(작업마다 한 건, 다시 고치면 덮어씀)
export function learnEdits(dir) {
  const P = readJ(path.join(dir, "project.json")), d = P.aiDraft; if (!d || !P.plan?.length) return false;
  const now = { lines: P.plan.map(p => strip(p.line)), title: P.title || "", caption: P.caption || "", pinned: P.pinned || "" };
  if (JSON.stringify(now) == JSON.stringify(d)) return false;
  const f = path.join(LEARN, "script_edits.json"), all = readJ(f, []).filter(e => e.id != P.id);
  all.push({ id: P.id, date: new Date().toISOString().slice(0, 10), topic: P.name, before: d, after: now });
  mkdirSync(LEARN, { recursive: true }); writeJ(f, all); return true;
}
// 대본을 고친 뒤: 고친 문장에 맞게 화면 글(data)·장면 종류·넣을 자료·말하는 사람(turns)을 다시 짠다. 문장은 건드리지 않는다.
// 화면 틀을 중점 레퍼런스에 맞춘다. 레퍼런스가 "고정 제목 + 채워지는 목록"이면 board, 장면마다 카드가 바뀌면 scenes.
// 카드·목록이 가리키는 낱말이 그 문장에 없으면 옛 대본에 맞춘 틀이다
export const stale = P => { const t = i => strip(P.plan?.[i - 1]?.line || "").replace(/\s/g, ""); return [...(P.layout?.cards || []), ...(P.layout?.items || [])].some(c => c.key && !t(c.line).includes(String(c.key).replace(/\s/g, ""))); };
// keep: 손으로 정한 모습(배경·색·아이콘·얼굴 자리·제목)은 두고, 문장에 딸린 카드·목록·배경 바꾸기만 새 대본에 맞춘다
export async function layout(dir, log = () => {}, { keep = false } = {}) {
  const pf = path.join(dir, "project.json"), P = readJ(pf); if (!P.plan?.length) return;
  const k = Object.keys(P.ra || {})[0], R = k && P.ra[k]; if (!R?.design) { log("레퍼런스 디자인 분석이 없어 화면 틀은 그대로 둡니다"); return; }
  log("화면 틀을 중점 레퍼런스에 맞추는 중…");
  // 넣은 영상이 어떻게 생겼는지 AI가 직접 보게 세 장면씩 붙여 둔다(1초·절반·끝 무렵)
  const looks = []; for (const f of (P.sources || []).filter(x => /\.(mp4|mov|webm)$/i.test(x)).slice(0, 8)) { const v = path.join(dir, "src", f), o = path.join(dir, "look", f.replace(/\.\w+$/, "") + ".jpg");
    try { mkdirSync(path.dirname(o), { recursive: true }); const d = await duration(v); await must("ffmpeg", ["-y", "-loglevel", "error", "-i", v, "-vf", `select='isnan(prev_selected_t)*gte(t,1)+gte(t-prev_selected_t,${Math.max(0.5, (d - 1.5) / 2).toFixed(2)})',scale=360:640:force_original_aspect_ratio=increase,crop=360:640,tile=3x1`, "-frames:v", "1", "-fps_mode", "vfr", o]); looks.push(`${f} → ${o.replace(/\\/g, "/")}`); } catch {} }
  const j = await askJSON({ dir, name: "layout", log, check: x => !["board", "panel", "scenes"].includes(x.type) ? "type은 board, panel, scenes 중 하나" : x.type == "panel" && !x.title ? "panel이면 title이 있어야 함" : x.type == "board" && (!x.title || !Array.isArray(x.items) || !x.items.length) ? "board면 title과 items가 있어야 함" : null,
    prompt: `인스타그램 릴스의 화면 틀을 중점 레퍼런스와 같게 정합니다. 내용은 우리 대본, 틀(글자 자리·색·굵기·움직이는 방식)은 레퍼런스입니다.

## 중점 레퍼런스의 화면
${JSON.stringify({ design: R.design, format: R.format, thumb: R.thumb })}

## 우리 대본(문장 번호)
${P.plan.map((p, i) => `${i + 1}. ${strip(p.line)}`).join("\n")}

## 넣은 파일
${(P.sources || []).join("\n") || "(없음)"}

## 넣은 영상의 모습 (Read로 전부 엽니다. 세 장면을 나란히 붙인 그림)
${looks.join("\n") || "(영상 없음)"}

## 고를 것
- type: 레퍼런스가 "화면 위에 제목이 고정되고 목록·글이 말에 맞춰 하나씩 쌓이는" 꼴이면 "board". "위에 색 제목판(상자)이 고정되고 인물이 화면 전체에 나오며, 말자막이 가운데 한 줄로 바뀌고, 증거를 보일 때 카드·화면 캡처를 띄우는" 꼴이면 "panel". 장면마다 큰 글자 카드가 통째로 바뀌는 꼴이면 "scenes".
- panel일 때:
  - title, title2: 제목판 두 줄(각 12자 이내). 둘째 줄이 강조색. 레퍼런스 제목판과 같은 말맛으로, 대본에 있는 사실만.
  - colors: {"title":"둘째 줄 강조색","mark":"딱지 색"} — 레퍼런스 색 그대로.
  - icon: 설명하는 앱·서비스의 아이콘이나 로고 파일명(넣은 파일 중, 바탕이 투명한 것). 제목판 위에 칸 없이 올립니다. 내 서비스 로고는 쓰지 않습니다. 없으면 빈칸.
  - bg: 넣은 파일 중 사람이 말하는 영상(mp4) 파일명.
  - cards: 레퍼런스가 증거·화면을 띄우는 자리에 우리가 띄울 흰 카드. [{"line":문장 번호,"key":"카드가 뜰 때 말하는 낱말(문장 그대로)","title":"카드 윗줄 작은 글(예: 설정)","rows":["줄1","줄2","줄3"],"hi":굵게 할 줄 번호(0부터),"tag":"그 줄 끝 딱지(예: 끄기, 없으면 빈칸)"}]. 메뉴 경로·순서처럼 따라 할 것만, 대본에 있는 이름 그대로. 2~5장. rows는 따라 하는 순서대로 위에서 아래로 적습니다(줄 앞 동그라미가 말하는 순서에 맞춰 하나씩 칠해집니다). 그래서 줄마다 그 문장에서 말하는 낱말을 그대로 씁니다. 광고 문장에는 넣지 않습니다.
  - cuts: 레퍼런스가 인물 화면 사이사이 다른 화면(휴대폰 쓰는 손, 다른 각도의 인물)으로 넘어가면 같은 자리에서 배경을 바꿉니다. [{"line":문장 번호,"bg":"넣은 파일 중 영상(mp4) 파일명"}]. 첫 문장은 bg 인물 그대로 두고, 연달아 같은 영상만 나오지 않게 합니다. 넣을 영상이 없으면 빈 배열. 얼굴이 화면 위쪽 절반을 넘게 차지해 제목판에 눈이 가려질 영상은 쓰지 않습니다. 다른 메신저·앱 화면이 또렷이 보이는 영상은 카드가 문장 처음부터 덮는 자리에만 씁니다(그 카드의 key를 문장 첫 낱말로).
  - heads: bg와 cuts에 쓴 영상마다 인물의 머리 위 끝과 턱이 화면 높이의 어디인지(0=맨 위, 1=맨 아래). {"파일명":{"top":0.1,"chin":0.42}}. 세 장면 중 가장 높은 머리와 가장 낮은 턱. 사람 얼굴이 없는 영상은 뺍니다. 제목판이 얼굴을 가리지 않게 이 값만큼 영상을 내립니다.
  - 카드의 title과 rows에 같은 말을 두 번 쓰지 않습니다.
- board일 때:
  - kicker: 제목 윗줄의 작은 글(레퍼런스 윗줄과 같은 역할, 14자 이내).
  - title: 고정 제목 한 줄(12자 안팎). 레퍼런스가 숫자·낱말 하나만 다른 색으로 키웠다면 같은 자리를 <mark>…</mark>로 감쌉니다.
  - colors: {"title":"제목 색","mark":"강조 색"} — 레퍼런스 색 그대로(#RRGGBB).
  - icons: 제목 아래에 둘 로고·아이콘 파일(레퍼런스에 있을 때만, 넣은 파일 중 1~2개).
  - items: 말하는 순서대로 화면에 쌓일 줄. [{"line":문장 번호,"key":"그 문장에서 이 줄이 나올 때 말하는 낱말(문장에 있는 그대로)","text":"화면 글(14자 이내, 대본에 있는 사실만)"}]. 레퍼런스가 번호 목록이면 4~10줄, 한 문장에서 여러 줄이 나와도 됩니다. 광고 문장은 넣지 않습니다.
  - bg: 레퍼런스의 배경이 "사람이 카메라를 보고 말하는 영상"이면, 넣은 파일 중 사람이 말하는 영상(mp4) 파일명 하나. 없으면 빈칸(그러면 사진 배경).
  - endLabel: 레퍼런스가 끝에 댓글·팔로우 안내 라벨을 띄우면 같은 역할의 한 줄(없으면 빈칸).
- 레퍼런스의 약점(drop)에 적힌 것은 따라 하지 않습니다(글씨가 작다면 키웁니다).

JSON만 답합니다(panel이면 {"type":"panel","title":"","title2":"","colors":{},"icon":"","bg":"","cards":[…],"cuts":[…],"heads":{},"why":""}): {"type":"board","kicker":"","title":"","colors":{"title":"#","mark":"#"},"icons":[""],"items":[{"line":1,"key":"","text":""}],"bg":"","endLabel":"","why":"레퍼런스의 무엇을 옮겼는지 한 줄"}` });
  const Q = readJ(pf), old = Q.layout;
  if (keep && old && old.type == j.type) { for (const f of ["title", "title2", "kicker", "bg", "colors", "icon", "icons", "coverAt"]) if (old[f] !== undefined) j[f] = old[f]; j.heads = { ...(j.heads || {}), ...(old.heads || {}) }; j.lock = old.lock; }
  Q.layout = j; Q.layoutFor = Q.plan.map(p => strip(p.line)).join("\n"); Q.coverFiles = []; writeJ(pf, Q);
  log(`화면 틀: ${{ board: "고정 제목 + 채워지는 목록", panel: "제목판 + 인물 + 가운데 말자막 + 카드" }[j.type] || "장면 카드"} — ${j.why || ""}`);
}

export async function restage(dir, profile, log) {
  const pf = path.join(dir, "project.json"), P = readJ(pf); if (!P.plan?.length) throw new Error("먼저 기획을 만들어 주세요.");
  log("고친 대본에 맞춰 화면 다시 짜는 중…");
  const dialog = P.format == "dialog";
  const j = await askJSON({ dir, name: "restage", log, check: x => !Array.isArray(x.plan) || x.plan.length != P.plan.length || x.plan.some(p => !p.scene || !p.data) ? `plan은 ${P.plan.length}개, 각 {role,scene,data,media,turns}` : null,
    prompt: `사용자가 릴스 대본을 직접 고쳤습니다. 문장은 한 글자도 바꾸지 말고, 문장마다 화면에 띄울 것만 다시 짭니다.

## 고친 대본
${P.plan.map((p, i) => `${i + 1}. ${strip(p.line)}`).join("\n")}

## 넣을 수 있는 사진·영상 파일
${(P.sources || []).join("\n") || "(없음)"}

## 규칙
- role: 이 문장이 하는 일을 "① 이름" 꼴로.
- scene: hook|number|compare|list|date|quote|cta 중 문장 내용에 맞는 것. 마지막 문장은 cta.
- data: {"label":"띠 문구(8자 안팎)","big":"큰 글자(12자 이내, 문장의 핵심 숫자·낱말)","sub":"보조 문구(없으면 빈칸)","items":[["번호나 이름","화면에 보일 글"]]}. 문장에 없는 사실·숫자를 화면에 넣지 않습니다. 확인 못 한 값(○○)도 넣지 않습니다. cta는 광고 화면이고 마지막 문장(광고)에서만 나옵니다: label에 사이트 주소${profile?.ad ? `(광고 정보: ${profile.ad})` : ""}, big에 광고 문장의 핵심 한 줄(12자 안팎), sub는 12자 이내나 빈칸. 팔로우·댓글 안내는 넣지 않습니다.
- mark: 문장에서 강조할 낱말 1~3개(문장에 있는 그대로).
- media: 파일 목록에서 {"file":"…","place":"bg|card|logo|full","motion":"zoomin|zoomout|panleft|panright|panup|none"} 또는 null. 사진이 있으면 첫 문장을 포함해 절반 안팎의 문장에 bg로 깔고, 아이콘·로고는 나머지에 logo로. 같은 사진을 연달아 쓰지 않습니다.
${dialog ? `- turns: 목소리가 둘(host 진행자, analyst 해설자)입니다. 문장부호(. ? !)로 나눈 문장 순서대로 [{"voice":"host"},…]. 설명하는 문장은 전부 analyst가 말합니다. host는 물음표로 끝나는 짧은 질문(20자 이내)만 맡습니다 — 질문이 없는 대본이면 모든 문장이 analyst입니다. 한 줄이 한 문장이면 하나만.` : `- turns: 빈 배열.`}

JSON만 답합니다: {"plan":[{"role":"","scene":"","data":{},"mark":[""],"media":null,"turns":[]}, … ${P.plan.length}개]}` });
  const Q = readJ(pf);
  Q.plan.forEach((p, i) => { const n = j.plan[i]; let line = strip(p.line);
    for (const m of (n.mark || []).filter(m => m && line.includes(m)).slice(0, 3)) line = line.replace(m, `<mark>${m}</mark>`);
    Object.assign(p, { role: n.role || p.role, scene: n.scene, data: n.data, media: n.media?.file && (Q.sources || []).includes(n.media.file) ? n.media : null, line,
      turns: (n.turns || []).map(t => ({ speaker: null, expr: "neutral", ...(t.voice ? { voice: t.voice } : {}) })) });
    if (Q.pairs?.[i]) { Q.pairs[i][0] = p.role; Q.pairs[i][3][1] = line; } });
  Q.stagedFor = Q.plan.map(p => strip(p.line)).join("\n");
  writeJ(pf, Q);
}

export async function analyze(dir, profile, log) {
  const pf = path.join(dir, "project.json");
  await ingest(dir, log);
  const P = readJ(pf);
  log("성공 공식 10개와 기획안 쓰는 중…");
  const j = await askJSON({ dir, name: "plan", prompt: prompt(P, profile), check: x => check(x, P), log });

  // 화면이 쓰는 형식으로 바꿔 담는다
  P.keyScene = j.keyScene || "핵심 장면";
  P.cast = j.cast && Object.keys(j.cast).length ? j.cast : null; P.castWhy = j.castWhy || "";
  P.need = j.need || [];
  P.hook = j.hook || null; P.follow = j.follow || ""; P.covers = j.covers; P.title = j.title;
  for (const k of Object.keys(P.vids)) if (P.vids[k].role == "ref" && P.ref_an?.[k]) P.ref_an[k].scene_types = j.sceneTypes?.[k] || [];
  P.f10 = j.f10.map(f => f.slice(0, 3));
  P.formula = j.formula || "";
  P.plan = j.plan;
  P.planF = j.plan.map(p => p.formulas || []);
  P.pairs = j.plan.map(p => {
    const ref = p.ref ? (() => { const V = P.vids[p.ref.v], c = (p.ref.cuts || []).filter(x => x >= 1 && x <= V.cuts.length);
      const a = V.cuts[(c[0] || 1) - 1], b = V.cuts[c[c.length - 1]] ?? V.dur; return [p.ref.v, tm(a, b), p.ref.line || "", c]; })() : null;
    return [p.role, p.why || "", ref, ["", p.line, []], p.kind || "swap", p.note || ""];
  });
  P.unverified = j.unverified || [];
  P.cover = j.covers[0]; P.caption = j.caption || ""; P.hashtags = j.hashtags || []; P.pinned = j.pinned || "";
  // AI가 쓴 초안을 남겨 둔다 → 사용자가 고치면 무엇이 달라졌는지 learn/ 에 쌓인다
  P.aiDraft = { lines: j.plan.map(p => strip(p.line)), title: j.title, caption: j.caption || "", pinned: j.pinned || "" };
  P.stagedFor = P.aiDraft.lines.join("\n");
  P.state = "planned";
  writeJ(pf, P);
}
