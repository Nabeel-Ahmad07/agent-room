// Draws the Agent Room logo with signed-distance shapes and 4x4 supersampling. Usage: node make-icon.cjs out.png size
const zlib = require("zlib"), fs = require("fs");
const [out, sizeArg] = process.argv.slice(2); const N = Number(sizeArg) || 512, SS = 4;
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const over = (dst, src, a) => mix(dst, src, Math.max(0, Math.min(1, a)));
const rrect = (x, y, cx, cy, hw, hh, r) => { const qx = Math.abs(x - cx) - hw + r, qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r; };
const seg = (x, y, ax, ay, bx, by) => { const px = x - ax, py = y - ay, dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy))); return Math.hypot(px - dx * t, py - dy * t); };
// geometry in a 0..1 square
const L = [0.5, 0.33], A = [0.29, 0.68], B = [0.71, 0.68];
const nodes = [[L, 0.105, [255, 196, 87]], [A, 0.085, [86, 214, 255]], [B, 0.085, [120, 235, 160]]];
// 5-point star on the lead node
const STAR = Array.from({ length: 10 }, (_, k) => { const r = k % 2 ? 0.024 : 0.058, a = -Math.PI / 2 + (k * Math.PI) / 5;
  return [L[0] + r * Math.cos(a), L[1] + 0.004 + r * Math.sin(a)]; });
function inPoly(x, y, P) { let inside = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside; }
  return inside; }
function shade(x, y) {
  const bg = rrect(x, y, 0.5, 0.5, 0.5, 0.5, 0.2);
  if (bg > 0) return [0, 0, 0, 0];
  let c = mix([40, 36, 92], [18, 20, 44], Math.min(1, Math.hypot(x - 0.3, y - 0.2) / 1.0)); // indigo glow, top-left
  // the "room": a soft inset frame
  const frame = Math.abs(rrect(x, y, 0.5, 0.5, 0.40, 0.40, 0.13)) - 0.006;
  c = over(c, [255, 255, 255], frame < 0 ? 0.14 : 0);
  // links between lead and workers, and between workers
  for (const [p, q, a] of [[L, A, 0.75], [L, B, 0.75], [A, B, 0.35]]) if (seg(x, y, ...p, ...q) < 0.018) c = over(c, [235, 238, 255], a);
  for (const [[nx, ny], r, col] of nodes) {
    const d = Math.hypot(x - nx, y - ny);
    if (d < r + 0.03) c = over(c, [18, 20, 44], 1);            // gap ring so nodes sit on top of links
    if (d < r + 0.018) c = over(c, [255, 255, 255], 1);         // white ring
    if (d < r) c = over(c, col, 1);
  }
  // small star on the lead node
  if (inPoly(x, y, STAR)) c = over(c, [255, 255, 255], 0.97);
  return [...c, 255];
}
const row = N * 4 + 1, px = Buffer.alloc(N * row);
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  let acc = [0, 0, 0, 0];
  for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) {
    const s = shade((x + (i + 0.5) / SS) / N, (y + (j + 0.5) / SS) / N);
    acc = [acc[0] + s[0] * s[3], acc[1] + s[1] * s[3], acc[2] + s[2] * s[3], acc[3] + s[3]];
  }
  const a = acc[3] / (SS * SS), o = y * row + 1 + x * 4;
  px[o] = acc[3] ? acc[0] / acc[3] : 0; px[o + 1] = acc[3] ? acc[1] / acc[3] : 0; px[o + 2] = acc[3] ? acc[2] / acc[3] : 0; px[o + 3] = a;
}
const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ih = Buffer.alloc(13); ih.writeUInt32BE(N, 0); ih.writeUInt32BE(N, 4); ih[8] = 8; ih[9] = 6;
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(px, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
