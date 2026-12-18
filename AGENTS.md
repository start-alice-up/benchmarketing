# Reel Studio — 에이전트 작업 안내

이 문서 하나만 읽고 작업한다. 이전 대화나 별도 설명은 없다고 가정한다.
레퍼런스 릴스를 찾아 넣으면, 그 릴스에서 먹힌 부분을 공식으로 옮겨 새 릴스를 만드는 도구다.
화면(`web/`)의 빈칸은 사람이 아니라 에이전트가 API로 채운다. 주제 제한은 없다.

## 맡았을 때 하는 일(자동 흐름)

사용자가 주는 것은 셋뿐이다: 주제·키워드, 참고할 인스타그램 계정, ego 브라우저 프로필 이름.
소재 화면의 "에이전트" 카드에 이 셋을 넣으면 붙여 넣을 지시문이 만들어진다(`GET /api/prompt?id=`). 지시문이 없어도 아래 순서대로 하면 된다.

1. 레퍼런스 수집: 한 번에 여러 개를 모은다. 중점 레퍼런스 1개(내용·구성·디자인을 거의 그대로 따라갈 것)와 관련 레퍼런스 여러 개(보탤 요소가 있는 것)로 나누고, `links` 배열의 맨 앞에 중점 레퍼런스를 둔다(화면에서는 별 버튼). ego 브라우저(로그인된 프로필)로 키워드 상위 릴스와 참고 계정의 조회 수 상위 릴스를 조사한다. 조회·좋아요·댓글·저장·공유를 읽고, 조회 10만 이상을 우선으로 고른다(1,000 미만은 쓰지 않는다).
2. 입력: `POST /api/update {id, links, perf, info, materials, profile}`. 성과 수치가 없어도 분석은 멈추지 않는다. 다만 수치를 읽을 수 있으면 반드시 넣는다.
3. 자료 수집: 아래 "자료 수집과 보관함" 규칙대로 사진·영상·음악을 구해 보관함에 넣고 작업에 올린다.
4. 분석 → 기획 → 썸네일 → 제작: `/api/refan` → `/api/analyze` → `/api/thumbs` → `/api/render`.
5. 검수: 아래 "검수 기준"을 통과할 때까지 고쳐서 다시 만든다.
6. 기록: `node tools/export.mjs <id>` → `posts/<날짜>-<id>/` 커밋. 결과물은 이 폴더에 쌓인다.
7. 게시는 사용자 확인 뒤에만 한다.

## API

서버: `node server.mjs` → http://localhost:4710. 본문은 JSON(UTF-8). 윈도우 curl은 한글이 깨지니 파일로 보내거나(`-d @body.json`) 스크립트로 보낸다.

| 호출 | 하는 일 |
|---|---|
| `POST /api/new` | 작업 만들기 → `{project:{id}}` |
| `POST /api/rename {id,name}` · `/api/duplicate {id}` · `/api/delete {id}` | 이름·복제·삭제(휴지통) |
| `GET /api/project?id=` | 작업 전체 + 진행 상태(`job`) |
| `POST /api/update {id, …}` | `links`(레퍼런스 주소 배열), `perf`(`{a:{views,likes,comments,saves,shares}}`), `info`(사실 메모), `materials`(출처 주소 배열), `profile`, `agent`(`{topic,account,ego,count}`), `format`(`solo`/`dialog`), `voice`, `speed`, `covers`, `cover`, `staging`, `finalLines` |
| `PUT /api/upload?id=&name=` | 파일 올리기(본문 = 파일) |
| `POST /api/refan {id}` | 레퍼런스 정밀 분석 |
| `POST /api/analyze {id}` | 기획(공식·대본·표지 문구·게시 글) |
| `POST /api/thumbs {id}` | 표지 후보 그리기 |
| `POST /api/render {id}` | 영상 제작 + 셀프 피드백 |
| `POST /api/capcut {id}` | 캡컷 초안 |
| `GET /api/prompt?id=` | 에이전트용 지시문 |
| `GET /api/profiles` · `/api/voices` · `/api/theory` · `/api/assets?q=` | 프로필·목소리·이론·보관함 |

