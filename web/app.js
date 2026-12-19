// 화면 로직. 데이터는 모두 로컬 서버(/api)에서 온다.
const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, "0");
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// AI가 쓴 문장은 <mark>·<br>·<span class="add">만 살린다
const rich = s => esc(s).replace(/&lt;(\/?mark|br\s*\/?|\/span)&gt;/g, "<$1>").replace(/&lt;span class=&quot;add&quot;&gt;/g, '<span class="add">');
const ms = (n, c = "") => `<span translate="no" class="notranslate ms ${c}">${n}</span>`;
let P = null, RUNS = [], CUR = null, PROFILES = [], POLL = null, ROUTE = "home", HOME_F = "", FB_F = "", PF_CUR = null;

$("logo").innerHTML = BRAND.logo; $("bname").textContent = BRAND.name; document.title = BRAND.name;

function toast(m, t = 2600) { const e = $("toast"); e.textContent = m; e.classList.add("on"); clearTimeout(e._h); e._h = setTimeout(() => e.classList.remove("on"), t); }
async function api(path, body) {
  // 대본을 보내는 요청에는 이 화면이 불러온 대본의 판 번호를 같이 보낸다(옛 화면이 새 대본을 덮어쓰지 않게)
  if (body && typeof P != "undefined" && P && body.id == P.id && (body.lines || body.finalLines || body.staging) && P.rev) body = { ...body, rev: P.rev };
  const r = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json", "x-by": "page" }, body: JSON.stringify(body) });
  const j = await r.json(); if (!r.ok || j.error) { if (/다른 곳에서 바뀌었어요/.test(j.error || "") && P) setTimeout(() => openRun(P.id), 50); throw new Error(j.error || r.statusText); }
  if (j.rev && P && body?.id == P.id) P.rev = j.rev; return j;
}
function ask({ title, msg = "", input = null, ok = "확인", danger = false }) {
  return new Promise(res => { const m = $("modal"), i = $("mInput"), o = $("mOk");
    $("mTitle").textContent = title; $("mMsg").textContent = msg; $("mMsg").hidden = !msg; i.hidden = input === null; i.value = input ?? ""; o.textContent = ok; o.classList.toggle("red", danger); m.hidden = false;
    if (input !== null) setTimeout(() => { i.focus(); i.select(); }, 30);
    const done = v => { m.hidden = true; o.onclick = $("mNo").onclick = i.onkeydown = null; res(v); };
    o.onclick = () => done(input !== null ? i.value.trim() : true); $("mNo").onclick = () => done(null);
    i.onkeydown = e => { if (e.key == "Enter") o.click(); if (e.key == "Escape") done(null); }; });
}
async function copyText(id) { try { await navigator.clipboard.writeText($(id).innerText.trim()); toast("복사됨"); } catch (e) { toast("복사 실패"); } }

// ── 이동 ──
const ALIAS = { make: "source", stats: "report", feedback: "report", kit: "publish" };
const NEED = ["source", "analysis", "thumb", "plan", "result", "report", "publish"];   // 작업이 있어야 열리는 화면
function go(r) { if (location.hash != "#" + r) location.hash = r; else route(); }
function route() {
  let r = location.hash.slice(1); r = ALIAS[r] || r; if (!$("p-" + r)) r = "home";
  if (NEED.includes(r) && !P) r = "home";
  ROUTE = r;
  document.querySelectorAll(".page").forEach(p => p.classList.toggle("on", p.id == "p-" + r));
  document.querySelectorAll("#nav a").forEach(a => { a.classList.toggle("on", a.dataset.r == r); a.classList.toggle("off", NEED.includes(a.dataset.r) && !P); });
  if (r != "result" && r != "analysis") document.querySelectorAll("video").forEach(v => v.pause());
  $("main").scrollTop = 0; drawNav(); if (r == "thumb") thFill();
}
// 왼쪽 메뉴의 순서 표시: 끝난 단계는 칠한 동그라미, 지금 도는 단계까지 선을 칠한다
let JOB = null; const JOB_AT = { refan: "analysis", analyze: "plan", restage: "plan", layout: "thumb", thumbs: "thumb", covers: "thumb", render: "result" };
function drawNav() { const done = !P ? {} : { source: (P.links || []).length, analysis: Object.keys(P.ra || {}).length, plan: (P.plan || []).length, thumb: (P.coverFiles || []).some(Boolean), result: outKey(), report: (P.fb || []).length };
  const as = [...document.querySelectorAll("#nav a.st")], at = JOB ? JOB_AT[JOB.step] : null, k = as.findIndex(a => a.dataset.r == at), reach = Math.max(k, as.findLastIndex(a => done[a.dataset.r]));
  as.forEach((a, i) => { const run = a.dataset.r == at; a.classList.toggle("run", run); a.classList.toggle("done", !run && !!done[a.dataset.r]); a.classList.toggle("fill", i > 0 && i <= reach); }); }
addEventListener("hashchange", () => { if (!HOSTED) route(); });
const landing = p => p.state == "done" ? "result" : (p.plan || []).length || p.state == "planned" ? "plan" : "source";

// ── 장면 썸네일 ──
const refKeys = () => Object.keys(P.vids || {}).filter(k => P.vids[k].role == "ref");
const outKey = () => Object.keys(P.vids || {}).find(k => P.vids[k].role == "out");
function seek(v, t) { if (ROUTE != "result") go("result"); setTimeout(() => { const el = $("v-" + v); if (!el) return; el.currentTime = t + 0.05; el.play().catch(() => {}); }, 60); }
function strip(v, a, cap) {
  const V = P.vids[v]; if (!V || !a || !a.length) return "";
  const multi = refKeys().length > 1 && V.role == "ref";
  return `<div class="strip${cap ? " cap" : ""}">${a.filter(i => V.cuts[i - 1] !== undefined).slice(0, 8).map(i => `<button class="shot" title="${(+V.cuts[i - 1]).toFixed(1)}s" onclick="seek('${v}',${V.cuts[i - 1]})">
    <img loading="lazy" src="${V.frames}/${pad(i)}.jpg" alt=""><span>${multi ? v.toUpperCase() : ""}#${i}</span>${cap && P.ref_an?.[v]?.cut_text?.[i - 1] ? `<em>${esc(P.ref_an[v].cut_text[i - 1])}</em>` : ""}</button>`).join("")}</div>`;
}
// "A#5~8", "#9·10" 같은 장면 번호 찾기
function cutRefs(text) {
  const out = {}, refs = refKeys(), re = /(?:([A-H])\s*)?#\s*(\d+(?:\s*[·,~\-–]\s*\d+)*)/g; let m;
  while ((m = re.exec(String(text)))) {
    const v = m[1] && P.vids[m[1].toLowerCase()] ? m[1].toLowerCase() : refs[0]; if (!v) continue;
    for (const part of m[2].split(/[·,]/)) { const [a, b] = part.split(/[~\-–]/).map(x => parseInt(x));
      for (let k = a; k <= (b || a) && k - a < 8; k++) (out[v] = out[v] || new Set()).add(k); }
  }
  return Object.entries(out).map(([v, s]) => [v, [...s].sort((x, y) => x - y)]);
}

// ── 공통 값 ──
const STATE = { new: "준비", analyzing: "분석 중", planned: "기획", rendering: "제작 중", done: "완성" };
const STATE_C = { new: "", analyzing: "b", planned: "y", rendering: "b", done: "g" };
const EXPRS = [["neutral", "보통"], ["angry", "화남"], ["worried", "곤란"], ["happy", "기쁨"], ["surprised", "놀람"], ["smug", "자신만만"]];
const PLACES = [["bg", "배경"], ["card", "카드"], ["logo", "로고"], ["full", "전체"]];
const MOTIONS = [["zoomin", "확대"], ["zoomout", "축소"], ["panleft", "왼쪽"], ["panright", "오른쪽"], ["panup", "위"], ["none", "고정"]];
const STYLES = [["normal", "보통"], ["bright", "밝게"], ["calm", "차분하게"], ["cute", "귀엽게"], ["heavy", "무겁게"]];
const SHAPES = [["blob", "둥근 몸"], ["box", "네모"], ["chip", "칩"], ["building", "건물"], ["coin", "동전"], ["person", "사람"]];
const HATS = [["", "없음"], ["cap", "야구 모자"], ["hardhat", "안전모"], ["crown", "왕관"], ["judge", "학사모"]];
const HAIRS = [["short", "짧은 머리"], ["side", "가르마"], ["long", "긴 머리"], ["bun", "올림머리"], ["bald", "민머리"]];
const CVOICES = [["male", "남 1"], ["female", "여 1"], ["third", "남 2"]];
const GRADE = { ok: ["잘 됨", "g", "check_circle"], mid: ["보완", "y", "error"], no: ["확인", "r", "cancel"] };
const opt = (list, cur) => list.map(([v, t]) => `<option value="${esc(v)}"${v == (cur ?? "") ? " selected" : ""}>${esc(t)}</option>`).join("");
const sentencesOf = h => String(h).replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/○+/g, " ").replace(/\s+/g, " ").replace(/\s+([.,!?])/g, "$1").trim().split(/(?<=[.?!])\s+/).filter(Boolean);
const castNow = () => P?.cast || {};   // 캐릭터는 기획에서 정했을 때만
const charArt = (c, ex = "neutral") => c.file ? `<img src="/work/${esc(P.id)}/src/${esc(c.file)}" alt="">` : c.img ? `<img src="/profiles/${esc(c.img)}" alt="">` : charSVG(c, ex, 0);

