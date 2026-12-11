// Renders the favicon glyph into the PNG app icons a web app manifest needs.
// Pure Node: a scanline rasterizer plus a minimal PNG encoder, so the build
// keeps its "no image tooling required" promise. Run with `npm run icons`.
import { deflateSync } from "node:zlib";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const BRAND = [0x17, 0x70, 0x5c]; // matches --primary and the favicon plate
const INK = [0xff, 0xff, 0xff];
const VIEW = 64; // the favicon.svg viewBox
const PLATE_RADIUS = 17;
const STROKE = 3;
const SAMPLES = 4; // supersampling factor per axis

// public/favicon.svg, flattened to absolute segments: the open book and its spine.
const GLYPH = [
  ["M", 32, 20],
  ["C", 27, 15, 18, 15, 11, 17],
  ["L", 11, 46],
  ["C", 19, 44, 26, 45, 32, 49],
  ["C", 38, 45, 45, 44, 53, 46],
  ["L", 53, 17],
  ["C", 46, 15, 37, 15, 32, 20],
  ["M", 32, 20],
  ["L", 32, 49],
];

const lerp = (a, b, t) => a + (b - a) * t;

// Walks the glyph and returns dense centre points; stamping a disc on each one
// reproduces SVG's round caps and joins without any path-offset maths.
function glyphPoints(step) {
  const points = [];
  let cursor = [32, 20];
  for (const [kind, ...args] of GLYPH) {
    if (kind === "M") { cursor = [args[0], args[1]]; points.push(cursor); continue; }
    const end = kind === "L" ? [args[0], args[1]] : [args[4], args[5]];
    const length = Math.hypot(end[0] - cursor[0], end[1] - cursor[1]) * (kind === "C" ? 1.6 : 1);
    const count = Math.max(2, Math.ceil(length / step));
    for (let i = 1; i <= count; i++) {
      const t = i / count;
      if (kind === "L") { points.push([lerp(cursor[0], end[0], t), lerp(cursor[1], end[1], t)]); continue; }
      const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
      points.push([
        a * cursor[0] + b * args[0] + c * args[2] + d * args[4],
        a * cursor[1] + b * args[1] + c * args[3] + d * args[5],
      ]);
    }
    cursor = end;
  }
  return points;
}

const insidePlate = (x, y) => {
  const dx = Math.max(PLATE_RADIUS - x, x - (VIEW - PLATE_RADIUS), 0);
  const dy = Math.max(PLATE_RADIUS - y, y - (VIEW - PLATE_RADIUS), 0);
  return dx * dx + dy * dy <= PLATE_RADIUS * PLATE_RADIUS;
};

// `plate: "rounded"` keeps the favicon's rounded square with transparent corners;
// "full" bleeds the brand colour to the edges, which is what maskable and iOS icons need;
// "circle" is Android's round launcher icon, "none" draws only the glyph (Android adaptive foreground).
function render(size, { plate = "rounded", scale = 1 } = {}) {
  const dim = size * SAMPLES;
  const unit = dim / VIEW; // supersampled pixels per viewBox unit
  const big = new Uint8Array(dim * dim * 4);
  for (let y = 0; y < dim; y++) {
    for (let x = 0; x < dim; x++) {
      if (plate === "none") continue;
      if (plate === "rounded" && !insidePlate((x + 0.5) / unit, (y + 0.5) / unit)) continue;
      if (plate === "circle" && Math.hypot((x + 0.5) / unit - VIEW / 2, (y + 0.5) / unit - VIEW / 2) > VIEW / 2) continue;
      const at = (y * dim + x) * 4;
      big[at] = BRAND[0]; big[at + 1] = BRAND[1]; big[at + 2] = BRAND[2]; big[at + 3] = 255;
    }
  }
  const radius = (STROKE / 2) * scale * unit;
  for (const [px, py] of glyphPoints(0.35)) {
    const cx = (VIEW / 2 + (px - VIEW / 2) * scale) * unit;
    const cy = (VIEW / 2 + (py - VIEW / 2) * scale) * unit;
    const x0 = Math.max(0, Math.floor(cx - radius)), x1 = Math.min(dim - 1, Math.ceil(cx + radius));
    const y0 = Math.max(0, Math.floor(cy - radius)), y1 = Math.min(dim - 1, Math.ceil(cy + radius));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
        if (dx * dx + dy * dy > radius * radius) continue;
        const at = (y * dim + x) * 4;
        big[at] = INK[0]; big[at + 1] = INK[1]; big[at + 2] = INK[2]; big[at + 3] = 255;
      }
    }
  }
  // Box-downsample in premultiplied space so the rounded corners stay clean.
  const out = new Uint8Array(size * size * 4);
  const per = SAMPLES * SAMPLES;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const at = ((y * SAMPLES + sy) * dim + x * SAMPLES + sx) * 4;
          const alpha = big[at + 3];
          r += big[at] * alpha; g += big[at + 1] * alpha; b += big[at + 2] * alpha; a += alpha;
        }
      }
      const at = (y * size + x) * 4;
      if (a) { out[at] = Math.round(r / a); out[at + 1] = Math.round(g / a); out[at + 2] = Math.round(b / a); }
      out[at + 3] = Math.round(a / per);
    }
  }
  return out;
}

const CRC = Int32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, body) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0); head.write(type, 4, "ascii");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, tail]);
}
function encodePng(size, rgba) {
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4);
  header[8] = 8; header[9] = 6; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const ICONS = [
  { file: "icon-192.png", size: 192 },
  { file: "icon-512.png", size: 512 },
  // Maskable icons are cropped to a safe circle, so the glyph shrinks and the plate bleeds.
  { file: "maskable-512.png", size: 512, options: { plate: "full", scale: 0.66 } },
  { file: "apple-touch-icon.png", size: 180, options: { plate: "full", scale: 0.84 } },
];
// Android launcher icons, one set per screen density (mdpi = 1x). The adaptive foreground
// sits on a 108dp canvas whose middle 66dp always stays visible, so the glyph shrinks to fit.
const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const ANDROID = Object.entries(DENSITIES).flatMap(([name, k]) => [
  { file: `mipmap-${name}/ic_launcher.png`, size: 48 * k },
  { file: `mipmap-${name}/ic_launcher_round.png`, size: 48 * k, options: { plate: "circle", scale: 0.78 } },
  { file: `mipmap-${name}/ic_launcher_foreground.png`, size: 108 * k, options: { plate: "none", scale: 0.62 } },
]);

const target = fileURLToPath(new URL("../public/icons/", import.meta.url));
await mkdir(target, { recursive: true });
for (const icon of ICONS) {
  await writeFile(target + icon.file, encodePng(icon.size, render(icon.size, icon.options)));
  console.log(`icons/${icon.file} ${icon.size}×${icon.size}`);
}
const res = fileURLToPath(new URL("../android/app/src/main/res/", import.meta.url));
for (const icon of ANDROID) {
  await mkdir(res + icon.file.split("/")[0], { recursive: true });
  await writeFile(res + icon.file, encodePng(icon.size, render(icon.size, icon.options)));
  console.log(`android/${icon.file} ${icon.size}×${icon.size}`);
}