오래 걸리는 호출은 바로 돌아오고 `work/<id>/job.json`의 `state`가 `running` → `done`/`error`로 바뀐다. 2초마다 확인한다.
AI 답이 필요한 단계에서 `claude` 명령이 없으면 `work/<id>/ai_request_<이름>.md`가 생긴다. 그 파일을 읽고 맨 아래 형식대로 `ai_result_<이름>.json`을 쓰면 이어서 진행된다.

## 검수 기준

사람이 만들고 말하고 편집한 것처럼 보일 때만 통과시킨다. 하나라도 걸리면 고쳐서 다시 만든다.

- 화면: 프레임을 직접 본다. 글자가 잘리거나 겹침, 뜬금없는 확대·흔들림·효과, 레퍼런스에 없는 장식, 계정 이름·쪽 번호·진행 막대가 있으면 탈락.
- 타이밍: 자막이 말보다 먼저 나오거나 늦음, 장면 전환이 문장 중간에 걸림.
- 음성: `out/tts/check.json`의 받아쓰기를 대본과 대조한다. 틀린 발음, 문장마다 목소리가 달라짐, 책 읽는 억양이면 탈락.
- 말투: 우리가 평소에 안 쓰는 표현("댓글에 놓을게요", "~을 만나 보세요"), 번역 투, 문어체.
- 사실: 사실 메모에 없는 숫자·날짜·조건.
- 권리: 영상에 쓴 자료 중 license가 "확인 필요"인 것은 목록으로 사용자에게 알린다.

## 한 편 만드는 순서

