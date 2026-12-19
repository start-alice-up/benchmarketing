# benchmarketing

레퍼런스 릴스를 모아 분석하고, 그 공식을 반영한 릴스를 만드는 도구(Reel Studio).

만드는 것은 클로드, 고치고 지켜보는 것은 사람이다.

- 클로드: 이 폴더에서 Claude Code를 열고 "○○ 주제로 릴스 만들어 줘". `reel` 도구(`.mcp.json`)로 조사 · 입력 · 제작 · 검수를 한다. 처음 한 번 도구 사용 승인을 묻는다.
- 사람: http://localhost:4710 화면에서 글을 고치고 "기록" 칸에 부탁을 남긴다. 클로드가 고친 내용을 받아 이어서 만든다.
- 다른 에이전트: [AGENTS.md](AGENTS.md)를 읽게 한다. 같은 도구를 `node tools/reel.mjs help`로 쓴다.
- 화면만 띄울 때: `node tools/reel.mjs open`
- 서버만 켤 때: `node server.mjs` (윈도우: `릴스제작기_실행.bat`)
- 결과물 기록: `posts/`
- ego 브라우저 프로필 설정: [docs/에고설정.md](docs/에고설정.md)
- 한 편에 걸리는 시간: [docs/걸리는시간.md](docs/걸리는시간.md)

## 다른 사람이 쓸 때

틀만 제공한다. 각자 저장소를 받아 자기 PC에서, 자기 에이전트로 돌린다.

1. 저장소를 받고 그 폴더에서 차례로:
   - `npm install`
   - `node tools/setup.mjs` — 빠진 프로그램을 알려 주고, 음성 엔진과 무료 음악·효과음을 받는다(처음 한 번, 수 GB)
   - `node tools/voice.mjs add <녹음 파일> <이름>` — (선택) 내 목소리 등록. 없으면 기본 음성으로 만든다(한 사람이 5~12초 또렷하게 말한 녹음)
   - `node server.mjs` → http://localhost:4710
2. 이 폴더에서 자기 에이전트(Claude Code 등)를 열고 주제를 말한다. 기획·분석은 그 PC에 로그인된 `claude` 명령으로 돈다(별도 API 키 없음).
3. 처음 켜면 화면이 계정 이름, 어떤 계정인지, 끝 광고(선택)를 묻는다. 나중에 바꿀 때는 에이전트에게 말한다.
4. 더 바꾸고 싶으면: 브랜드·말투·색은 `profiles/`, 목소리는 `voices.json`, 이름·로고는 `web/brand.js`에서 바꾼다.

필요한 것: 윈도우, Node 20+, Python 3.11 또는 3.12, ffmpeg, yt-dlp, Microsoft Edge, 그래픽카드(음성 생성; 없으면 느리다).

## 버셀

화면만 올라간다. 배포된 주소에서는 작업 화면 대신 자기 에이전트에게 붙여 넣을 시작 지시문이 나온다. 릴스 제작은 각자 PC에서 돈다.
설정은 `vercel.json`에 있다. 프로젝트의 Root Directory는 비워 둔다(저장소 최상위).
