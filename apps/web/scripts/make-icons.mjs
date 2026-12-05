// Draws the app icons (PNG) from public/icon.svg. Run `node apps/web/scripts/make-icons.mjs` after changing the SVG.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const dir = join(import.meta.dirname, '../public');
const svg = readFileSync(join(dir, 'icon.svg'), 'utf8');
const png = (source, size) => new Resvg(source, { fitTo: { mode: 'width', value: size } }).render().asPng();

writeFileSync(join(dir, 'icon-192.png'), png(svg, 192));
writeFileSync(join(dir, 'icon-512.png'), png(svg, 512));
writeFileSync(join(dir, 'apple-touch-icon.png'), png(svg, 180));
// Maskable: the artwork shrunk into the central safe zone on a full-bleed background, so any mask shape keeps it.
const inner = svg.replace(/<svg[^>]*>/, '').replace('</svg>', '').replace(/<rect[^>]*\/>/, '');
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#2b1d17"/><g transform="translate(102.4 102.4) scale(0.6)">${inner}</g></svg>`;
writeFileSync(join(dir, 'icon-maskable-512.png'), png(maskable, 512));
console.log('Icons written to apps/web/public');