// ── 상단 바 ──
function drawTop() {
  $("pkName").textContent = P ? P.name : "선택";
  const c = $("stChip"); c.hidden = !P; if (P) { c.textContent = STATE[P.state] || ""; c.className = "chip " + (STATE_C[P.state] || ""); }
  $("moreBtn").style.visibility = P ? "visible" : "hidden";
}
function closeMenus(e) { if (!e || !e.target.closest(".picker")) $("pkMenu").hidden = true; if (!e || !e.target.closest(".more")) $("moreMenu").hidden = true; }
addEventListener("click", closeMenus);
addEventListener("keydown", e => { if (e.key == "Escape") closeMenus(); if (e.key == "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !document.activeElement.isContentEditable) { e.preventDefault(); togglePicker(true); } });
function togglePicker(open) { const m = $("pkMenu"); m.hidden = open === true ? false : !m.hidden; if (!m.hidden) { $("pkQ").value = ""; drawPicker(); setTimeout(() => $("pkQ").focus(), 20); } }
function toggleMore() { $("moreMenu").hidden = !$("moreMenu").hidden; }
function pickerList() { const q = $("pkQ").value.trim().toLowerCase(); return RUNS.filter(r => !q || r.name.toLowerCase().includes(q)); }
function drawPicker() { $("pkList").innerHTML = pickerList().map((r, i) => `<button class="mi${r.id == CUR ? " on" : ""}${i == 0 && $("pkQ").value ? " act" : ""}" onclick="openRun('${r.id}')">${ms("movie")}<span class="n">${esc(r.name)}</span><small>${STATE[r.state] || ""}</small></button>`).join("") || '<div class="empty">없음</div>'; }
function pickerKey(e) { if (e.key == "Enter") { const r = pickerList()[0]; if (r) openRun(r.id); } }

// ── 홈 ──
function drawHome() {
  const n = s => RUNS.filter(r => s.includes(r.state)).length;
  $("homeCards").innerHTML = [["전체", RUNS.length], ["완성", n(["done"])], ["기획", n(["planned"])], ["준비", n(["new"])]].map(([t, v]) => `<div class="kpi"><small>${t}</small><b>${v}</b></div>`).join("");
  const F = [["", "전체"], ["new", "준비"], ["planned", "기획"], ["done", "완성"]];
  $("homeFilter").innerHTML = F.map(([k, t]) => `<button class="chip${HOME_F == k ? " on" : ""}" onclick="HOME_F='${k}';drawHome()">${t}</button>`).join("");
  const rows = RUNS.filter(r => !HOME_F || r.state == HOME_F);
  $("homeTable").innerHTML = rows.length ? `<tr><th>이름</th><th>상태</th><th>프로필</th><th class="num">레퍼런스</th><th class="num">길이</th><th>피드백</th><th class="num">날짜</th><th></th></tr>` + rows.map(r => `<tr class="click${r.id == CUR ? " sel" : ""}" onclick="openRun('${r.id}')">
      <td>${esc(r.name)}</td><td><span class="chip ${STATE_C[r.state] || ""}">${STATE[r.state] || ""}</span></td><td>${esc(PROFILES.find(p => p.id == r.profile)?.name || "")}</td>
      <td class="num">${r.refs ?? ""}</td><td class="num">${r.dur ? (+r.dur).toFixed(1) + "초" : ""}</td>
      <td>${r.score ? `<span class="chips"><span class="chip g">${r.score[0]}</span><span class="chip y">${r.score[1]}</span><span class="chip r">${r.score[2]}</span></span>` : ""}</td>
      <td class="num">${esc(r.created || "")}</td>
      <td><div class="acts"><button class="ib s" title="이름 바꾸기" onclick="event.stopPropagation();renameRun('${r.id}')">${ms("edit")}</button><button class="ib s" title="복제" onclick="event.stopPropagation();dupRun('${r.id}')">${ms("content_copy")}</button><button class="ib s" title="삭제" onclick="event.stopPropagation();delRun('${r.id}')">${ms("delete")}</button></div></td></tr>`).join("")
    : '<tr><td class="empty">없음</td></tr>';
}

// ── 작업 화면 그리기 ──
function render() {
  drawTop(); drawHome();
  ["refList", "srcs", "statBox", "result", "fbList", "formula", "pairs", "finalScript", "resScript", "f10", "plan", "unv", "kitBox", "cast", "timeline", "score", "note", "fbFilter", "hook"].forEach(id => $(id).innerHTML = "");
  $("finalMeta").textContent = ""; $("dlBtn").hidden = true; $("tlCard").hidden = true; $("rsCard").hidden = true;
  if (!P) return route();
  drawAnalysis(); drawThumb(); drawVoice(); drawAgent();
  const V = P.vids || {}, refs = refKeys(), out = outKey(), lock = P.state != "new";

  // 소재
  $("refList").innerHTML = refs.length ? refs.map(k => `<div class="ref"><img src="${V[k].frames}/01.jpg" alt=""><div class="t"><b>${refs.length > 1 ? `<span class="chip ${k == refs[0] ? "b" : ""}">${k == refs[0] ? "중점" : "관련"}</span> ` : ""}${esc(V[k].who || V[k].title)}</b><small>${esc(V[k].meta)}</small>${P.ra?.[k] ? `<small>${esc([P.ra[k].verdict?.label, (P.ra[k].format?.types || []).join(" + ")].filter(Boolean).join(" · "))}</small>` : ""}<small><a href="${esc(V[k].link)}" target="_blank" rel="noopener">${esc(V[k].link)}</a></small></div></div>`).join("")
    : (P.links || []).map((l, i) => `<div class="ref"><div class="t"><b><span class="chip ${i ? "" : "b"}">${i ? "관련" : "중점"}</span> ${esc(l)}</b></div>${i ? `<button class="ib s" title="중점으로" onclick="mainLink(${i})">${ms("star")}</button>` : ""}<button class="ib s" title="빼기" onclick="removeLink(${i})">${ms("close")}</button></div>`).join("");
  $("profile").innerHTML = PROFILES.map(p => `<option value="${esc(p.id)}"${p.id == P.profile ? " selected" : ""}>${esc(p.name)}</option>`).join("");
  $("info").value = P.info || ""; $("materials").value = (P.materials || []).join("\n");
  $("srcs").innerHTML = (P.sources || []).map(n => { const u = `/work/${esc(P.id)}/src/${encodeURIComponent(n)}`, vid = /\.(mp4|mov|m4v|webm)$/i.test(n);
    return `<figure class="srct${/\.svg$/i.test(n) ? " svg" : ""}" title="${esc(n)}">${vid ? `<video src="${u}#t=0.5" muted preload="metadata"></video>` : `<img loading="lazy" src="${u}" alt="">`}<figcaption>${esc(n)}</figcaption></figure>`; }).join("");
  $("statBox").innerHTML = P.stats?.rows?.length ? `<tr><th></th>${P.stats.cols.map(c => `<th class="num">${esc(c)}</th>`).join("")}</tr>` + P.stats.rows.map(r => `<tr><td>${esc(r[0])}</td>${r.slice(1).map(c => Array.isArray(c) ? `<td class="num"><span class="chip ${c[1] == "good" ? "g" : c[1] == "warn" ? "y" : "r"}">${esc(c[0])}</span></td>` : `<td class="num">${esc(c)}</td>`).join("")}</tr>`).join("") : '<tr><td class="empty">없음</td></tr>';
  $("linkIn").disabled = lock; $("planBtn").disabled = !!(P.plan || []).length;

  // 기획
  $("f10").innerHTML = (P.f10 || []).length ? `<tr><th></th><th>공식</th><th>수식</th><th>근거</th></tr>` + P.f10.map(([n, eq, why], i) => `<tr><td class="idx top">${pad(i + 1)}</td><td class="top" style="white-space:nowrap"><b>${esc(n)}</b></td><td class="top"><code>${esc(eq)}</code></td><td class="top">${esc(why)}${cutRefs(why).map(([v, a]) => strip(v, a, 1)).join("")}</td></tr>`).join("") : '<tr><td class="empty">없음</td></tr>';
  $("unv").innerHTML = (P.unverified || []).length ? `<div class="banner">${ms("warning")}<div><b>확인 필요</b><ul>${P.unverified.map(x => `<li>${esc(x)}</li>`).join("")}</ul></div></div>` : "";
  const cast = castNow(), ck = Object.keys(cast);
  $("cast").innerHTML = ck.map(k => `<span class="castc">${charArt(cast[k])}${esc(cast[k].name || k)}</span>`).join("") || '<span class="chip">없음</span>';
  $("hook").innerHTML = P.hook || P.follow ? `<div class="card"><table class="tb">${[["레퍼런스 훅", P.hook?.ref], ["약점", P.hook?.weak], ["우리", P.hook?.fix], ["팔로우 이유", P.follow]].filter(x => x[1]).map(([k, v]) => `<tr><td style="width:120px;color:var(--tx2);white-space:nowrap">${k}</td><td>${esc(v)}</td></tr>`).join("")}</table></div>` : "";
  $("plan").innerHTML = (P.pairs || []).length ? P.pairs.map(([role, , , [, ol]], i) => { const f = (P.planF || [])[i] || [], pl = (P.plan || [])[i] || {}, m = pl.media || {}, sens = sentencesOf(ol);
    return `<tr><td class="idx">${pad(i + 1)}</td><td>
      <div class="chips" style="margin-bottom:6px"><span class="chip">${esc(role)}</span>${f.map(n => `<span class="chip b" title="${esc(P.f10?.[n - 1]?.[0] || "")}">공식 ${pad(n)}</span>`).join("")}</div>
      <p class="pline" contenteditable="true" data-i="${i}" onblur="saveLine(this)" oninput="later(this,saveLine)">${rich(ol)}</p>
      <div class="stage" onchange="saveStaging()">
        ${sens.map((sen, k) => { const tn = pl.turns?.[k] || {};
          return `<div class="turn">${sens.length > 1 ? `<small title="${esc(sen)}">${esc(sen)}</small>` : ""}<select class="sel" data-k="voice" title="목소리">${opt([["", "기본"], ["analyst", "해설자"], ["host", "진행자"]], tn.voice || "")}</select><select class="sel" data-k="speaker" title="캐릭터"${ck.length ? "" : " hidden"}>${opt([["", "해설"], ...ck.map(c => [c, cast[c].name || c])], tn.speaker ?? pl.speaker)}</select><select class="sel" data-k="expr" title="표정"${ck.length ? "" : " hidden"}>${opt(EXPRS, tn.expr || pl.expr || "neutral")}</select>
          ${k == sens.length - 1 ? `<select class="sel" data-k="file" title="사진·영상">${opt([["", "미디어 없음"], ...(P.sources || []).map(n => [n, n])], m.file)}</select><select class="sel" data-k="place" title="자리">${opt(PLACES, m.place || "bg")}</select><select class="sel" data-k="motion" title="움직임">${opt(MOTIONS, m.motion || "zoomin")}</select>` : ""}</div>`; }).join("")}
      </div></td></tr>`; }).join("") : '<tr><td class="empty">없음</td></tr>';
  $("formula").innerHTML = P.formula ? `<div class="banner" style="background:var(--blb);border-color:#d2e3fc">${ms("functions")}<code style="background:none">${esc(P.formula)}</code></div>` : "";
  const KEEP = { keep: "keep", swap: "swap", add: "addk" };
  $("pairs").innerHTML = (P.pairs || []).length ? `<tr><th></th><th>단계</th><th>레퍼런스</th><th>우리</th></tr>` + P.pairs.map(([role, why, ref, [ot, ol, oa], k, kt], i) => `<tr><td class="idx top">${pad(i + 1)}</td>
      <td class="top" style="width:18%"><b>${esc(role)}</b><br><small style="color:var(--tx2)">${esc(why)}</small></td>
      <td class="top" style="width:38%">${ref ? `<small style="color:var(--tx3)">${esc(ref[1])}</small><br>${rich(ref[2])}${strip(ref[0], ref[3])}` : "—"}</td>
      <td class="top"><small class="${KEEP[k] || ""}">${esc(kt)}${ot ? " · " + esc(ot) : ""}</small><br>${rich(ol)}${out ? strip(out, oa) : ""}</td></tr>`).join("") : '<tr><td class="empty">없음</td></tr>';

  // 결과
  const vidBox = k => { const x = V[k], o = x.role == "out";
    return `<div class="vid"><div class="lab"><span class="chip ${o ? "b" : ""}">${o ? "완성" : "레퍼런스" + (refs.length > 1 ? " " + k.toUpperCase() : "")}</span><b title="${esc(x.who)}">${esc(x.who)}</b><small>${(+x.dur).toFixed(1)}초 · ${x.cuts.length}컷</small></div><video id="v-${k}" src="${x.src}#t=0.5" controls playsinline preload="metadata" onerror="vidGone(this)"></video>${o ? '<div class="cover-busy">준비 중</div>' : ""}</div>`; };
  if (!out && JOB) setTimeout(drawBusy);
  $("result").style.setProperty("--nc", Math.max(2, refs.length + 1));
  $("result").innerHTML = refs.length ? refs.map(vidBox).join("") + (out ? vidBox(out) : `<div class="vid"><div class="lab"><span class="chip b">완성</span></div><div class="pend">${ms("hourglass_empty")}</div></div>`) : '<div class="empty">없음</div>';
  if (out) $("dlBtn").hidden = false;
  const tracks = [...refs, ...(out ? [out] : [])];
  if (out && (P.plan || []).length) { $("rsCard").hidden = false; $("resScript").innerHTML = P.plan.map((p, i) => `<p contenteditable="true" data-i="${i}" onblur="saveLine(this)" oninput="later(this,saveLine)">${rich(p.line)}</p>`).join(""); }
  if (tracks.length) { $("tlCard").hidden = false; const mx = Math.max(...tracks.map(k => +V[k].dur));
    $("timeline").innerHTML = tracks.map(k => { const x = V[k], c = x.cuts;
      return `<div class="tl${x.role == "out" ? " o" : ""}"><small>${x.role == "out" ? "완성" : esc(x.who)}</small><div class="trk" style="max-width:${(+x.dur / mx * 100).toFixed(1)}%">${c.map((t, i) => { const d = (c[i + 1] ?? +x.dur) - t;
        return `<button style="flex:${Math.max(d, 0.05).toFixed(2)}" title="#${i + 1} · ${(+t).toFixed(1)}s · ${d.toFixed(1)}초" onclick="seek('${k}',${t})">${d >= mx / 22 ? i + 1 : ""}</button>`; }).join("")}</div><span class="end">${(+x.dur).toFixed(1)}초</span></div>`; }).join(""); }

  // 게시
  const field = (t, k, rows) => `<div class="card kit"><div class="ch"><h2>${t}</h2><div class="grow"></div><button class="ib" title="복사" onclick="navigator.clipboard.writeText($('k-${k}').value).then(()=>toast('복사됨'))">${ms("content_copy")}</button></div><div class="cb"><textarea class="in" id="k-${k}" rows="${rows}" onchange="saveKit('${k}',this.value)">${esc(P[k] || "")}</textarea></div></div>`;
  const cur = (P.covers || []).findIndex(c => c.l1 == P.cover?.l1 && c.l2 == P.cover?.l2);
  $("kitBox").innerHTML = P.caption || P.cover ? `<div class="card kit" style="grid-column:1/-1"><div class="ch"><h2>표지</h2></div><div class="cb covers">
      ${P.coverFile ? `<img src="${P.coverFile}" alt="">` : ""}
      ${(P.covers || (P.cover ? [P.cover] : [])).map((c, i) => `<button class="cov${i == Math.max(cur, 0) ? " on" : ""}" onclick="pickCover(${i})"><span class="chips">${c.type ? `<span class="chip b">${esc(c.type)}</span>` : ""}</span><i>${esc(c.band || "")}</i><b>${esc(c.l1 || "")}</b><b class="l2">${esc(c.l2 || "")}</b><small>${esc(c.why || "")}</small>${c.from ? `<small class="from">${esc(c.from)}</small>` : ""}</button>`).join("")}</div></div>`
    + field("제목", "title", 1) + field("고정댓글", "pinned", 3)
    + `<div class="card kit" style="grid-column:1/-1"><div class="ch"><h2>설명</h2><div class="grow"></div><button class="ib" title="복사" onclick="navigator.clipboard.writeText($('k-caption').value+'\n\n'+(P.hashtags||[]).join(' ')).then(()=>toast('복사됨'))">${ms("content_copy")}</button></div><div class="cb"><textarea class="in" id="k-caption" rows="9" onchange="saveKit('caption',this.value)">${esc(P.caption || "")}</textarea><div class="chips" style="margin-top:12px">${(P.hashtags || []).map(h => `<span class="chip">${esc(h)}</span>`).join("")}</div></div></div>` : '<div class="empty">없음</div>';

  // 보고서
  if (out && P.stats) {
    $("score").innerHTML = ["ok", "mid", "no"].map((k, i) => `<span class="chip ${GRADE[k][1]}">${ms(GRADE[k][2], "sm")}${GRADE[k][0]} ${P.score?.[i] ?? 0}</span>`).join("");
    $("note").innerHTML = P.note ? `<div class="banner r">${ms("report")}<div>${esc(P.note)}</div></div>` : "";
    drawFb();
    $("finalMeta").textContent = P.final?.meta || "";
    $("finalScript").innerHTML = (P.final?.lines || []).map((l, i) => `<p contenteditable="true" data-i="${i}" onblur="saveFinal()" oninput="later(this,saveFinal)">${rich(l)}</p>`).join("");
    $("applyFinal").hidden = !(P.final?.lines || []).length;
  } else { $("applyFinal").hidden = true; $("fbList").innerHTML = '<div class="empty">없음</div>'; }
  route();
}
function drawFb() { const V = P.vids, fb = P.fb || [], cnt = k => fb.filter(x => x[0] == k).length;
  $("fbFilter").innerHTML = [["", "전체", fb.length], ["no", "확인", cnt("no")], ["mid", "보완", cnt("mid")], ["ok", "잘 됨", cnt("ok")]].map(([k, t, n]) => `<button class="chip${FB_F == k ? " on" : ""}" onclick="FB_F='${k}';drawFb()">${t} ${n}</button>`).join("");
  $("fbList").innerHTML = fb.filter(x => !FB_F || x[0] == FB_F).map(([c, h, [rv, rt, ra], [ov, ot, oa], fx]) => { const g = GRADE[c] || [c, "", "help"];
    return `<div class="fb"><div><span class="chip ${g[1]}">${ms(g[2], "sm")}${g[0]}</span><h3>${esc(h)}</h3></div>
      <div><div class="k">레퍼런스</div>${esc(rt)}${strip(rv, ra)}</div><div><div class="k">완성</div>${esc(ot)}${strip(ov, oa)}</div><div><div class="k">수정</div>${esc(fx)}</div></div>`; }).join("") || '<div class="empty">없음</div>'; }

// ── 문장별 연출 ──
async function saveStaging() {
  const staging = [...document.querySelectorAll("#plan .stage")].map(el => { const g = k => el.querySelector(`[data-k=${k}]`)?.value || "";
    const turns = [...el.querySelectorAll(".turn")].map(t => ({ speaker: t.querySelector("[data-k=speaker]").value || null, expr: t.querySelector("[data-k=expr]").value, ...(t.querySelector("[data-k=voice]").value ? { voice: t.querySelector("[data-k=voice]").value } : {}) }));
    return { speaker: turns[0]?.speaker || "", expr: turns[0]?.expr || "neutral", turns, media: g("file") ? { file: g("file"), place: g("place"), motion: g("motion") } : null }; });
  staging.forEach((s, i) => P.plan[i] && Object.assign(P.plan[i], s));
  try { await api("/api/update", { id: P.id, staging }); } catch (e) { toast(e.message); }
}
const planLines = () => [...document.querySelectorAll("#plan .pline")].map(p => p.innerHTML.replace(/<br\s*\/?>/g, " ").trim());
const later = (el, fn) => { clearTimeout(el._t); el._t = setTimeout(() => fn(el), 900); };
const lineOf = el => el.innerHTML.replace(/<br\s*\/?>/g, " ").replace(/&nbsp;/g, " ").replace(/<(?!\/?mark\b)[^>]+>/g, "").trim();
// 대본은 어디서 고쳐도 같은 줄이 바뀐다(기획·결과). 칸을 벗어나면 저장.
async function saveLine(el) { const i = +el.dataset.i, l = lineOf(el); if (!P?.plan?.[i] || !l || l == P.plan[i].line) return;
  const lines = P.plan.map((p, k) => k == i ? l : p.line);
  try { await api("/api/update", { id: P.id, lines }); P.plan[i].line = l; if (P.pairs?.[i]) P.pairs[i][3][1] = l;
    document.querySelectorAll(`#plan .pline[data-i="${i}"], #resScript p[data-i="${i}"]`).forEach(x => { if (x != el) x.innerHTML = rich(l); }); toast("저장됨"); } catch (e) { toast(e.message); } }
async function saveFinal() { const lines = [...document.querySelectorAll("#finalScript p")].map(lineOf).filter(Boolean); if (JSON.stringify(lines) == JSON.stringify(P.final?.lines || [])) return;
  try { await api("/api/update", { id: P.id, finalLines: lines }); P.final = { ...(P.final || {}), lines }; toast("저장됨"); } catch (e) { toast(e.message); } }
async function applyFinal() { const lines = [...document.querySelectorAll("#finalScript p")].map(lineOf).filter(Boolean);
  try { const r = await api("/api/update", { id: P.id, finalLines: lines, applyFinal: true }); P = r.project || P; if (!r.project) await openRun(P.id); else render(); go("plan"); toast("적용됨"); } catch (e) { toast(e.message, 4000); } }
document.querySelectorAll("#planTabs button").forEach(b => b.onclick = () => { document.querySelectorAll("#planTabs button").forEach(x => x.classList.toggle("on", x == b)); document.querySelectorAll("#p-plan [data-tab]").forEach(d => d.hidden = d.dataset.tab != b.dataset.t); });

// ── 게시 글 ──
async function saveKit(k, v) { P[k] = v; try { await api("/api/update", { id: P.id, [k]: v }); toast("저장됨"); } catch (e) { toast(e.message); } }
async function pickCover(i) { if (!P.covers?.[i]) return; P.cover = P.covers[i]; try { await api("/api/update", { id: P.id, cover: i }); render(); toast(P.coverFile ? "다음 제작부터 적용" : "저장됨"); } catch (e) { toast(e.message); } }

// ── 내려받기 ── 이 PC의 다운로드 폴더에 바로 저장한다
async function saveFile(what, i) { try { const r = await api("/api/save", { id: P.id, what, i }); toast(`다운로드 폴더에 저장됨 · ${r.name}`, 5000); } catch (e) { toast(e.message, 4000); } }
// 화면을 열어 둔 사이 영상이 새로 만들어졌으면 새 주소로 다시 불러온다(한 번만)
async function vidGone(v) { if (v.dataset.re) return; v.dataset.re = 1; try { const j = await api("/api/project?id=" + encodeURIComponent(P.id)), k = v.id.slice(2), s = j.project.vids?.[k]?.src; if (s) { P.vids[k].src = s; v.src = s + "#t=0.5"; } } catch (e) { } }

// ── 캐릭터 편집 ──
let CE = null;
function openCharEd() { if (!P) return; const cast = JSON.parse(JSON.stringify(castNow()));
  if (!Object.keys(cast).length) cast.a = { name: "캐릭터 1", shape: "blob", color: "#7cf5c4", voice: "female" };
  CE = { cast, cur: Object.keys(cast)[0] }; $("charEd").hidden = false; drawCharEd(); }
function closeCharEd() { $("charEd").hidden = true; CE = null; }
function drawCharEd() { const c = CE.cast[CE.cur], keys = Object.keys(CE.cast), own = !!(c.file || c.img);
  const sel = (k, label, list, cur) => `<label>${label}<select class="in" data-f="${k}">${opt(list, cur)}</select></label>`;
  const col = (k, label, def) => `<label>${label}<input type="color" data-f="${k}" value="${esc(c[k] || def)}"></label>`;
  const chk = (k, label) => `<label><input type="checkbox" data-f="${k}"${c[k] ? " checked" : ""}>${label}</label>`;
  $("ceTabs").innerHTML = keys.map(k => `<button class="cetab${k == CE.cur ? " on" : ""}" onclick="CE.cur='${k}';drawCharEd()">${charArt(CE.cast[k])}<span>${esc(CE.cast[k].name || k)}</span></button>`).join("")
    + (keys.length < 3 ? `<button class="cetab add" onclick="addChar()">${ms("add")}</button>` : "");
  $("ceForm").innerHTML = `<div class="cegrid">
      <label>이름<input class="in" data-f="name" maxlength="12" value="${esc(c.name || "")}"></label>
      <label>이름표<input class="in" data-f="badge" maxlength="8" value="${esc(c.badge || "")}"></label>
    </div>
    <div class="cerow"><button class="btn" onclick="$('ceFile').click()">${ms("upload")}그림 올리기</button>${own ? `<button class="btn text" onclick="dropOwnArt()">기본 그림</button>` : ""}</div>
    ${own ? "" : `<div class="cegrid">
      ${sel("shape", "모양", SHAPES, c.shape || "blob")}
      ${c.shape == "person" ? col("skin", "피부", "#f3c9a5") + col("jacket", "옷", "#1f2a44") + sel("hair", "머리", HAIRS, c.hair || "short") + col("hairColor", "머리 색", "#222222") : col("color", "몸 색", "#7cf5c4")}
      ${col("color2", "포인트", "#ffd60a")}
      ${sel("hat", "모자", HATS, c.hat)}
    </div>
    <div class="cerow">${chk("glasses", "안경")}${chk("tie", "넥타이")}${chk("antenna", "안테나")}</div>`}
    <button class="btn text" style="color:var(--rd)" onclick="delChar()">${ms("delete")}삭제</button>`;
  $("ceForm").querySelectorAll("[data-f]").forEach(el => el.oninput = () => { const k = el.dataset.f;
    c[k] = el.type == "checkbox" ? el.checked : el.value; if (k == "hat" && !el.value) delete c.hat;
    if (k == "shape") drawCharEd(); else { drawCePreview(); if (k == "name") $("ceTabs").querySelector(".cetab.on span").textContent = c.name; } });
  drawCePreview(); }
function drawCePreview() { const c = CE.cast[CE.cur];
  $("cePrev").innerHTML = (c.file || c.img ? [["neutral", ""]] : EXPRS).map(([e, t]) => `<div class="cex">${charArt(c, e)}${t}</div>`).join("");
  const tab = $("ceTabs").querySelector(".cetab.on"); if (tab && !(c.file || c.img)) tab.querySelector("svg")?.replaceWith(Object.assign(document.createElement("div"), { innerHTML: charSVG(c, "neutral", 0) }).firstChild); }
function addChar() { const k = ["a", "b", "c"].find(x => !CE.cast[x]); if (!k) return;
  CE.cast[k] = { name: "캐릭터 " + (Object.keys(CE.cast).length + 1), shape: "box", color: "#8fb7ff", voice: "male" }; CE.cur = k; drawCharEd(); }
function delChar() { delete CE.cast[CE.cur]; CE.cur = Object.keys(CE.cast)[0]; if (!CE.cur) return saveCharEd(false); drawCharEd(); }
function dropOwnArt() { const c = CE.cast[CE.cur]; delete c.file; delete c.img; c.shape ||= "blob"; drawCharEd(); }
async function upload(f) { const r = await fetch(`/api/upload?id=${encodeURIComponent(P.id)}&name=${encodeURIComponent(f.name)}`, { method: "PUT", headers: { "x-by": "page" }, body: f }); const j = await r.json(); if (j.error) throw new Error(j.error); return j.name; }
async function ownArtPicked(inp) { const f = inp.files[0]; inp.value = ""; if (!f) return;
  if (!/\.(png|jpe?g|webp)$/i.test(f.name)) return toast("PNG · JPG · WEBP");
  try { const name = await upload(f), c = CE.cast[CE.cur]; c.file = name; delete c.img; if (!(P.sources || []).includes(name)) (P.sources ||= []).push(name); drawCharEd(); } catch (e) { toast(e.message); } }
async function saveCharEd(toProfile) { const cast = CE.cast;
  for (const c of Object.values(cast)) if (!String(c.name || "").trim()) return toast("이름 없음");
  try {
    if (toProfile) { const pf = PROFILES.find(x => x.id == P.profile); if (!pf) return toast("프로필 없음");
      if (Object.values(cast).some(c => c.file)) return toast("올린 그림은 프로필에 저장 불가");
      pf.characters = JSON.parse(JSON.stringify(cast)); await api("/api/profile", pf); }
    await api("/api/update", { id: P.id, cast });
    P.cast = cast; (P.plan || []).forEach(x => { if (x.speaker && !cast[x.speaker]) x.speaker = null; (x.turns || []).forEach(t => { if (t.speaker && !cast[t.speaker]) t.speaker = null; }); });
    // 아무 문장에도 안 붙어 있으면 광고 문장을 뺀 모든 문장에 차례로 붙인다(붙어야 영상에 나온다)
    const ks = Object.keys(cast), L = P.plan || [], has = L.some(x => x.speaker || (x.turns || []).some(t => t.speaker));
    if (ks.length && !has) L.forEach((x, i) => { if (x.scene == "cta") return; const k = ks[i % ks.length]; x.speaker = k; x.turns = sentencesOf(x.line).map((_, n) => ({ expr: "neutral", ...(x.turns?.[n] || {}), speaker: k })); });
    closeCharEd(); render(); if (L.length) await saveStaging(); toast(ks.length ? "저장됨 · 다음 제작부터 나옴" : "저장됨");
  } catch (e) { toast(e.message); } }

// ── 작업 목록 ──
async function refresh() { try { RUNS = (await api("/api/projects")).projects; } catch (e) { RUNS = []; toast("서버 꺼짐", 4000); } drawHome(); }
async function load(id) { const j = await api("/api/project?id=" + encodeURIComponent(id)); P = j.project; PV = j.v; render(); drawLog(j); if (j.job?.state == "running") { showJob(j.job); poll(id); } else hideJob(); return j; }
async function pick(id) { CUR = id || null; stopPoll(); hideJob(); if (id) { try { await load(id); localStorage.setItem("reel_cur", id); } catch (e) { P = null; CUR = null; render(); } } else { P = null; render(); } }
async function openRun(id) { closeMenus(); await pick(id); if (P) go(landing(P)); }
async function newProject() { closeMenus(); try { const j = await api("/api/new", {}); await refresh(); await pick(j.project.id); go("source"); setTimeout(() => $("linkIn").focus(), 80); } catch (e) { toast(e.message, 3500); } }
async function renameRun(id) { closeMenus(); const r = RUNS.find(x => x.id == id); if (!r) return; const v = await ask({ title: "이름 바꾸기", input: r.name, ok: "저장" }); if (!v) return;
  try { await api("/api/rename", { id, name: v }); } catch (e) { return toast(e.message); } await refresh(); if (CUR == id) { P.name = v; drawTop(); } }
async function delRun(id) { closeMenus(); const r = RUNS.find(x => x.id == id); if (!r) return;
  if (!await ask({ title: "삭제", msg: r.name, ok: "삭제", danger: true })) return;
  if (CUR == id) document.querySelectorAll("video").forEach(v => { v.pause(); v.removeAttribute("src"); v.load(); });
  try { await api("/api/delete", { id }); } catch (e) { return toast(e.message); } await refresh(); if (CUR == id) { await pick(null); go("home"); } toast("삭제됨"); }

// ── 소재 입력 ──
async function addLink() { const raw = $("linkIn").value.trim(); if (!raw || !P) return;
  if (P.state != "new") return toast("분석이 끝난 작업");
  // 여러 개를 한 번에: 공백·줄바꿈·쉼표로 나눠 넣는다. 첫 번째가 중점 레퍼런스
  const vs = (/^[a-zA-Z]:[\\/]/.test(raw) ? [raw] : raw.split(/[\s,]+/)).filter(v => /^https?:\/\//.test(v) || /^[a-zA-Z]:[\\/]/.test(v));
  if (!vs.length) return toast("링크 또는 파일 경로");
  P.links = [...new Set([...(P.links || []), ...vs])]; $("linkIn").value = ""; await api("/api/update", { id: P.id, links: P.links }); await refresh(); render(); }
async function mainLink(i) { if (P.state != "new") return toast("분석이 끝난 작업"); P.links.unshift(...P.links.splice(i, 1)); await api("/api/update", { id: P.id, links: P.links }); render(); }
async function removeLink(i) { P.links.splice(i, 1); await api("/api/update", { id: P.id, links: P.links }); await refresh(); render(); }
let infoT; function saveInfo() { if (!P) return; clearTimeout(infoT);
  infoT = setTimeout(() => { P.info = $("info").value; P.profile = $("profile").value; P.materials = $("materials").value.split("\n").map(s => s.trim()).filter(Boolean);
    api("/api/update", { id: P.id, info: P.info, profile: P.profile, materials: P.materials }).catch(() => {}); }, 500); }
async function addFiles(list) { if (!P || !list.length) return; let k = 0;
  for (const f of list) { k++; showJob({ logs: [`업로드 ${k}/${list.length} · ${f.name}`] }); try { await upload(f); } catch (e) { toast(e.message, 3500); } }
  await load(P.id); }
let agT; function agentOf() { return { topic: $("agTopic").value, account: $("agAccount").value, ego: $("agEgo").value, count: $("agCount").value }; }
async function drawRights() { if (!P) return; let A = []; try { A = (await api("/api/rights?id=" + encodeURIComponent(P.id))).assets; } catch (e) { }
  const bad = A.filter(a => !a.ok).length;
  $("rtSum").innerHTML = A.length ? `<span class="chip g">${A.length - bad}</span>${bad ? `<span class="chip r">${bad}</span>` : ""}` : "";
  $("rights").innerHTML = A.length ? `<tr><th>자료</th><th>종류</th><th>라이선스</th><th>출처</th></tr>` + A.map(a => `<tr><td>${esc(a.file.split("/").pop().replace(/^[0-9a-f]{10}_/, ""))}</td><td>${esc(a.kind)}</td><td><span class="chip ${a.ok ? "g" : "r"}">${esc(a.license || "확인 필요")}</span></td><td>${/^https?:/.test(a.source) ? `<a href="${esc(a.source)}" target="_blank" rel="noopener">${esc(a.source.replace(/^https?:\/\//, "").slice(0, 48))}</a>` : esc(a.source || "")}</td></tr>`).join("") : '<tr><td class="empty">없음</td></tr>'; }
function drawSteps() { const perf = Object.values(P.perf || {}).some(x => x && Object.values(x).some(v => v !== "" && v != null));
  const S = [["레퍼런스", (P.links || []).length], ["성과", perf], ["사실", (P.info || "").trim()], ["자료", (P.sources || []).length], ["분석", Object.keys(P.ra || {}).length], ["기획", (P.plan || []).length], ["썸네일", (P.coverFiles || []).length], ["영상", outKey()], ["검수", (P.fb || []).length]];
  $("agSteps").innerHTML = S.map(([t, ok]) => `<span class="chip ${ok ? "g" : ""}">${ok ? ms("check", "sm") : ""}${t}</span>`).join(""); }
async function drawAgent() { if (!P) return; const a = P.agent || {}; drawSteps(); drawRights();
  if (document.activeElement?.closest?.(".agrow") == null) { $("agTopic").value = a.topic || ""; $("agAccount").value = a.account || ""; $("agEgo").value = a.ego || ""; $("agCount").value = a.count || ""; }
  try { $("agPrompt").value = (await api("/api/prompt?id=" + encodeURIComponent(P.id))).prompt; } catch (e) { } }
function saveAgent() { if (!P) return; clearTimeout(agT); agT = setTimeout(async () => { P.agent = agentOf(); try { await api("/api/update", { id: P.id, agent: P.agent }); await drawAgent(); } catch (e) { toast(e.message); } }, 500); }
async function copyPrompt() { if (!P) return; clearTimeout(agT); P.agent = agentOf(); await api("/api/update", { id: P.id, agent: P.agent }); await drawAgent(); try { await navigator.clipboard.writeText($("agPrompt").value); toast("복사됨"); } catch (e) { $("agPrompt").select(); toast("복사 실패 · 직접 복사"); } }
async function dupRun(id) { closeMenus(); try { const j = await api("/api/duplicate", { id }); await refresh(); await openRun(j.id); toast("복제됨"); } catch (e) { toast(e.message, 4000); } }
$("dirIn").addEventListener("change", e => { addFiles([...e.target.files].filter(f => /^(image|video)\//.test(f.type) || /\.(mov|mp4|m4v|jpe?g|png|webp|svg|gif)$/i.test(f.name))); e.target.value = ""; });
const drop = $("drop");
drop.addEventListener("click", () => $("fileIn").click());
drop.addEventListener("keydown", e => { if (e.key == "Enter" || e.key == " ") { e.preventDefault(); $("fileIn").click(); } });
$("fileIn").addEventListener("change", e => { addFiles([...e.target.files]); e.target.value = ""; });
["dragenter", "dragover"].forEach(n => drop.addEventListener(n, e => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach(n => drop.addEventListener(n, e => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", e => addFiles([...e.dataTransfer.files]));

// ── 진행 ──
function stopPoll() { clearInterval(POLL); POLL = null; }
// 만드는 중인 것은 화면에 "준비 중"으로 덮는다(옛것을 새것으로 착각하고 내려받지 않게)
const making = r => !!JOB && JOB_AT[JOB.step] == r;
function drawBusy() { drawNav(); const th = making("thumb") || making("result") || JOB?.step == "analyze";
  $("thMine").classList.toggle("wait", th); document.querySelectorAll("#thMine .dl").forEach(b => b.disabled = th);
  const rs = making("result"); $("result").classList.toggle("wait", rs); $("dlBtn").disabled = rs; }
function showJob(job) { if (job.step) JOB = job; else if (JOB) JOB = { ...JOB, ...job }; drawBusy(); const L = job.logs || []; $("job").hidden = false; $("bar").hidden = false; $("jobText").textContent = L[L.length - 1] || "시작"; $("job").title = L.slice(-6).join("\n"); }
function hideJob() { JOB = null; drawBusy(); $("job").hidden = true; $("bar").hidden = true; }
// 에이전트가 뒤에서 시작한 작업도 열어 둔 화면에 바로 뜨게 한다(화면은 옮기지 않는다)
// 클로드가 칸을 바꾸면 화면도 따라 바뀐다. 사람이 글을 쓰는 중이면 손대지 않고 다 쓴 뒤에 바꾼다
let PV = 0; const typing = () => { const a = document.activeElement; return !!a && a.id != "logIn" && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) || !$("charEd").hidden || !$("first").hidden || !$("modal").hidden || !!TH_T; };
const playing = () => [...document.querySelectorAll("video")].some(v => !v.paused && !v.ended);
function takeNew(j) { drawLog(j); if (j.v == PV || typing() || playing()) return; const m = $("main").scrollTop; P = j.project; PV = j.v; render(); $("main").scrollTop = m; }
setInterval(async () => { if (HOSTED || POLL || !CUR || document.hidden) return; const id = CUR; try { const j = await api("/api/project?id=" + encodeURIComponent(id)); if (POLL || CUR != id || !P) return; takeNew(j);
  if (j.job?.state == "running") { P.state = j.project.state; drawTop(); showJob(j.job); poll(id, true); } } catch (e) { } }, 4000);

// 에이전트가 보여 달라고 한 작업을 따라간다. 사람이 쓰거나 보는 중이면 끝난 뒤에 옮긴다
let SHOW_N = null; async function follow() { if (HOSTED) return; let j; try { j = await api("/api/ping"); } catch (e) { return; }
  if (!j.setup && !$("first").hidden && !$("fName").value) { $("first").hidden = true; try { PROFILES = (await api("/api/profiles")).profiles; drawAdmin(); } catch (e) {} }
  const n = j.show?.n || 0; if (SHOW_N === null) SHOW_N = CUR ? n : 0; if (n <= SHOW_N || typing() || playing()) return; SHOW_N = n;
  if (j.show.id != CUR) { await refresh(); await openRun(j.show.id); } }
setInterval(follow, 4000);

// ── 기록 ── 클로드가 한 일 · 사람이 고친 것 · 부탁을 시간 순으로
let LOG_SIG = "", LOG_SEEN = {}; try { LOG_SEEN = JSON.parse(localStorage.getItem("reel_log") || "{}"); } catch (e) { }
const logOpen = () => !$("log").hidden, STEP_N = { refan: "레퍼런스 분석", analyze: "기획", restage: "화면 구성", layout: "화면 틀", thumbs: "썸네일", covers: "표지 문구", render: "영상 제작" };
function toggleLog(on = !logOpen()) { $("log").hidden = !on; document.body.classList.toggle("logon", on); localStorage.setItem("reel_logon", on ? "1" : "0"); LOG_SIG = ""; if (on && P) api("/api/project?id=" + encodeURIComponent(P.id)).then(drawLog).catch(() => { }); }
async function drawLog(j) { if (!P || !j) return; $("logBtn").hidden = false; const n = j.log || 0, sig = P.id + n + "|" + j.logT; if (sig == LOG_SIG) return; LOG_SIG = sig;
  let L; try { L = await api("/api/log?id=" + encodeURIComponent(P.id)); } catch (e) { return; }
  if (logOpen()) { LOG_SEEN[P.id] = n; localStorage.setItem("reel_log", JSON.stringify(LOG_SEEN)); }
  const fresh = L.items.filter(x => x.by == "claude" && x.kind != "job" && x.n > (LOG_SEEN[P.id] || 0)).length; $("logN").hidden = !fresh; $("logN").textContent = fresh;
  const tm = t => { const d = new Date(t), s = d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false }); return d.toDateString() == new Date().toDateString() ? s : `${d.getMonth() + 1}.${d.getDate()} ${s}`; };
  const big = /^(화면 틀|캐릭터|장면 자료|에이전트 칸|성과)$/, items = L.items.filter(x => !(x.kind == "job" && x.state == "start" && L.items.some(y => y.kind == "job" && y.step == x.step && y.state != "start" && y.n > x.n)));
  $("logList").innerHTML = items.map(x => { const who = x.by == "human" ? "나" : x.by == "claude" ? "클로드" : "", st = x.kind == "ask" ? `<span class="chip ${x.done ? "g" : "y"}">${x.done ? "완료" : x.t <= L.seen ? "확인함" : "대기"}</span>` : "";
    const body = x.kind == "edit" ? `<b>${esc(x.field)}</b>${big.test(x.field) ? "" : `${x.before ? `<del>${esc(x.before)}</del>` : ""}${x.after ? `<ins>${esc(x.after)}</ins>` : ""}`}` : x.kind == "job" ? `<b>${STEP_N[x.step] || x.step}</b> ${x.state == "start" ? "시작" : x.state == "done" ? `완료 · ${x.sec >= 60 ? Math.floor(x.sec / 60) + "분 " : ""}${x.sec % 60}초` : "멈춤"}${x.text ? `<ins>${esc(x.text)}</ins>` : ""}` : x.kind == "file" ? `<b>자료</b> ${esc(x.text)}` : `<p>${esc(x.text)}</p>`;
    return `<div class="li ${x.by} ${x.kind}"><small>${who ? who + " · " : ""}${tm(x.t)} ${st}</small>${body}</div>`; }).join("") || '<div class="empty">없음</div>';
  $("logList").scrollTop = 1e9; }
async function sendAsk() { const i = $("logIn"), text = i.value.trim(); if (!text || !P) return; i.value = ""; const pg = document.querySelector(`#nav a[data-r="${ROUTE}"] em`)?.textContent || "";
  try { await api("/api/note", { id: P.id, text, page: pg }); LOG_SIG = ""; drawLog(await api("/api/project?id=" + encodeURIComponent(P.id))); } catch (e) { i.value = text; toast(e.message); } }

function poll(id, quiet) { stopPoll();
  POLL = setInterval(async () => { let j; try { j = await api("/api/project?id=" + encodeURIComponent(id)); } catch (e) { return; }
    const job = j.job || {}; if (CUR != id) return stopPoll(); drawLog(j); if (job.state == "running") { if (P.state != j.project.state) { P.state = j.project.state; drawTop(); } return showJob(job); }
    stopPoll(); hideJob(); await refresh(); await load(id);
    if (job.state == "error") return toast(job.error, 8000);
    const to = { analyze: ["plan", "기획 완료"], refan: ["analysis", "분석 완료"], thumbs: ["thumb", "썸네일 완료"], covers: ["thumb", "썸네일 완료"], layout: ["thumb", "화면 틀 완료"], restage: ["plan", "화면 구성 완료"] }[job.step] || ["result", "제작 완료"]; if (!quiet) go(to[0]); toast(to[1], 3500);
  }, 2000); }
async function startMake() { if (!P) return;
  if ($("linkIn").value.trim()) await addLink();
  if (!(P.links || []).length) { $("linkIn").focus(); return toast("레퍼런스 없음"); }
  if (!$("info").value.trim()) { $("info").focus(); return toast("사실 메모 없음"); }
  try { await api("/api/analyze", { id: P.id, links: P.links, info: $("info").value }); } catch (e) { return toast(e.message, 4000); }
  P.state = "analyzing"; drawTop(); showJob({ step: "analyze", logs: ["분석 시작"] }); poll(P.id); }
async function makeVideo() { if (!P || !(P.plan || []).length) return toast("기획 없음");
  try { await api("/api/render", { id: P.id, lines: planLines() }); } catch (e) { return toast(e.message, 5000); }
  P.state = "rendering"; drawTop(); showJob({ step: "render", logs: ["제작 시작"] }); poll(P.id); }
async function getCapcut() { closeMenus(); if (!P) return; try { const j = await api("/api/capcut", { id: P.id }); toast(j.capcut.placed ? `캡컷 · ${j.capcut.name}` : `저장됨 · out/capcut/${j.capcut.name}`, 6000); } catch (e) { toast(e.message, 4000); } }

// ── 관리: 프로필 ──
function drawAdmin() {
  if (!PF_CUR || !PROFILES.find(p => p.id == PF_CUR)) PF_CUR = PROFILES[0]?.id || null;
  $("pfTable").innerHTML = PROFILES.length ? `<tr><th>이름</th><th>분야</th><th></th></tr>` + PROFILES.map(p => `<tr class="click${p.id == PF_CUR ? " sel" : ""}" onclick="PF_CUR='${esc(p.id)}';drawAdmin()"><td>${esc(p.name)}</td><td>${esc(p.field || "")}</td><td class="num"><span class="chips" style="justify-content:flex-end">${Object.values(p.theme || {}).slice(0, 5).map(c => `<i style="width:14px;height:14px;border-radius:50%;background:${esc(c)};border:1px solid var(--bd)"></i>`).join("")}</span></td></tr>`).join("") : '<tr><td class="empty">없음</td></tr>';
  const p = PROFILES.find(x => x.id == PF_CUR); $("pfTitle").textContent = p ? p.name : "—"; if (!p) return $("pfForm").innerHTML = "";
  const th = p.theme || {}, T = [["bg", "배경"], ["ink", "글자"], ["accent", "강조"], ["alert", "경고"], ["good", "상승"]];
  $("pfForm").innerHTML = `<label>이름<input class="in" data-p="name" value="${esc(p.name || "")}"></label><label>분야<input class="in" data-p="field" value="${esc(p.field || "")}"></label>
    <label>말투<textarea class="in" data-p="tone" rows="2">${esc(p.tone || "")}</textarea></label><label>규칙<textarea class="in" data-p="rules" rows="5">${esc((p.rules || []).join("\n"))}</textarea></label>
    <label>하단 문구<input class="in" data-p="disclaimer" value="${esc(p.disclaimer || "")}"></label>
    <div class="cegrid" style="grid-template-columns:repeat(5,1fr);margin:0">${T.map(([k, t]) => `<label>${t}<input type="color" data-t="${k}" value="${esc(th[k] || "#000000")}"></label>`).join("")}</div>`;
}
async function saveProfile() { const p = PROFILES.find(x => x.id == PF_CUR); if (!p) return;
  document.querySelectorAll("#pfForm [data-p]").forEach(el => p[el.dataset.p] = el.dataset.p == "rules" ? el.value.split("\n").map(s => s.trim()).filter(Boolean) : el.value.trim());
  p.theme = p.theme || {}; document.querySelectorAll("#pfForm [data-t]").forEach(el => p.theme[el.dataset.t] = el.value);
  try { await api("/api/profile", p); drawAdmin(); if (P) render(); toast("저장됨"); } catch (e) { toast(e.message); } }
async function newProfile() { const name = await ask({ title: "프로필 추가", input: "", ok: "추가" }); if (!name) return;
  const p = { id: "pf" + Date.now().toString(36), name, field: "", tone: "", rules: [], disclaimer: "", theme: { bg: "#0b0d12", ink: "#ffffff", accent: "#ffd60a", alert: "#e5343d", good: "#6ea800" } };
  try { await api("/api/profile", p); PROFILES.push(p); PF_CUR = p.id; drawAdmin(); if (P) render(); } catch (e) { toast(e.message); } }

// 서버는 쓰는 사람 PC에서 돈다. 배포된 주소(버셀)에는 서버가 없으니 시작 지시문만 보여 준다
const HOSTED = !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
function showStart() { document.body.classList.add("hosted"); $("stRepo").href = BRAND.repo; $("p-start").classList.add("on"); drawStart(); }
function drawStart() { const v = id => $(id).value.trim().replace(/\s+/g, " "), ad = v("stAd"), ref = v("stRef");
  $("stPrompt").value = `${BRAND.repo} 저장소를 내 PC에 받아 줘.
받은 폴더의 AGENTS.md를 읽고 그대로 따라 줘.
나에게 물어볼 것은 선택 카드로만, 한 번에 모아서 물어봐 줘.

1. README.md의 "필요한 것"이 깔려 있는지 확인하고, 없는 것은 나에게 물어보고 설치해 줘.
2. npm install 을 한 뒤 node tools/setup.mjs 를 돌려 줘.
3. 서버를 켜고 작업 화면을 먼저 띄워 줘. 네 미리보기 창이 있으면 거기에, 없으면 내 브라우저에. 다 만들 때까지 켜 둬.
4. 내 목소리 녹음이 있는지 물어봐 줘. 있으면 등록하고, 없으면 기본 목소리로 해 줘.
5. 계정 이름과 어떤 계정인지 물어봐 줘. ${ad ? `끝 광고는 이걸로 넣어 줘: ${ad}` : "끝 광고는 없어."}
6. 이 주제로 릴스 한 편을 만들어 줘: ${v("stTopic") || "(주제)"}
7. ${ref ? `참고할 릴스·계정: ${ref}` : "참고할 릴스는 조회 수가 높은 것으로 직접 찾아서 모아 줘."}

게시는 하지 말고 완성 영상만 보여 줘.`; }
async function saveFirst() { try { await api("/api/setup", { name: $("fName").value, field: $("fField").value, ad: $("fAd").value }); PROFILES = (await api("/api/profiles")).profiles; PF_CUR = "me"; drawAdmin(); $("first").hidden = true; } catch (e) { toast(e.message); } }
async function copyStart() { try { await navigator.clipboard.writeText($("stPrompt").value); toast("복사됨"); } catch (e) { $("stPrompt").select(); toast("복사 실패 · 직접 복사"); } }
(async () => {
  if (HOSTED) return showStart();
  if ((localStorage.getItem("reel_logon") ?? (innerWidth >= 1280 ? "1" : "0")) == "1") { $("log").hidden = false; document.body.classList.add("logon"); }
  try { PROFILES = (await api("/api/profiles")).profiles; } catch (e) {}
  try { if ((await api("/api/me")).setup) { $("first").hidden = false; setTimeout(() => $("fName").focus(), 50); } } catch (e) {}
  await refresh(); drawAdmin(); let cur = null; try { cur = localStorage.getItem("reel_cur"); } catch (e) {}
  const w = new URLSearchParams(location.search).get("w"); if (w) history.replaceState(null, "", location.pathname + location.hash);
  if (RUNS.some(r => r.id == w)) await openRun(w); else { await pick(RUNS.find(r => r.id == cur)?.id || null); route(); } follow(); })();


// ── 분석: 레퍼런스 정밀 분석 ──
let AN_K = "a", THEORY = null;
const fmtN = v => v === "" || v == null ? "" : Number(v).toLocaleString("ko-KR");
const VD = { hit: ["g", "100만 이상"], good: ["g", "10만 이상"], mid: ["y", "10만 미만"], low: ["r", "조회 1,000 미만"], unknown: ["", "성과 미확인"] };
function perfLevel(p) { const v = Number(p?.views); return !p || p.views === "" || p.views == null || Number.isNaN(v) ? "unknown" : v < 1000 ? "low" : v >= 1e6 ? "hit" : v >= 1e5 ? "good" : "mid"; }
document.querySelectorAll("#anTabs button").forEach(b => b.onclick = () => { document.querySelectorAll("#anTabs button").forEach(x => x.classList.toggle("on", x == b)); document.querySelectorAll("#p-analysis [data-tab]").forEach(t => t.hidden = t.dataset.tab != b.dataset.t); });
function anSeek(t) { const v = $("anV"); if (!v.src) return; t = Math.max(0, Math.min(v.duration || 1e9, +(+t).toFixed(2))); v.pause(); v.currentTime = t; $("anT").value = t.toFixed(2); }
function anStep(d) { anSeek(+$("anT").value + d); }
$("anV").addEventListener("timeupdate", () => { if (document.activeElement != $("anT")) $("anT").value = $("anV").currentTime.toFixed(2); const c = $("anRuler").querySelector("i.now"); if (c && $("anV").duration) c.style.left = ($("anV").currentTime / $("anV").duration * 100) + "%"; });
const rows = a => `<table class="tb">${a.filter(x => x[1]).map(([k, v]) => `<tr><td class="top" style="width:130px;color:var(--tx2);white-space:nowrap">${k}</td><td>${v}</td></tr>`).join("")}</table>`;
const tBtn = t => `<button class="chip b tm" onclick="anSeek(${+t})">${(+t).toFixed(2)}</button>`;
const ul = a => (a || []).length ? `<ul class="plain">${a.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : "";
async function savePerf() { const p = {}; document.querySelectorAll("#anPerf [data-p]").forEach(i => p[i.dataset.p] = i.value.replace(/[^\d]/g, "")); P.perf = { ...(P.perf || {}), [AN_K]: p };
  try { await api("/api/update", { id: P.id, perf: P.perf }); } catch (e) { return toast(e.message); } drawAnalysis(); }
async function startRefan() { if (!P) return; if (!(P.links || []).length) { go("source"); return toast("레퍼런스 없음"); }
  const lv = perfLevel((P.perf || {})[AN_K]);
  if (lv == "unknown" || lv == "low") { const ok = await ask({ title: lv == "low" ? "조회 1,000 미만" : "성과 미확인", msg: lv == "low" ? "문제점 분석으로 진행" : "수치 없이 구조만 분석", ok: "분석" }); if (ok === null || ok === false) return; }
  try { await api("/api/refan", { id: P.id, links: P.links, perf: P.perf || {} }); } catch (e) { return toast(e.message, 4000); }
  showJob({ logs: ["분석 시작"] }); poll(P.id); }
async function drawAnalysis() {
  ["anRefs", "anPerf", "anOver", "anHook", "anTime", "anDesign", "anTheory", "anRuler"].forEach(id => $(id).innerHTML = ""); $("anSide").hidden = true;
  if (!P) return; const refs = refKeys(); if (!refs.includes(AN_K)) AN_K = refs[0] || "a";
  if (!THEORY) { try { THEORY = await api("/api/theory"); } catch (e) { THEORY = {}; } }
  const V = (P.vids || {})[AN_K], R = (P.ra || {})[AN_K], pf = (P.perf || {})[AN_K] || { views: V?.stats?.views ?? "", likes: V?.stats?.likes ?? "", comments: V?.stats?.comments ?? "", saves: "", shares: "" };
  $("anRefs").innerHTML = refs.length > 1 ? refs.map(k => `<button class="chip${k == AN_K ? " b" : ""}" onclick="AN_K='${k}';drawAnalysis()">${k.toUpperCase()} ${esc(P.vids[k].who || "")}</button>`).join("") : V ? `<span class="chip">${esc(V.who || "")}</span>` : "";
  const lv = perfLevel(pf), vd = VD[lv];
  $("anPerf").innerHTML = `<div class="card"><div class="ch"><h2>성과</h2><span class="chip ${vd[0]}">${vd[1]}</span></div><div class="cb perf">${[["views", "조회"], ["likes", "좋아요"], ["comments", "댓글"], ["saves", "저장"], ["shares", "공유"]].map(([k, t]) => `<label>${t}<input class="in" data-p="${k}" inputmode="numeric" value="${esc(fmtN(pf[k]))}" onchange="savePerf()"></label>`).join("")}</div>${R?.verdict?.text ? `<div class="cb" style="padding-top:0">${esc(R.verdict.text)}</div>` : ""}</div>`;
  const F = THEORY.formulas || [], used = new Set([...(R?.formulas || []), ...(R?.hook?.formulas || [])].map(f => +f.n));
  const how = n => [...(R?.hook?.formulas || []), ...(R?.formulas || [])].filter(f => +f.n == n).map(f => f.how + (f.at ? ` (${f.at})` : "")).join(" · ");
  const tags = (list, on) => `<div class="chips">${(list || []).map(x => `<span class="chip${on(x) ? " b" : ""}">${esc(x)}</span>`).join("")}</div>`;
  const copyOn = x => (R?.hook?.copy || []).some(c => c.type && (x.includes(c.type) || c.type.includes(x.split("(")[0])));
  $("anTheory").innerHTML = `<div class="card"><div class="ch"><h2>성공 공식 18</h2><span class="chip b">${used.size}</span></div><table class="tb">${F.map((f, i) => `<tr${used.has(i + 1) ? ' class="sel"' : ""}><td class="idx">${i + 1}</td><td style="width:170px;font-weight:500">${esc(f)}</td><td>${esc(how(i + 1))}</td></tr>`).join("")}</table></div>
    <div class="card"><div class="ch"><h2>카피 · 후킹</h2></div><div class="cb">${rows([["핵심 카피 7", tags(THEORY.copy, copyOn)], ["영상 후킹 3", tags(THEORY.hook3, copyOn)], ["심화 훅", tags(THEORY.hook16, copyOn)], ["영상 형식 7", tags(THEORY.formats, x => (R?.format?.types || []).includes((THEORY.formats || []).indexOf(x) + 1))], ["셀링포인트 17", tags(THEORY.selling, x => (R?.selling || []).some(s => +s.n == (THEORY.selling || []).indexOf(x) + 1))]])}</div></div>`;
  if (!V) { $("anOver").innerHTML = '<div class="empty">없음</div>'; return; }
  // 영상·0.01초 이동
  $("anSide").hidden = false; const v = $("anV"); if (v.getAttribute("src") != V.src) v.src = V.src;
  const ev = V.events || [];
  $("anRuler").innerHTML = `<i class="now"></i>` + V.cuts.map(c => `<b style="left:${c / V.dur * 100}%" title="${c.toFixed(2)}" onclick="anSeek(${c})"></b>`).join("") + ev.map(t => `<u style="left:${t / V.dur * 100}%" title="${t.toFixed(2)}" onclick="anSeek(${t})"></u>`).join("");
  if (!R) { $("anOver").innerHTML = '<div class="empty">없음</div>'; }
  else {
    $("anOver").innerHTML = `<div class="card"><div class="ch"><h2>요약</h2></div>${rows([["주제", esc(R.summary?.topic)], ["카테고리", esc(R.summary?.category)], ["키워드", (R.summary?.keywords || []).map(x => `<span class="chip">${esc(x)}</span>`).join(" ")], ["고정 문구", esc(R.fixed)]])}</div>
      <div class="card"><div class="ch"><h2>구조</h2><span class="chip b">${esc(R.format?.goal || "")}</span></div>${rows([["형식", (R.format?.types || []).map(n => `<span class="chip b">${n} ${esc((THEORY.formats || [])[n - 1] || "")}</span>`).join(" ")], ["도입", esc(R.format?.intro)], ["중반", esc(R.format?.mid)], ["후반", esc(R.format?.outro)]])}</div>
      <div class="card"><div class="ch"><h2>공식</h2></div><table class="tb">${(R.formulas || []).map(f => `<tr><td class="idx">${f.n}</td><td style="width:150px;font-weight:500">${esc(F[f.n - 1] || "")}</td><td>${esc(f.how)}</td><td class="num" style="color:var(--tx2)">${esc(f.at || "")}</td></tr>`).join("")}</table></div>`;
    const H = R.hook || {};
    $("anHook").innerHTML = `<div class="card"><div class="ch"><h2>첫 3초</h2></div>${rows([["최초 자막", esc(H.sub)], ["초반 멘트", esc(H.line)], ["장면", esc(H.scene)]])}</div>
      <div class="card"><div class="ch"><h2>순서</h2></div><table class="tb">${(H.beats || []).map(b => `<tr class="click" onclick="anSeek(${+b.t})"><td style="width:80px">${tBtn(b.t)}</td><td>${esc(b.what)}</td></tr>`).join("")}</table></div>
      <div class="card"><div class="ch"><h2>공식 · 카피</h2></div><table class="tb">${(H.formulas || []).map(f => `<tr><td style="width:170px"><span class="chip b">${f.n} ${esc(F[f.n - 1] || "")}</span></td><td>${esc(f.how)}</td></tr>`).join("")}${(H.copy || []).map(c => `<tr><td><span class="chip y">${esc(c.type)}</span></td><td>${esc(c.how)}</td></tr>`).join("")}</table></div>`;
    $("anTime").innerHTML = `<div class="card"><table class="tb"><tr><th>시간</th><th>내레이션</th><th>자막</th><th>장면</th></tr>${(R.timeline || []).map(x => `<tr class="click" onclick="anSeek(${+x.s})"><td class="top" style="white-space:nowrap">${tBtn(x.s)} – ${(+x.e).toFixed(2)}</td><td class="top">${esc(x.narr)}</td><td class="top">${esc(x.sub)}</td><td class="top">${esc(x.scene)}</td></tr>`).join("")}</table></div>`;
    const SC = R.script; if (SC) $("anOver").insertAdjacentHTML("beforeend", `<div class="card"><div class="ch"><h2>말투 · 정보</h2></div>${rows([["말투", esc(SC.tone)], ["말끝", (SC.endings || []).map(x => `<span class="chip">${esc(x)}</span>`).join(" ")], ["자주 쓰는 말", (SC.phrases || []).map(x => `<span class="chip">${esc(x)}</span>`).join(" ")], ["내용", ul(SC.points)], ["정보", ul(SC.facts)]])}</div>`);
    const D = R.design || {};
    $("anDesign").innerHTML = `<div class="card"><div class="ch"><h2>글씨 · 배치</h2></div>${rows([["글씨체", esc(D.font)], ["자막", esc(D.caption)], ["배치", esc(D.layout)], ["색", (D.colors || []).map(c => `<span class="sw" style="background:${esc(c)}" title="${esc(c)}"></span>`).join("")]])}</div>
      <div class="two"><div class="card"><div class="ch"><h2>가져올 것</h2><span class="chip g">${(D.take || []).length}</span></div><div class="cb">${ul(D.take)}</div></div><div class="card"><div class="ch"><h2>뺄 것</h2><span class="chip r">${(D.drop || []).length}</span></div><div class="cb">${ul(D.drop)}</div></div></div>`;
  }
  // 첫 3초 전체 프레임 (분석 전에도 보임)
  if (V.hookN) $("anHook").insertAdjacentHTML("beforeend", `<div class="card"><div class="ch"><h2>프레임</h2><span class="chip">${V.hookN} · ${V.fps}fps</span><div class="grow"></div>${ev.filter(t => t <= 3).map(tBtn).join(" ")}</div><div class="cb frames">${Array.from({ length: V.hookN }, (_, i) => { const t = i / V.fps, hit = ev.some(e => Math.abs(e - t) < 0.5 / V.fps); return `<button class="fr${hit ? " hit" : ""}" onclick="anSeek(${t.toFixed(2)})"><img loading="lazy" src="${V.hook}/${String(i + 1).padStart(3, "0")}.jpg" alt=""><span>${t.toFixed(2)}</span></button>`; }).join("")}</div></div>`);
}

// ── 썸네일 ──
// 글자를 고치면 미리보기에 바로 보이고, 잠시 뒤 저장되면서 그 표지의 실제 이미지를 다시 그려 보여 준다. 내려받기는 언제든 지금 글자 그대로.
let TH_T = null, TH_CUR = 0;
const thRead = () => [...document.querySelectorAll("#thMine .th")].map((el, i) => ({ ...(P.covers?.[i] || {}), band: el.querySelector("[data-f=band]").value, l1: el.querySelector("[data-f=l1]").value, l2: el.querySelector("[data-f=l2]").value }));
const thBgUrl = () => { const v = $("thBg").value; if (!v && P.layout?.type == "panel" && P.layout.bg && (P.coverFiles || []).some(Boolean)) return `/work/${P.id}/out/cover_bg.jpg`; const f = v == "none" ? "" : v || (P.plan || []).map(p => p.media).find(m => m?.file && m.place == "bg" && /\.(jpe?g|png|webp)$/i.test(m.file))?.file || (v ? "" : (P.sources || []).find(x => /\.(jpe?g|png|webp)$/i.test(x))); return f ? `/work/${P.id}/src/${encodeURIComponent(f)}` : ""; };
async function thSave() { clearTimeout(TH_T); TH_T = null; if (!P) return; P.covers = thRead(); P.cover = P.covers[TH_CUR] || P.covers[0]; P.coverBg = $("thBg").value; { const keep = P.coverFiles || []; P.coverFiles = P.covers.map((_, i) => TH_ALL || TH_Q.has(i) ? null : keep[i] || null); }
  try { await api("/api/update", { id: P.id, covers: P.covers, cover: TH_CUR, coverBg: P.coverBg }); } catch (e) { toast(e.message); return; }
  const todo = TH_ALL ? P.covers.map((_, i) => i) : [...TH_Q]; TH_ALL = false; TH_Q.clear(); for (const i of todo) await thReal(i); }
// 실제 이미지(영상 표지와 같은 그림)를 그려 카드에 올린다. 그리는 사이 글자가 또 바뀌었으면 버린다.
let TH_Q = new Set(), TH_ALL = false; const TH_V = {};
async function thReal(i) { const el = document.querySelectorAll("#thMine .th")[i]; if (!el || !P.covers?.[i]) return null; const v = TH_V[i] = (TH_V[i] || 0) + 1; el.classList.add("busy");
  try { const r = await api("/api/thumb1", { id: P.id, i }); if (TH_V[i] != v) return null; P.coverFiles = P.coverFiles || []; P.coverFiles[i] = r.file;
    const im = el.querySelector(".real"); im.src = r.file; im.hidden = false; return r.file; } catch (e) { toast(e.message, 4000); return null; } finally { if (TH_V[i] == v) el.classList.remove("busy"); } }
async function thDown(i) { if (TH_T) { TH_Q.add(i); await thSave(); } const f = (!TH_Q.has(i) && !document.querySelectorAll("#thMine .th")[i]?.querySelector(".real").hidden && P.coverFiles?.[i]) || await thReal(i); if (f) await saveFile("cover", i); }
function thEdit(i) { const el = document.querySelectorAll("#thMine .th")[i], g = f => el.querySelector(`[data-f=${f}]`).value;
  el.querySelector(".pv i").textContent = g("band"); el.querySelector(".pv i").hidden = !g("band"); el.querySelector(".pv b").textContent = g("l1"); el.querySelector(".pv .l2").textContent = g("l2");
  el.querySelector(".real").hidden = true; TH_V[i] = (TH_V[i] || 0) + 1; TH_Q.add(i); clearTimeout(TH_T); TH_T = setTimeout(thSave, 700); }
function thDirty() { document.querySelectorAll("#thMine .pv").forEach(p => p.style.backgroundImage = thBgUrl() ? `url("${thBgUrl()}")` : "none"); document.querySelectorAll("#thMine .real").forEach(x => x.hidden = true); TH_ALL = true; clearTimeout(TH_T); TH_T = setTimeout(thSave, 300); }
function thAdd() { P.covers = [...thRead(), { band: "", l1: "", l2: "", type: "직접" }]; drawThumb(); thSave(); }
function thDel(i) { const c = thRead(); c.splice(i, 1); P.covers = c; (P.coverFiles || []).splice(i, 1); if (i < TH_CUR) TH_CUR--; if (TH_CUR >= c.length) TH_CUR = 0; drawThumb(); thSave(); }
function thPick(i) { TH_CUR = i; document.querySelectorAll("#thMine .th").forEach((el, k) => { el.classList.toggle("on", k == i); el.querySelector(".pick").hidden = k != i; }); thSave(); }
async function rewriteCovers() { if (!P) return; try { await api("/api/covers", { id: P.id }); } catch (e) { return toast(e.message, 4000); } showJob({ step: "covers", logs: ["표지 문구 다시 쓰는 중…"] }); poll(P.id); }
async function makeThumbs() { if (!P) return; const covers = thRead(); if (!covers.some(c => c.l1 || c.l2)) return toast("문구 없음"); clearTimeout(TH_T);
  try { await api("/api/thumbs", { id: P.id, covers, bg: $("thBg").value, cover: TH_CUR }); } catch (e) { return toast(e.message, 4000); }
  showJob({ step: "thumbs", logs: ["썸네일 시작"] }); poll(P.id); }
function drawThumb() {
  $("thRef").innerHTML = ""; $("thMine").innerHTML = ""; $("thBg").innerHTML = "";
  if (!P) return; const refs = refKeys(), th = PROFILES.find(x => x.id == P.profile)?.theme || {};
  $("thBg").innerHTML = opt([["", "배경 자동"], ["none", "배경 없음"], ...(P.sources || []).filter(f => /\.(jpe?g|png|webp)$/i.test(f)).map(f => [f, f])], P.coverBg || "");
  $("thRef").innerHTML = refs.map(k => { const V = P.vids[k], T = (P.ra || {})[k]?.thumb;
    return `<div class="card"><div class="ch"><h2>레퍼런스${refs.length > 1 ? " " + k.toUpperCase() : ""}</h2><span class="chip">${esc(V.who || "")}</span></div><div class="cb thref"><img src="${V.coverRef || V.frames + "/01.jpg"}" alt="">${T ? `<div>${rows([["문구", esc(T.text)], ["배치", esc(T.layout)], ["공식", esc(T.formula)], ["가져올 것", ul(T.take)], ["뺄 것", ul(T.drop)]])}</div>` : ""}</div></div>`; }).join("");
  const list = P.covers || (P.cover ? [P.cover] : []); TH_CUR = Math.max(0, list.findIndex(c => c.l1 == P.cover?.l1 && c.l2 == P.cover?.l2));
  const bg = thBgUrl();
  $("thMine").style.cssText = `--pbg:${th.bg || "#0b0d12"};--pac:${(P.layout?.type == "panel" && P.layout.colors?.title) || th.accent || "#ffd60a"};--pink:${th.ink || "#fff"}`;
  $("thMine").innerHTML = list.map((c, i) => `<div class="card th${i == TH_CUR ? " on" : ""}"><button class="thimg" onclick="thPick(${i})"><div class="pv${P.layout?.type == "panel" ? " pn" : ""}" style="background-image:${bg ? `url('${bg}')` : "none"}"><i${c.band ? "" : " hidden"}>${esc(c.band || "")}</i><b>${esc(c.l1 || "")}</b><b class="l2">${esc(c.l2 || "")}</b></div><img class="real" alt=""${P.coverFiles?.[i] ? ` src="${P.coverFiles[i]}"` : " hidden"}><span class="cover-busy">준비 중</span></button>
      <div class="cb"><div class="thact">${c.type ? `<span class="chip b" title="${esc(c.type)}">${esc(c.type)}</span>` : ""}<span class="chip g pick"${i == TH_CUR ? "" : " hidden"}>선택</span><div class="grow"></div><button class="ib s dl" title="내려받기" onclick="thDown(${i})">${ms("download")}</button><button class="ib s" title="삭제" onclick="thDel(${i})">${ms("close")}</button></div>
      <input class="in" data-f="band" value="${esc(c.band || "")}" oninput="thEdit(${i})"><input class="in b" data-f="l1" value="${esc(c.l1 || "")}" oninput="thEdit(${i})"><input class="in b" data-f="l2" value="${esc(c.l2 || "")}" oninput="thEdit(${i})">
      ${c.why ? `<small>${esc(c.why)}</small>` : ""}${c.from ? `<small class="from">${esc(c.from)}</small>` : ""}</div></div>`).join("") || '<div class="empty">없음</div>';
  thFill(); }
// 아직 그려지지 않은 표지는 썸네일 화면이 열려 있을 때 차례로 그린다
let TH_FILL = false;
async function thFill() { if (TH_FILL || ROUTE != "thumb" || JOB || !P) return; TH_FILL = true; const id = P.id;
  try { for (let i = 0; i < (P.covers || []).length; i++) { if (P?.id != id || JOB || ROUTE != "thumb") break; if (!P.coverFiles?.[i] && (P.covers[i].l1 || P.covers[i].l2)) if (!await thReal(i)) break; } } finally { TH_FILL = false; } }

// ── 목소리 ──
let VOICES = null, VC_AUDIO = null;
const vcNow = () => VOICES?.voices.find(v => v.id == (P?.voice || VOICES.default)) || VOICES?.voices[0];
async function drawVoice() { if (!VOICES) { try { VOICES = await api("/api/voices"); } catch (e) { VOICES = { voices: [] }; } }
  const v = vcNow(); $("vcSel").innerHTML = opt(VOICES.voices.map(x => [x.id, x.name + (x.id == VOICES.default ? " · 기본" : "")]), v?.id || "");
  $("vcPlay").hidden = !v; if (!v) $("vcSel").innerHTML = opt([["", "등록된 목소리 없음"]], "");
  $("vcFormat").innerHTML = opt([["solo", "한 사람"], ["dialog", "2인 대화"]], P?.format || "solo");
  $("vcSpeed").hidden = v?.engine == "google"; $("vcSpeed").innerHTML = opt([0.9, 1, 1.05, 1.1, 1.15, 1.2, 1.3].map(x => [String(x), x + "배"]), String(P?.speed || v?.speed || 1.1));
  }
async function saveVoice() { const id = $("vcSel").value, ch = id != (P.voice || VOICES.default); P.voice = id == VOICES.default ? "" : id;
  if (ch) { P.speed = undefined; } else P.speed = +$("vcSpeed").value;
  try { await api("/api/update", { id: P.id, voice: P.voice, speed: P.speed ?? null }); toast("저장됨"); } catch (e) { toast(e.message); } drawVoice(); }
function playVoice() { const v = vcNow(); if (!v) return; if (VC_AUDIO) { VC_AUDIO.pause(); const same = VC_AUDIO._id == v.id; VC_AUDIO = null; if (same) return; }
  VC_AUDIO = new Audio(v.sample || v.ref); VC_AUDIO._id = v.id; VC_AUDIO.onended = () => VC_AUDIO = null; VC_AUDIO.play().catch(() => { VC_AUDIO = null; toast("재생 실패"); }); }
async function saveFormat() { P.format = $("vcFormat").value; try { await api("/api/update", { id: P.id, format: P.format }); toast("저장됨 · 다음 기획부터"); } catch (e) { toast(e.message); } }
