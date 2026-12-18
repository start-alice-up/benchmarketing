# benchmarketing

레퍼런스 릴스를 모아 분석하고, 그 공식을 반영한 릴스를 만드는 도구(Reel Studio).

- 실행: `node server.mjs` → http://localhost:4710 (윈도우: `릴스제작기_실행.bat`)
- 에이전트에게 맡길 때: [AGENTS.md](AGENTS.md) 를 읽게 한다. 소재 화면의 에이전트 카드에서 지시문을 복사해 붙여 넣어도 된다.
- 결과물 기록: `posts/`

## 여러 사람이 쓸 때 (이 PC가 제작 서버)

1. `reel-maker/.env` 파일에 아래 한 줄을 직접 넣는다. 없으면 밖에서 들어온 사용자의 분석·기획이 오류로 끝난다. 이 PC에서 직접 쓰는 것은 키 없이 된다(Claude Code 로그인 사용).

   ```
   ANTHROPIC_API_KEY=sk-ant-…
   ```

   키는 https://console.anthropic.com 에서 만든다(쓴 만큼 과금). `.env`는 커밋되지 않는다. 키를 채팅·문서·커밋에 붙이지 않는다.
2. 사용자마다 초대 코드를 만든다: `node tools/user.mjs add "이름"` (목록 `list`, 다시 만들기 `reset <id>`, 지우기 `remove <id>`)
3. 서버를 켜고(`node server.mjs`) 밖으로 연다: `node tools/tunnel.mjs` — 주소가 `vercel.json`에 적힌다. 임시 주소는 켤 때마다 바뀌므로 바뀌면 커밋·푸시한다.
4. 버셀: 이 저장소를 연결하고 Root Directory를 `reel-maker`로 지정한다.

자세한 규칙은 [AGENTS.md](AGENTS.md)의 "여러 사람이 쓰기".