1. 서버 켜기: `node server.mjs` (http://localhost:4710). 이미 켜져 있으면 그대로 쓴다.
2. 작업 만들기: `POST /api/new` → `id`. 이름은 `POST /api/rename {id,name}`.
3. 자료 넣기: `PUT /api/upload?id=&name=` (사진·영상·로고), `POST /api/update {id, profile, links, materials, info}`.
   - `info`(사실 메모)에는 출처가 있는 사실만 적는다. 대본은 여기 적힌 것만 쓴다.
4. 기획: `POST /api/analyze {id}` → `work/<id>/job.json`이 `ai_request_plan.md`를 기다리면
   그 파일을 읽고 `work/<id>/ai_result_plan.json`을 쓴다. 형식은 요청 파일 맨 아래.
5. 제작: `POST /api/render {id}` → 끝나면 `ai_request_feedback.md`도 같은 방식으로 답한다.
6. 확인: 완성 영상 프레임 몇 장을 직접 보고, `ffprobe`로 1080×1920·음성 포함을 확인한다.
7. 기록: `node tools/export.mjs <id>` 로 `posts/<날짜>-<id>/`에 대본·표지·게시 글·수치를 내보내고 커밋한다.
   영상 파일(mp4)과 `work/`는 커밋하지 않는다.

## 분석 → 썸네일

- 분석 탭(`POST /api/refan {id, perf}`): 성과 수치(조회·저장·공유)를 먼저 적는다. 조회 1,000 미만이면 "왜 안 됐는지"로 분석한다.
  첫 3초는 전체 프레임(`refs/<키>/hook/`)과 화면이 바뀐 시각(0.01초 단위)을 보고, 성공 공식 18·카피 7·후킹·형식 7·셀링포인트 17에 맞춰 적는다. 이론 목록은 `pipeline/refan.mjs`의 `THEORY`.
- 분석 결과(가져올 것·뺄 것·표지 공식)는 기획(`/api/analyze`)에 자동으로 넘어간다. 분석을 먼저 하고 기획한다.
- 썸네일 탭(`POST /api/thumbs {id, covers, bg}`): 표지 문구 후보를 전부 그려 고른다. 글자는 화면 가운데 높이에 크게(프로필 격자에서 잘리지 않게).

## 음성

- 기본 목소리는 Chatterbox Multilingual V3 음성 복제(`pipeline/tts_chatterbox.py`, 환경 `tools/cb`, 공식 저장소 최신판 — PyPI 0.1.7에는 V3가 없다). `voices.json`에서 `engine: "chatterbox"`. 유료 API·외부 서버 없이 이 PC에서 돈다.
  - 화자마다 참조 WAV로 화자 프로필을 등록하고, 문장마다 억양이 다른 후보 2개(exaggeration 0.48 / 0.68)를 만들어 ① 받아쓰기와 대본 일치 ② 그 화자와의 유사도(다른 화자와의 차이) ③ 높낮이 폭이 너무 평평하거나 과하지 않음 으로 하나를 고른다. 둘 다 일치 0.85 미만이면 시드를 바꿔 2개씩 두 번 더 만든다.
  - 말머리·말끝: 앞 35ms·뒤 65ms 여유와 8ms 페이드를 남기고 자른다. 문장 안쪽 호흡은 건드리지 않는다.
  - 문장 사이 쉼: 중점 레퍼런스 영상의 쉼 길이에서 추정(0.16~0.30초)해 `out/tts/gaps.json`에 적는다. 질문 뒤 답은 ×0.85, 그 밖은 ×1.10. `produce.mjs`는 이 값을 쓰고, 화자가 바뀌는 자리는 최소 0.2초를 지킨다. 화자 전환을 이보다 줄이지 않는다(앞말이 끊기고 기계음이 난다).
  - `out/tts/check.json`의 `review: true`(일치 0.85 미만 또는 화자 차 0.03 미만)는 들어 봐야 하는 문장이다. 자동 점수를 "들어 보니 자연스럽다"로 보고하지 않는다. 자연스러움은 사람이 들어서만 판정한다.
- 이전 엔진 Qwen3-TTS(`pipeline/tts_qwen.py`, 환경 `tools/qw`, `engine: "qwen"`)는 남겨 둔다(`orca-*-qwen`). CPU float32로만 돌린다. 그래픽카드 bfloat16은 목소리 높이·음색이 달라진다(실측 237Hz → 188Hz). Chatterbox가 실패하면 여기로 넘어간다.
- 사용자가 버린 음성은 다시 쓰지 않는다: `POST /api/voice-reject {id}`(또는 `python pipeline/voice_reject.py <lines.json> <참조.wav>`)가 그 문장들의 보관 음성을 지우고 `learn/voice_rejects.json`("목소리|문장" → 횟수)에 적는다. 횟수가 시드와 보관 키에 들어가서 다음 제작에서는 전과 다른 음성이 나온다. 이 파일은 커밋한다.
- 설명하는 문장은 해설자(analyst) 목소리로 읽는다. 진행자(host) 목소리는 짧은 질문에만 쓴다 — 진행자 목소리로 긴 설명을 읽힌 음성은 사용자가 버렸다(2026-12-18).
- 한두 낱말짜리 토막 문장("코다이.")은 앞 문장에 붙여 한 번에 읽힌다.
- 만든 음성은 `voice/cache/`에 보관한다(참조 음성·속도·문장이 같으면 재사용). 대본을 고치면 고친 문장만 새로 만든다.
- 음성 묶음(ChatGPT 등에서 받은 zip): `node tools/voicepack.mjs add <zip|폴더> [이름]` → `voicepacks/<이름>/`에 참조 음성·대본·설정을 넣고 `voices.json`에 등록, 기본 목소리와 2인 대화 역할로 지정한다. 그대로 커밋한다. 새로 받은 PC에서는 `node tools/voicepack.mjs sync`. 묶음 안의 스크립트는 실행하지 않고 참고용으로만 둔다.
- 2인 대화: 작업의 `format`이 `dialog`면 목소리가 둘이다(질문만 진행자, 나머지는 해설자). 문장별 화자는 `plan[].turns[].voice`(`host`/`analyst`), 어느 목소리인지는 `voices.json`의 `roles`. 자막은 화자·강조와 상관없이 한 가지 모양이다(색이 문장마다 바뀌는 것을 사용자가 싫어했다).
- 다른 엔진: 구글 Gemini 음성(`pipeline/tts_google.py`, `GEMINI_API_KEY`, 무료 한도 하루 10번 안팎 — 시험 삼아 여러 번 부르지 않는다. 말투 지시는 영어로 쓰고 `#### TRANSCRIPT` 뒤에 대본), GPT-SoVITS(`pipeline/tts_gs.py`), edge-tts(마지막 대비책). 목소리마다 `voices.json`의 `engine`으로 정한다.
- 작업마다 기획 화면에서 목소리와 속도를 바꿀 수 있다(`POST /api/update {voice, speed}`).
- 숫자·약어는 `pipeline/ko_text.py`의 `speakable()`이 한글 읽기로 바꾼다. 잘못 읽는 말은 거기 `WORDS`에 추가한다.
- 파이토치는 2.6(cu124) 고정. 그래픽 드라이버가 오래돼 최신판은 그래픽카드를 못 잡는다.

## 기획 원칙

- **대본 방향은 `learn/script_style.md`가 먼저다.** 사용자가 직접 고친 대본에서 뽑은 전개·말투 규칙이고, 기획 프롬프트 맨 앞에 들어간다. 아래 원칙과 부딪히면 그쪽을 따른다.
- 사용자가 대본(문장·제목·고정댓글)을 고치고 제작하면, AI 초안(`aiDraft`)과 고친 것이 `learn/script_edits.json`에 자동으로 쌓이고 최근 3건이 기획 프롬프트에 예시로 들어간다. 새로 고친 것에서 방향이 더 보이면 `script_style.md`에 한 줄씩 보탠다. 이 두 파일은 커밋한다.
- 셀프 피드백의 '수정 대본'도 `script_style.md`를 따른다. 적용 버튼으로 넣은 수정 대본은 AI가 쓴 것이므로 `learn/`에 사용자 수정으로 기록하지 않는다.
- 대본을 고친 뒤 제작하면 고친 문장에 맞게 화면 글·장면·자료·화자를 다시 짠다(`POST /api/restage {id}`, 제작 때 자동). 문장은 건드리지 않는다.

- 캐릭터는 기본으로 쓰지 않는다. 두 입장이 맞서는 구도가 아니면 전달이 안 될 때만 쓴다.
- 표지 문구 후보는 유형이 다른 4개(정밀 분석의 표지 공식·첫 화면·훅 카피·약점을 모두 반영). 사실 메모에 있는 숫자·이름만, 내용에 없는 약속 금지.
- 첫 문장은 표지 문구와 같은 약속을 2초 안에 다시 건다.
- "이 계정을 팔로우하면 계속 얻는 것"을 마지막 문장·설명·고정댓글에 넣는다.
- 제목·설명·해시태그·고정댓글까지 한 번에 만든다.
- 사실 메모에 없는 숫자·날짜·조건은 만들지 않는다. 필요하면 ○○로 비우고 `unverified`에 적는다.

## 자료(에셋) 수집과 보관함

- 먼저 보관함에서 찾는다: `node tools/assets.mjs find "스마트폰 손"`. 있으면 `use <에셋id> <작업id>`로 가져온다.
- 없으면 에고 브라우저로 구해 온다. 처음부터 레퍼런스와 가장 비슷한 종류의 사진·영상·음악을 구해 영상 제작에 쓴다. 내용은 비슷하되 같은 장면·문구를 베끼지 않는다.
- 쓸 수 있는 것
  - 상업적 이용 허용 표시가 있는 저작물: Unsplash(Unsplash+ 제외)·Pexels·Pixabay, CC0·CC BY(출처 표기), 유튜브 오디오 보관함·Pixabay Music 같은 무료 음원
  - 아이콘·도형: Tabler(MIT), Lucide(ISC), Google Material Symbols(Apache-2.0)
  - 브랜드 로고: 그 회사 공식 사이트나 브랜드 자료실에서. 그 브랜드를 가리키는 용도로만, 변형 없이.
  - 생성형 AI로 만든 이미지: AI 티(뭉개진 글자, 매끈한 피부, 과한 광택)가 나면 버린다.
  - 유명인·밈: 사용자가 허용했다. 다만 license를 "확인 필요"로 적어 검수 목록에 뜨게 한다.
- 쓰지 않는 것: 출처·라이선스를 알 수 없는 이미지, 핀터레스트·구글 이미지 검색 결과 그대로, 뉴스 사진, 남의 릴스 화면 그대로, 유료 음원.
- 구한 자료는 바로 보관함에 넣는다: `node tools/assets.mjs add <파일> --kind photo --tags "…" --source <원본 주소> --license Unsplash`.
- 제작할 때 쓴 자료는 자동으로 보관함에 남고, 어느 작업에 썼는지 기록된다. 라이선스가 "확인 필요"인 것은 게시 전에 출처를 채운다.
- 레퍼런스가 쓴 화면 요소(로고·아이콘·화면 캡처·사진)의 종류와 쓰임새를 보고 같은 자리에 같은 종류를 넣는다.

## 배경음·효과음

- 제작 때 레퍼런스마다 소리를 잰다(`pipeline/audio_ref.py` → `refs/<키>/audio.json`): 배경음 유무, 말보다 몇 dB 작은지, 박자(BPM)·밝기, 컷 전환에 효과음을 넣은 비율, 효과음 시각.
- 배경음 크기는 목소리 평균보다 12~16.5dB 작게(실제로 재서 맞춘다). 18dB는 작다는 피드백이 있었다.
- `pipeline/sound.mjs`가 보관함(`kind: music/sfx`)에서 중점 레퍼런스와 박자·밝기가 가장 가까운 곡을 고르고, 레퍼런스가 컷 전환의 절반 이상에 소리를 넣었으면 장면 전환마다 휙 소리, 첫 화면·인용에 팝, 목록 항목에 클릭, 큰 숫자에 알림음을 넣는다. 말할 때는 배경음이 자동으로 내려간다. 고른 이유는 제작 기록과 `soundUsed`에 남는다.
- 음악·효과음 태그: 곡은 `bpm:<숫자>`, `bright:<Hz>`, `title:<제목>`, 효과음은 `role:transition|pop|tick|ding`. 새로 넣을 때 이 태그를 붙인다.
- 출처: Mixkit 무료 음악·효과음(상업적 이용·SNS 영상 허용, TV·게임·음반은 안 됨, https://mixkit.co/license/). Pixabay Music·유튜브 오디오 보관함도 쓸 수 있다. 인스타그램 앱 음악 목록의 곡은 파일로 넣지 않는다.
- 끄기: `POST /api/update {id, sound:{off:true}}`, 곡 지정: `sound:{bgm:"<에셋id>"}` 또는 `"none"`, 효과음만 끄기: `sound:{sfx:false}`.
- 보관함의 mp3·wav는 커밋되지 않는다(.gitignore). 새 PC에서는 `index.json`의 `source`에서 다시 받는다.

## 화면 원칙

- 영상 위에 계정 이름·쪽 번호·진행 막대·작은 안내 글씨를 넣지 않는다.
- 로고와 아이콘은 박스 없이(`place: "logo"`), 화면 캡처만 카드로(`place: "card"`).
- 마무리 장면은 로고 + 한 줄 + 주소.
- 본문은 소식·팁, 광고는 마지막 문장 하나.

## 게시

- 인스타그램 게시·수정·댓글은 사용자가 확인한 뒤에만 한다.
- 올린 뒤에는 보고서 화면에서 실제 성과를 읽어 피드백을 남긴다.

## 캡컷

- 더보기 → 캡컷 내보내기(`POST /api/capcut`, `pipeline/capcut.mjs`): 이 PC 캡컷의 기존 초안 하나를 틀로 복사해, 완성 영상을 장면마다 잘라 놓은 초안을 만든다. `work/<id>/out/capcut/`에도 남고, 자막은 그 안 `media/subtitles.srt`.

## 고친 뒤

- `pipeline/`이나 `server.mjs`를 고치면 서버를 다시 켠다(모듈이 캐시된다).
- 이름·로고는 `web/brand.js` 한 곳.
