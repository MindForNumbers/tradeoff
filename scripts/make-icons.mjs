// Draws the TradeOff icon (the overlay's logo: a green gradient tile with a dark
// trend arrow) and writes:
//   extension/public/icons/icon-{16,32,48,128}.png   manifest, toolbar and popup
//   extension/public/icons/icon.svg                  the same mark as SVG
//   public/favicon.svg, public/favicon-32.png        dashboard favicon
// No dependencies: shapes are rasterized here with 8x8 supersampling and saved as PNG.
//   npm run icons
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));

// The logo's colors: Tailwind emerald-400 -> teal-600, arrow zinc-950.
const FROM = [0x34, 0xd3, 0x99];
const TO = [0x0d, 0x94, 0x88];
const INK = [0x09, 0x09, 0x0b];

// The arrow in the logo's 24-unit viewBox (Overlay.jsx: "M4 17l5-5 4 4 7-8" and "M15 8h5v5").
const STROKES = [
  [[4, 17], [9, 12], [13, 16], [20, 8]],
  [[15, 8], [20, 8], [20, 13]],
];

/**
 * Per-size layout. Small icons get a bigger, bolder arrow so it still reads at 16 px;
 * 128 px keeps some transparent padding, as Chrome's icon guidelines suggest.
 *   margin: transparent edge (px); radius: corner radius (share of the tile);
 *   glyph: arrow box (share of the tile); stroke: line width (viewBox units).
 */
const LAYOUT = {
  16: { margin: 0, radius: 0.25, glyph: 0.78, stroke: 3.2 },
  32: { margin: 0, radius: 0.27, glyph: 0.72, stroke: 2.9 },
  48: { margin: 2, radius: 0.28, glyph: 0.66, stroke: 2.7 },
  128: { margin: 8, radius: 0.28, glyph: 0.6, stroke: 2.5 },
};

const SAMPLES = 8;

function roundedRectDistance(x, y, cx, cy, half, r) {
  const qx = Math.abs(x - cx) - (half - r);
  const qy = Math.abs(y - cy) - (half - r);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return outside + Math.min(Math.max(qx, qy), 0) - r;
}

function segmentDistance(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function render(size) {
  const { margin, radius, glyph, stroke } = LAYOUT[size];
  const side = size - 2 * margin;
  const half = side / 2;
  const c = size / 2;
  const r = side * radius;
  const glyphSide = side * glyph;
  const unit = glyphSide / 24; // px per viewBox unit
  const g0 = c - glyphSide / 2;
  const segments = STROKES.flatMap((line) =>
    line.slice(1).map((p, i) => [
      [g0 + line[i][0] * unit, g0 + line[i][1] * unit],
      [g0 + p[0] * unit, g0 + p[1] * unit],
    ])
  );
  const halfStroke = (stroke * unit) / 2;

  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let a = 0;
      let rr = 0;
      let gg = 0;
      let bb = 0;
      for (let sy = 0; sy < SAMPLES; sy += 1) {
        for (let sx = 0; sx < SAMPLES; sx += 1) {
          const px = x + (sx + 0.5) / SAMPLES;
          const py = y + (sy + 0.5) / SAMPLES;
          if (roundedRectDistance(px, py, c, c, half, r) > 0) continue;
          const onArrow = segments.some(([p, q]) => segmentDistance(px, py, p, q) <= halfStroke);
          let color = INK;
          if (!onArrow) {
            const t = Math.max(0, Math.min(1, ((px - margin) + (py - margin)) / (2 * side))); // top-left -> bottom-right
            color = FROM.map((v, i) => v + (TO[i] - v) * t);
          }
          a += 1;
          rr += color[0];
          gg += color[1];
          bb += color[2];
        }
      }
      const o = (y * size + x) * 4;
      if (a > 0) {
        rgba[o] = Math.round(rr / a);
        rgba[o + 1] = Math.round(gg / a);
        rgba[o + 2] = Math.round(bb / a);
      }
      rgba[o + 3] = Math.round((a / (SAMPLES * SAMPLES)) * 255);
    }
  }
  return encodePng(size, size, rgba);
}

/* ---------- PNG ---------- */

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(width, height, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) {
    rows[y * (width * 4 + 1)] = 0; // no filter
    rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------- SVG ---------- */

const hex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

// 32-unit tile, matching the 32 px layout.
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
  <title>TradeOff</title>
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${hex(FROM)}"/>
      <stop offset="1" stop-color="${hex(TO)}"/>
    </linearGradient>
  </defs>
  <rect width="32" height="32" rx="${(32 * LAYOUT[32].radius).toFixed(2)}" fill="url(#g)"/>
  <g transform="translate(${(16 - (32 * LAYOUT[32].glyph) / 2).toFixed(3)} ${(16 - (32 * LAYOUT[32].glyph) / 2).toFixed(3)}) scale(${((32 * LAYOUT[32].glyph) / 24).toFixed(4)})"
     fill="none" stroke="${hex(INK)}" stroke-width="${LAYOUT[32].stroke}" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4 17l5-5 4 4 7-8"/>
    <path d="M15 8h5v5"/>
  </g>
</svg>
`;

/* ---------- write ---------- */

const iconsDir = path('../extension/public/icons/');
mkdirSync(iconsDir, { recursive: true });
for (const size of Object.keys(LAYOUT).map(Number)) {
  writeFileSync(`${iconsDir}icon-${size}.png`, render(size));
}
writeFileSync(`${iconsDir}icon.svg`, SVG);
writeFileSync(path('../public/favicon.svg'), SVG);
writeFileSync(path('../public/favicon-32.png'), render(32));
console.log('Wrote extension/public/icons/icon-{16,32,48,128}.png, icon.svg, public/favicon.svg and public/favicon-32.png');
