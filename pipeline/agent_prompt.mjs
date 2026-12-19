// 소재 화면의 "에이전트 프롬프트": 이 대화 맥락이 없는 어떤 에이전트에게 붙여 넣어도
// 한 편을 끝까지 만들 수 있게 한 짧은 지시문. 자세한 규칙은 AGENTS.md 한 곳에만 둔다.
export function agentPrompt(P, origin = "http://localhost:4710", root = "reel-maker") {
  const a = P.agent || {}, v = (x, d) => (x && String(x).trim()) || d;
  const account = v(a.account, "[참고할 인스타그램 계정 주소]"), topic = v(a.topic, "[내 주제·키워드]"), ego = v(a.ego, "[내 ego 프로필 이름]"), n = v(a.count, "3");
  return `인스타그램 릴스 한 편을 만들어 줘. 화면의 빈칸은 사람이 아니라 네가 채운다.

- 이 도구 폴더(${root})의 AGENTS.md 를 먼저 읽고 그 순서와 기준대로 한다.
- 도구: reel (안 보이면 그 폴더에서 node tools/reel.mjs help)
- 작업 id: ${P.id}. next 부터 부른다. 화면: ${origin}
- 주제·키워드: ${topic}
- 참고할 계정: ${account}
- ego 브라우저 프로필: "${ego}". 인스타그램이 로그인돼 있다. 비밀번호·인증번호는 입력하지 않는다.
- 레퍼런스: 중점 1개 + 관련 ${n}개 안팎

끝나면 완성 영상 경로, 제목·설명·해시태그·고정댓글, 쓴 레퍼런스와 성과 수치, 확인이 필요한 항목을 보여 주고 게시 여부를 물어봐 줘. 올리기·수정·댓글은 내가 확인한 뒤에만.`;
}
