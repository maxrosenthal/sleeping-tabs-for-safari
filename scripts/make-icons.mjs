// Renders the Sleeping Tabs icon (crescent moon and a small "z" on an indigo tile) into
// extension/icons/icon-<size>.png. Run: node scripts/make-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng } from './lib/png.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, '..', 'extension', 'icons');
const SIZES = [16, 32, 48, 64, 96, 128, 256, 512];
const SS = 4; // supersampling per axis

function roundedRect(x, y, r) {
  const dx = Math.max(Math.abs(x - 0.5) - (0.5 - r), 0);
  const dy = Math.max(Math.abs(y - 0.5) - (0.5 - r), 0);
  return Math.hypot(dx, dy) <= r;
}
const inCircle = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
function nearSegment(x, y, ax, ay, bx, by, w) {
  const vx = bx - ax, vy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(x - (ax + t * vx), y - (ay + t * vy)) <= w;
}

function sample(x, y) {
  if (!roundedRect(x, y, 0.22)) return null;
  const moon = inCircle(x, y, 0.45, 0.55, 0.28) && !inCircle(x, y, 0.58, 0.44, 0.24);
  const w = 0.032;
  const z =
    nearSegment(x, y, 0.62, 0.2, 0.8, 0.2, w) ||
    nearSegment(x, y, 0.8, 0.2, 0.62, 0.38, w) ||
    nearSegment(x, y, 0.62, 0.38, 0.8, 0.38, w);
  if (moon || z) return [255, 246, 222];
  const t = y; // vertical gradient
  return [Math.round(98 - 50 * t), Math.round(92 - 50 * t), Math.round(224 - 96 * t)];
}

function render(size) {
  const buf = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = sample((px + (sx + 0.5) / SS) / size, (py + (sy + 0.5) / SS) / size);
          if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
        }
      }
      const i = (py * size + px) * 4;
      if (a) {
        buf[i] = Math.round(r / a);
        buf[i + 1] = Math.round(g / a);
        buf[i + 2] = Math.round(b / a);
        buf[i + 3] = Math.round((a / (SS * SS)) * 255);
      }
    }
  }
  return encodePng(size, size, buf);
}

fs.mkdirSync(outDir, { recursive: true });
for (const s of SIZES) fs.writeFileSync(path.join(outDir, `icon-${s}.png`), render(s));
console.log('wrote', SIZES.map((s) => `icon-${s}.png`).join(', '));
