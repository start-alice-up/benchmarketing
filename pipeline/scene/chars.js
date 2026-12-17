// 캐릭터 그리기: 주제에 나오는 기관·회사·인물마다 특징을 정해 SVG로 그린다.
// charSVG(특징, 표정, 입 벌림 0~1) → SVG 문자열.  화면(web)과 장면 템플릿이 함께 쓴다.
// 특징: { shape: blob|box|chip|building|coin|person, color, color2, badge, glasses, hair: none|short|side|long|bun|bald,
//         hat: none|cap|hardhat|crown|judge, tie, jacket, skin, antenna }
// 표정: neutral | angry | worried | happy | surprised | smug
(function (root) {
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const ok = c => /^#[0-9a-f]{3,8}$/i.test(c || "") ? c : null;

  function charSVG(c = {}, expr = "neutral", open = 0) {
    const col = ok(c.color) || "#7cf5c4", col2 = ok(c.color2) || "#ffd60a", skin = ok(c.skin) || "#f3c9a5", jacket = ok(c.jacket) || "#1f2a44", S = 'stroke="#fff" stroke-width="7"';
    let body = "", fx = 120, fy = 132;
    switch (c.shape) {
      case "box": body = `<rect x="36" y="52" width="168" height="170" rx="42" fill="${col}" ${S}/>`; fy = 128; break;
      case "chip": body = [70, 110, 150, 190].map(y => `<rect x="18" y="${y - 6}" width="26" height="12" rx="4" fill="#cfd6e4"/><rect x="196" y="${y - 6}" width="26" height="12" rx="4" fill="#cfd6e4"/>`).join("")
        + [86, 120, 154].map(x => `<rect x="${x - 6}" y="30" width="12" height="26" rx="4" fill="#cfd6e4"/>`).join("") + `<rect x="40" y="52" width="160" height="170" rx="20" fill="${col}" ${S}/><rect x="56" y="68" width="128" height="138" rx="10" fill="none" stroke="#0003" stroke-width="4"/>`; fy = 126; break;
      case "building": body = `<rect x="44" y="92" width="152" height="130" fill="${col}" ${S}/><polygon points="24,96 120,30 216,96" fill="${col2}" ${S} stroke-linejoin="round"/>`
        + [62, 178].map(x => `<rect x="${x - 7}" y="100" width="14" height="118" fill="#fff" opacity=".55"/>`).join(""); fy = 150; break;
      case "coin": body = `<circle cx="120" cy="136" r="88" fill="${col}" ${S}/><circle cx="120" cy="136" r="72" fill="none" stroke="#0002" stroke-width="6"/>`; fy = 134; break;
      case "person": body = `<path d="M34 240 Q40 176 120 172 Q200 176 206 240 Z" fill="${jacket}" ${S}/><path d="M100 176 L120 204 L140 176 Z" fill="#fff"/>`
        + `<circle cx="120" cy="106" r="68" fill="${skin}" ${S}/>`; fy = 106; break;
      default: body = `<ellipse cx="120" cy="138" rx="88" ry="84" fill="${col}" ${S}/>`; fy = 132;
    }
    // 머리카락(사람) · 모자
    let top = ""; const hc = ok(c.hairColor) || "#222";
    if (c.shape == "person") top += { short: `<path d="M54 96 Q58 34 120 34 Q182 34 186 96 Q160 62 120 62 Q80 62 54 96 Z" fill="${hc}"/>`,
      side: `<path d="M52 100 Q52 32 124 34 Q190 38 188 100 Q170 70 96 66 Q70 76 52 100 Z" fill="${hc}"/>`,
      long: `<path d="M48 150 Q36 30 120 32 Q204 30 192 150 L176 150 Q184 70 120 64 Q56 70 64 150 Z" fill="${hc}"/>`,
      bun: `<circle cx="120" cy="30" r="22" fill="${hc}"/><path d="M54 96 Q58 40 120 40 Q182 40 186 96 Q160 66 120 66 Q80 66 54 96 Z" fill="${hc}"/>`,
      bald: `<path d="M70 62 Q120 40 170 62" stroke="#fff8" stroke-width="6" fill="none" stroke-linecap="round"/>` }[c.hair] || "";
    const hy = c.shape == "person" ? 44 : c.shape == "building" ? 34 : 50;
    top += { cap: `<path d="M62 ${hy + 10} Q120 ${hy - 46} 178 ${hy + 10} Z" fill="${col2}" ${S}/><rect x="150" y="${hy + 2}" width="62" height="14" rx="7" fill="${col2}" ${S}/>`,
      hardhat: `<path d="M56 ${hy + 12} Q120 ${hy - 52} 184 ${hy + 12} Z" fill="#ffb300" ${S}/><rect x="44" y="${hy + 6}" width="152" height="14" rx="7" fill="#ffb300" ${S}/>`,
      crown: `<polygon points="70,${hy + 12} 70,${hy - 30} 96,${hy - 8} 120,${hy - 40} 144,${hy - 8} 170,${hy - 30} 170,${hy + 12}" fill="#ffd60a" ${S} stroke-linejoin="round"/>`,
      judge: `<rect x="66" y="${hy - 24}" width="108" height="36" rx="8" fill="#111" ${S}/><rect x="52" y="${hy + 6}" width="136" height="12" rx="6" fill="#111" ${S}/>` }[c.hat] || "";
    if (c.antenna) top += `<path d="M120 ${hy + 4} v-30" stroke="#fff" stroke-width="7" stroke-linecap="round"/><circle cx="120" cy="${hy - 30}" r="11" fill="${col2}" ${S}/>`;

    // 얼굴
    const ex = 30, ey = fy - 6, E = { neutral: [20, 9, 0, 2], angry: [20, 10, 0, 3], worried: [21, 8, 0, 4], happy: [0, 0, 0, 0], surprised: [24, 6, 0, 0], smug: [20, 9, 4, 3] }[expr] || [20, 9, 0, 2];
    let face = "";
    if (expr == "happy") face += [-1, 1].map(d => `<path d="M${fx + d * ex - 18} ${ey + 6} Q${fx + d * ex} ${ey - 18} ${fx + d * ex + 18} ${ey + 6}" stroke="#111" stroke-width="8" fill="none" stroke-linecap="round"/>`).join("");
    else face += [-1, 1].map(d => `<circle cx="${fx + d * ex}" cy="${ey}" r="${E[0]}" fill="#fff" stroke="#111" stroke-width="3"/><circle cx="${fx + d * ex + E[2]}" cy="${ey + E[3]}" r="${E[1]}" fill="#111"/>`).join("");
    if (expr == "smug") face += `<rect x="${fx - ex - 22}" y="${ey - 22}" width="44" height="16" fill="${c.shape == "person" ? skin : col}"/><rect x="${fx + ex - 22}" y="${ey - 22}" width="44" height="16" fill="${c.shape == "person" ? skin : col}"/>`;
    const brow = (d, y1, y2) => `<path d="M${fx + d * (ex + 22)} ${ey + y1} L${fx + d * (ex - 20)} ${ey + y2}" stroke="#111" stroke-width="9" stroke-linecap="round"/>`;
    face += { angry: brow(-1, -40, -24) + brow(1, -40, -24), worried: brow(-1, -26, -40) + brow(1, -26, -40), surprised: brow(-1, -44, -44) + brow(1, -44, -44), smug: brow(-1, -30, -30) + brow(1, -44, -36) }[expr] || "";
    if (c.glasses) face += [-1, 1].map(d => `<circle cx="${fx + d * ex}" cy="${ey}" r="27" fill="#fff2" stroke="#111" stroke-width="6"/>`).join("") + `<path d="M${fx - 4} ${ey} h8" stroke="#111" stroke-width="6"/>`;
    // 입: 말할 때(open) 벌어진다
    const my = fy + 42, o = Math.max(0, Math.min(1, open));
    face += { angry: `<rect x="${fx - 26}" y="${my - 8 - o * 6}" width="52" height="${16 + o * 18}" rx="8" fill="#b3261e" stroke="#111" stroke-width="5"/><rect x="${fx - 20}" y="${my - 6 - o * 6}" width="40" height="7" fill="#fff"/>`,
      worried: `<path d="M${fx - 24} ${my + 8} Q${fx - 12} ${my - 8 - o * 4} ${fx} ${my + 4} Q${fx + 12} ${my + 14 + o * 8} ${fx + 24} ${my}" stroke="#111" stroke-width="8" fill="${o > .3 ? "#b3261e" : "none"}" stroke-linecap="round"/>`,
      happy: `<path d="M${fx - 32} ${my - 6} Q${fx} ${my + 30 + o * 16} ${fx + 32} ${my - 6} Z" fill="#b3261e" stroke="#111" stroke-width="6" stroke-linejoin="round"/>`,
      surprised: `<ellipse cx="${fx}" cy="${my + 4}" rx="${14 + o * 4}" ry="${18 + o * 8}" fill="#b3261e" stroke="#111" stroke-width="6"/>`,
      smug: `<path d="M${fx - 20} ${my + 4} Q${fx + 6} ${my + 16 + o * 10} ${fx + 30} ${my - 10}" stroke="#111" stroke-width="8" fill="none" stroke-linecap="round"/>` }[expr]
      || `<path d="M${fx - 22} ${my} Q${fx} ${my + 14 + o * 22} ${fx + 22} ${my}${o > .2 ? " Z" : ""}" stroke="#111" stroke-width="8" fill="${o > .2 ? "#b3261e" : "none"}" stroke-linecap="round" stroke-linejoin="round"/>`;
    if (expr == "worried") face += `<path d="M${fx + 74} ${fy - 50} q14 22 0 30 q-14 -8 0 -30" fill="#8fd3ff" stroke="#fff" stroke-width="3"/>`;
    if (expr == "angry") face += `<path d="M${fx + 66} ${fy - 62} l14 -8 m-4 18 l16 2 m-26 -28 l4 -16" stroke="${c.shape == "person" ? "#e5343d" : "#fff"}" stroke-width="6" stroke-linecap="round"/>`;

    // 넥타이 · 이름표
    let low = "";
    if (c.tie) low += `<polygon points="120,${c.shape == "person" ? 190 : 200} 108,${c.shape == "person" ? 232 : 238} 120,246 132,${c.shape == "person" ? 232 : 238}" fill="#e5343d" stroke="#fff" stroke-width="4"/>`;
    if (c.badge) { const w = Math.min(200, 38 + String(c.badge).length * 21);
      low += `<rect x="${120 - w / 2}" y="222" width="${w}" height="36" rx="10" fill="#111" stroke="#fff" stroke-width="4"/><text x="120" y="248" text-anchor="middle" font-family="Pretendard,'Malgun Gothic',sans-serif" font-size="24" font-weight="900" fill="#fff">${esc(c.badge)}</text>`; }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 264">${body}${top}${face}${low}</svg>`;
  }
  root.charSVG = charSVG;
})(typeof window !== "undefined" ? window : globalThis);
