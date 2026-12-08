// Scan-to-vote QR with Homer in the middle.
// Error correction level H (the strongest) so the centre cover still scans.
// Usage: node media/qr-gen.mjs  → public/qr.svg
import { writeFile } from "node:fs/promises";
import QRCode from "qrcode";

const TARGET = "https://is-ethical.tryskepsis.com/";
const INK = "#161a3a";
const BRAND = "#3446c9";
const GOLD = "#a87402";

// Homer, copied from public/app.js mascot() with the palette inlined
// (a standalone SVG can't use the page's CSS variables) and the ground shadow dropped.
function homer() {
  const leaves = [...Array(7)].map((_, i) => {
    const t = (190 + i * 24) * Math.PI / 180;
    const x = 98 + 15 * Math.cos(t), y = 58 + 11 * Math.sin(t);
    return `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="2.6" ry="5" fill="#4b8a2a" transform="rotate(${(t * 180 / Math.PI + 90).toFixed(0)} ${x.toFixed(1)} ${y.toFixed(1)})"/>`;
  }).join("");
  return `<g>
    <path d="M22 88q-14 6-17-6" stroke="#e8c79c" stroke-width="6" stroke-linecap="round" fill="none"/>
    <ellipse cx="34" cy="95" rx="8" ry="7" fill="#e8c79c"/><ellipse cx="84" cy="95" rx="8" ry="7" fill="#e8c79c"/>
    <path d="M18 92q2-52 44-54 40 2 42 54z" fill="#c99a5e"/>
    <path d="M40 47q-5 22-2 45M53 41q-2 25 0 51M66 40v52M79 43q3 24 1 49M91 52q4 20 2 40" stroke="#9a6c38" stroke-width="3" fill="none" stroke-linecap="round"/>
    <g stroke="#a87402" stroke-width="2.4" stroke-linecap="round" fill="none">
      <path d="M84 72q2-16 2-40"/>
      <g transform="rotate(-8 86 30)"><path d="M68 30h36"/><path d="M68 30l-6 12h12zM104 30l-6 12h12z" fill="#fbefd0"/></g>
    </g>
    <circle cx="86" cy="29" r="3" fill="#d99a06"/>
    <path d="M84 74q-2-6 2-10" stroke="#e8c79c" stroke-width="7" stroke-linecap="round" fill="none"/>
    <path d="M92 60q22 0 28 18-8 8-24 6z" fill="#e8c79c"/>
    <ellipse cx="94" cy="54" rx="5" ry="9" fill="#e8c79c" transform="rotate(-25 94 54)"/>
    ${leaves}<circle cx="103" cy="68" r="2.8" fill="#3a2a18"/><circle cx="104" cy="67" r=".9" fill="#fff"/><path d="M105 77q5 4 10 0" stroke="#3a2a18" stroke-width="2" fill="none" stroke-linecap="round"/>
  </g>`;
}

const qr = QRCode.create(TARGET, { errorCorrectionLevel: "H" });
const size = qr.modules.size;
const quiet = 4;
const total = size + quiet * 2;

// Rounded data modules, skipping the three finder eyes (drawn custom below).
const eyeAt = (x, y) => {
  const inBox = (bx, by) => x >= bx && x < bx + 7 && y >= by && y < by + 7;
  return inBox(0, 0) || inBox(size - 7, 0) || inBox(0, size - 7);
};
let mods = "";
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    if (!qr.modules.get(x, y) || eyeAt(x, y)) continue;
    const t = (x + y) / (2 * size);
    mods += `<rect x="${x + quiet}" y="${y + quiet}" width="1" height="1" fill="${t < 0.5 ? INK : BRAND}"/>`;
  }
}
const eye = (ex, ey) => `
  <rect x="${ex + quiet + 0.12}" y="${ey + quiet + 0.12}" width="5.76" height="5.76" rx="1.7" fill="none" stroke="${BRAND}" stroke-width="1.24"/>
  <rect x="${ex + quiet + 2.1}" y="${ey + quiet + 2.1}" width="2.8" height="2.8" rx="0.85" fill="${INK}"/>`;
const eyes = eye(0, 0) + eye(size - 7, 0) + eye(0, size - 7);

// Centre cover: circular badge with a brand ring, Homer breaking out over the top edge.
const pad = Math.round(total * 0.24);
const cx = total / 2, cy = total / 2;
const badgeR = pad / 2 + 0.4;
const mascotScale = (pad * 0.94) / 124;
const mascotX = cx - (124 * mascotScale) / 2;
const mascotY = cy - badgeR + 0.6 - 26 * mascotScale;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}"><path fill="#ffffff" d="M0 0h${total}v${total}H0z"/><g shape-rendering="crispEdges">${mods}</g>${eyes}<circle cx="${cx}" cy="${cy}" r="${badgeR + 0.55}" fill="#ffffff"/><circle cx="${cx}" cy="${cy}" r="${badgeR}" fill="#ffffff" stroke="#d99a06" stroke-width="0.85"/><g transform="translate(${mascotX.toFixed(2)} ${mascotY.toFixed(2)}) scale(${mascotScale.toFixed(4)})" shape-rendering="auto">${homer()}</g></svg>`;

await writeFile(new URL("../public/qr.svg", import.meta.url), svg);
console.log(`qr.svg written: ${total}x${total} modules, centre pad ${pad} (${((pad / total) * 100).toFixed(0)}%)`);
