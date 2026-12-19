# benchmarketing

레퍼런스 릴스를 모아 분석하고, 그 공식을 반영한 릴스를 만드는 도구(Reel Studio).

- 실행: `node server.mjs` → http://localhost:4710 (윈도우: `릴스제작기_실행.bat`)
- 에이전트에게 맡길 때: [AGENTS.md](AGENTS.md) 를 읽게 한다. 소재 화면의 에이전트 카드에서 지시문을 복사해 붙여 넣어도 된다.
- 결과물 기록: `posts/`

## 다른 사람이 쓸 때

틀만 제공한다. 각자 저장소를 받아 자기 PC에서, 자기 에이전트로 돌린다.

1. 저장소를 받고 그 폴더에서 `npm install` → `node server.mjs` → http://localhost:4710
2. 자기 에이전트(Claude Code 등)에게 [AGENTS.md](AGENTS.md)를 읽게 한다. 기획·분석은 그 PC에 로그인된 `claude` 명령으로 돈다(별도 API 키 없음).
3. 내 브랜드·말투·색은 `profiles/`, 목소리는 `voices.json`, 이름·로고는 `web/brand.js`에서 바꾼다.

필요한 것: Node 20+, Python 3.11+, ffmpeg, yt-dlp, Microsoft Edge, 그래픽카드(음성 생성; 없으면 느리다).

## 버셀

화면만 올라간다. 배포된 주소에서는 작업 화면 대신 자기 에이전트에게 붙여 넣을 시작 지시문이 나온다. 릴스 제작은 각자 PC에서 돈다.
설정은 `vercel.json`에 있다. 프로젝트의 Root Directory는 비워 둔다(저장소 최상위).
