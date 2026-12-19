// 에셋 보관함 명령
//   node tools/assets.mjs find "창고 재고" [--kind photo]
//   node tools/assets.mjs add <파일> --kind photo --tags "창고,재고" --source <주소> --license Unsplash --author <이름> --url <파일 바로 받는 주소>
//   node tools/assets.mjs use <에셋id> <작업id>
//   node tools/assets.mjs list
import path from "node:path";
import { fileURLToPath } from "node:url";
import { find, add, use, list, licensed } from "../pipeline/assets.mjs";

const [cmd, ...rest] = process.argv.slice(2);
const opt = {}, pos = [];
for (let i = 0; i < rest.length; i++) rest[i].startsWith("--") ? (opt[rest[i].slice(2)] = rest[++i]) : pos.push(rest[i]);
const row = a => `${a.id}  ${a.kind.padEnd(5)}  ${licensed(a) ? "✓" : "?"} ${String(a.license).padEnd(12)}  쓰임 ${(a.used || []).length}  ${a.file}  [${(a.tags || []).join(", ")}]`;
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

if (cmd == "find") console.log(find(pos.join(" "), opt.kind).map(row).join("\n") || "없음");
else if (cmd == "list") console.log(list().map(row).join("\n") || "없음");
else if (cmd == "add") console.log(row(add(pos[0], { kind: opt.kind, tags: (opt.tags || "").split(",").map(s => s.trim()).filter(Boolean), source: opt.source, license: opt.license, author: opt.author, url: opt.url, name: opt.name, project: opt.project })));
else if (cmd == "use") console.log(use(pos[0], path.join(root, "work", pos[1]), pos[1]));
else console.log("find | list | add | use");
