// 사용자(초대 코드) 관리 — users.json 은 커밋하지 않는다
//   node tools/user.mjs add <이름>     새 사용자 + 초대 코드
//   node tools/user.mjs list           목록(코드 포함)
//   node tools/user.mjs reset <id>     코드 새로 만들기(전 코드는 못 쓴다)
//   node tools/user.mjs remove <id>    지우기(작업 폴더는 남는다)
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const F = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "users.json");
const db = existsSync(F) ? JSON.parse(readFileSync(F, "utf8")) : { secret: randomBytes(32).toString("hex"), users: [] };
const code = () => randomBytes(9).toString("base64url"), save = () => writeFileSync(F, JSON.stringify(db, null, 1));
const [cmd, arg] = process.argv.slice(2);
if (cmd == "add") { const u = { id: "u" + randomBytes(4).toString("hex"), name: String(arg || "사용자").slice(0, 30), code: code() }; db.users.push(u); save(); console.log(`${u.name}\t${u.id}\t${u.code}`); }
else if (cmd == "list") { for (const u of db.users) console.log(`${u.name}\t${u.id}\t${u.code}`); if (!db.users.length) console.log("(없음)"); }
else if (cmd == "reset") { const u = db.users.find(x => x.id == arg); if (!u) throw new Error("없는 id"); u.code = code(); save(); console.log(`${u.name}\t${u.id}\t${u.code}`); }
else if (cmd == "remove") { db.users = db.users.filter(x => x.id != arg); save(); console.log("지움"); }
else console.log("add <이름> | list | reset <id> | remove <id>");
