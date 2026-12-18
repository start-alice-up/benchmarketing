// 공통 도구: 외부 프로그램 실행, JSON 읽고 쓰기
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";

// ffmpeg·yt-dlp(WinGet), claude(npm)가 새 셸에서도 잡히도록 PATH를 보탠다
const extra = [
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Links"),
  process.env.APPDATA && path.join(process.env.APPDATA, "npm"),
].filter(Boolean);
export const ENV = { ...process.env, PATH: extra.join(path.delimiter) + path.delimiter + (process.env.PATH || process.env.Path || ""), PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" };

export function run(cmd, args, { input, cwd, timeout = 0, shell = false, env = null } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env: env ? { ...ENV, ...env } : ENV, cwd, shell, windowsHide: true });
    let out = "", err = "", timer;
    if (timeout) timer = setTimeout(() => { p.kill(); reject(new Error(`${cmd} 시간 초과`)); }, timeout);
    p.stdout.on("data", d => (out += d));
    p.stderr.on("data", d => (err += d));
    p.on("error", e => { clearTimeout(timer); reject(e); });
    p.on("close", code => { clearTimeout(timer); resolve({ code, out, err }); });
    if (input !== undefined) p.stdin.end(input); else p.stdin.end();
  });
}
export async function must(cmd, args, opt) {
  const r = await run(cmd, args, opt);
  if (r.code !== 0) throw new Error(`${cmd} 실패: ${(r.err || r.out).trim().split("\n").slice(-3).join(" / ")}`);
  return r;
}
export const readJ = (f, d = null) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
export const writeJ = (f, v) => { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(v, null, 1)); };
export const pad = n => String(n).padStart(2, "0");
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export { existsSync };
