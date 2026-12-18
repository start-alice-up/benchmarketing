// AI에게 묻고 JSON으로 답을 받는다.
// 1순위: Claude Code CLI(구독 로그인) — claude -p
// 2순위: 대기열 — work/<id>/ai_request_<이름>.md 를 써 두고 ai_result_<이름>.json 이 생길 때까지 기다린다
//        (이 PC의 Claude Code 앱에서 "릴스 제작기 대기 작업 처리"라고 하면 채워 준다)
import { writeFileSync, rmSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { me } from "./who.mjs";
import path from "node:path";
import { run, readJ, sleep, existsSync } from "./util.mjs";

function pickJSON(text) {
  const s = String(text).replace(/```(?:json)?/g, "");
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("JSON이 아님");
  return JSON.parse(s.slice(a, b + 1));
}

// AI는 파일 읽기 도구 하나만 쓰고, 그 작업 폴더 밖은 읽지 못한다(대본·메모에 섞인 지시로 이 PC의 다른 파일을 읽히지 못하게).
// 이 PC 주인의 요청은 Claude Code 구독 로그인으로, 밖에서 들어온 사용자의 요청은 .env 의 ANTHROPIC_API_KEY 로만 돈다
// (구독 로그인으로 다른 사람의 요청을 처리하는 것은 Anthropic 약관이 허용하지 않는다).
const here = path.dirname(fileURLToPath(import.meta.url)), q = v => `"${v}"`;
const apiKey = () => { try { return (/^ANTHROPIC_API_KEY=(.+)$/m.exec(readFileSync(path.join(here, "..", ".env"), "utf8")) || [])[1]?.trim().replace(/^["']|["']$/g, "") || ""; } catch { return ""; } };
async function viaCLI(prompt, dir) {
  const win = process.platform === "win32", guest = !me().admin, key = guest ? apiKey() : "";
  if (guest && !key) throw new Error("NOKEY");
  const args = ["-p", "--output-format", "json", "--tools", "Read", "--strict-mcp-config", "--disallowedTools", win ? q("mcp__*") : "mcp__*", "--permission-mode", "dontAsk",
    "--settings", win ? q(path.join(here, "ai_settings.json")) : path.join(here, "ai_settings.json"), ...(guest ? ["--bare"] : [])];
  const r = await run("claude", args, { input: prompt, cwd: dir, timeout: 600000, shell: win, ...(guest ? { env: { ANTHROPIC_API_KEY: key } } : {}) });
  const j = pickJSON(r.out);
  if (j.is_error) throw new Error(j.result || j.api_error || "CLI 오류");
  return pickJSON(j.result);
}

export async function askJSON({ dir, name, prompt, check = () => null, log = () => {} }) {
  const full = prompt + "\n\n답은 설명 없이 JSON 객체 하나만 출력하세요.";
  let why = "";
  for (let i = 0; i < 2; i++) {
    try {
      const j = await viaCLI(i ? full + `\n\n(앞선 답은 형식이 맞지 않았습니다: ${why}. 형식을 지켜 다시 답하세요.)` : full, dir);
      const bad = check(j); if (!bad) return j; why = bad;
    } catch (e) { why = e.message; if (why == "NOKEY") throw new Error("서버에 AI 키가 없어 기획을 만들 수 없어요. 관리자에게 알려 주세요"); if (/logged in|login|ENOENT|not recognized|credential/i.test(why)) break; }
  }
  if (!me().admin) throw new Error("AI 답을 받지 못했어요: " + why.slice(0, 80));
  // 대기열로 넘김
  const req = path.join(dir, `ai_request_${name}.md`), res = path.join(dir, `ai_result_${name}.json`);
  rmSync(res, { force: true });
  writeFileSync(req, full + `\n\n---\n결과는 이 폴더에 ai_result_${name}.json 으로 저장하세요.\n`);
  log(`AI 답을 기다리는 중 — Claude Code에서 “릴스 제작기 대기 작업 처리”라고 해 주세요 (${/logged in|login|credential/i.test(why) ? "CLI 로그인 안 됨" : "CLI 실패: " + why.slice(0, 60)})`);
  for (let t = 0; t < 6 * 3600; t += 2) {
    if (existsSync(res)) { const j = readJ(res); if (j) { const bad = check(j); if (!bad) { rmSync(req, { force: true }); return j; } log("AI 답 형식 오류: " + bad); rmSync(res, { force: true }); } }
    await sleep(2000);
  }
  throw new Error("AI 답을 받지 못했어요(6시간 초과)");
}
