// Draws the Agentic Room logo ("Orbit", Midnight + mint) as a PNG. Source design: assets/logo.svg.
// Usage: node assets/make-icon.cjs <out.png> <size>
const zlib = require("zlib"), fs = require("fs");
const [out, sizeArg] = process.argv.slice(2); const N = Number(sizeArg) || 512, SS = 4;
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const BG1 = hex("#0F172A"), BG2 = hex("#1E293B"), FG = hex("#5EEAD4");
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
// all geometry in the SVG's 512-unit space
const rrect = (x, y, cx, cy, hw, hh, r) => { const qx = Math.abs(x - cx) - hw + r, qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r; };
function shade(x, y) {
  if (rrect(x, y, 256, 256, 256, 256, 116) > 0) return null;          // outside the rounded square
  const bg = mix(BG1, BG2, Math.max(0, Math.min(1, (x + y) / 1024))); // diagonal gradient
  let c = bg;
  const d0 = Math.hypot(x - 256, y - 256);
  if (Math.abs(d0 - 112) <= 8) c = mix(bg, FG, 0.9);                   // orbit ring
  if (d0 <= 44) c = FG;                                                // lead
  for (const [cx, cy] of [[159, 200], [353, 312]]) {                   // workers: bg-coloured gap ring, then dot
    const d = Math.hypot(x - cx, y - cy);
    if (d <= 36) c = bg;
    if (d <= 24) c = FG;
  }
  return c;
}
const row = N * 4 + 1, px = Buffer.alloc(N * row), k = 512 / N;
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  let r = 0, g = 0, b = 0, n = 0;
  for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) {
    const s = shade((x + (i + 0.5) / SS) * k, (y + (j + 0.5) / SS) * k);
    if (s) { r += s[0]; g += s[1]; b += s[2]; n++; }
  }
  const o = y * row + 1 + x * 4;
  if (n) { px[o] = r / n; px[o + 1] = g / n; px[o + 2] = b / n; }
  px[o + 3] = Math.round((255 * n) / (SS * SS));
}
const crc = (buf) => { let c = ~0; for (const v of buf) { c ^= v; for (let q = 0; q < 8; q++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ih = Buffer.alloc(13); ih.writeUInt32BE(N, 0); ih.writeUInt32BE(N, 4); ih[8] = 8; ih[9] = 6;
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(px, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
