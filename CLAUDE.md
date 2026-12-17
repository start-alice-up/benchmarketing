# Reel Studio — 에이전트 작업 안내

서버 없이 이 PC에서 에이전트(Claude Code 등)가 릴스를 만들고, 결과를 커밋해 남긴다.
화면(`web/`)은 결과를 보는 용도이고, 기획·제작은 아래 순서로 에이전트가 돌린다.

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

## 기획 원칙

- 캐릭터는 기본으로 쓰지 않는다. 두 입장이 맞서는 구도가 아니면 전달이 안 될 때만 쓴다.
- 표지 문구 후보는 유형이 다른 3개. 사실 메모에 있는 숫자·이름만, 내용에 없는 약속 금지.
- 첫 문장은 표지 문구와 같은 약속을 2초 안에 다시 건다.
- "이 계정을 팔로우하면 계속 얻는 것"을 마지막 문장·설명·고정댓글에 넣는다.
- 제목·설명·해시태그·고정댓글까지 한 번에 만든다.
- 사실 메모에 없는 숫자·날짜·조건은 만들지 않는다. 필요하면 ○○로 비우고 `unverified`에 적는다.

## 게시

- 인스타그램 게시·수정·댓글은 사용자가 확인한 뒤에만 한다.
- 올린 뒤에는 보고서 화면에서 실제 성과를 읽어 피드백을 남긴다.

## 고친 뒤

- `pipeline/`이나 `server.mjs`를 고치면 서버를 다시 켠다(모듈이 캐시된다).
- 이름·로고는 `web/brand.js` 한 곳.
