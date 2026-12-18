// 이 PC의 서버(4710)를 밖에서 들어올 수 있게 연다 — cloudflared 가 깔려 있어야 한다(계정 없이 되는 임시 주소)
//   node tools/tunnel.mjs            주소를 띄우고 vercel.json 의 서버 주소를 그 주소로 바꾼다
// 임시 주소는 켤 때마다 바뀐다. 바뀌면 vercel.json 을 커밋·푸시해 버셀이 다시 배포하게 한다.
// 주소를 고정하려면 Cloudflare 계정의 이름 있는 터널을 쓰고 vercel.json 에 그 주소를 한 번만 적는다.
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const F = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "vercel.json");
const p = spawn("cloudflared", ["tunnel", "--url", "http://localhost:" + (process.env.PORT || 4710)], { stdio: ["ignore", "pipe", "pipe"] });
let done = false;
const see = d => { const s = String(d), m = /https:\/\/([a-z0-9-]+\.trycloudflare\.com)/.exec(s); if (m && !done) { done = true;
  writeFileSync(F, readFileSync(F, "utf8").replace(/https:\/\/[^/"]+\//g, `https://${m[1]}/`)); console.log(`주소: https://${m[1]}\nvercel.json 을 이 주소로 바꿨습니다. 커밋·푸시하면 버셀에 반영됩니다.`); } };
p.stdout.on("data", see); p.stderr.on("data", see);
p.on("error", e => { console.error("cloudflared 를 찾을 수 없어요: " + e.message); process.exit(1); });
p.on("exit", c => process.exit(c ?? 0));
