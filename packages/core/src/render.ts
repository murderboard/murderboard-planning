/**
 * Draws a reader view as a murder board: corkboard, pinned index cards, red string. Pure functions of the
 * view, so a stored snapshot always renders the same picture.
 */
import type { ReaderView, ReaderViewCard } from './readerView';

const CARD_W = 220;
const PAD = 70;
const HEADER = 90;
const LINE_H = 16;
const FONT = "Georgia, 'DejaVu Serif', serif";
const SANS = "'Helvetica Neue', Helvetica, Arial, 'DejaVu Sans', sans-serif";

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Greedy word wrap by approximate glyph width. */
function wrap(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if (line && (line + ' ' + w).length > maxChars) {
      lines.push(line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1]!.replace(/[ .,;:]*$/, '').slice(0, maxChars - 1) + '…';
    return kept;
  }
  return lines;
}

interface Laid {
  card: ReaderViewCard;
  x: number;
  y: number;
  h: number;
  lines: string[][];
}

const TYPE_COLOR: Record<string, string> = { victim: '#c0392b', suspect: '#8e44ad', poi: '#2c7a7b', witness: '#2c7a7b', evidence: '#b9770e', location: '#2e6da4', event: '#555', finding: '#4d7c0f', other: '#555' };
const SUSPICION_LABEL = { suspected: 'SUSPECTED', prime_suspect: 'PRIME SUSPECT', cleared: 'CLEARED' } as const;

export function renderBoardSvg(view: ReaderView): string {
  const minX = Math.min(0, ...view.cards.map((c) => c.x));
  const minY = Math.min(0, ...view.cards.map((c) => c.y));
  const laid: Laid[] = view.cards.map((card) => {
    const lines = card.facts.slice(0, 4).map((f) => wrap(f.text, 30, 3));
    const h = 80 + lines.reduce((s, l) => s + l.length * LINE_H + 6, 0) + (card.suspicion ? 22 : 0) + (card.state === 'resolved' ? 34 : 0);
    return { card, x: card.x - minX + PAD, y: card.y - minY + PAD + HEADER, h, lines };
  });
  const byId = new Map(laid.map((l) => [l.card.id, l]));
  const width = Math.max(900, ...laid.map((l) => l.x + CARD_W + PAD));
  const height = Math.max(520, ...laid.map((l) => l.y + l.h + PAD));

  const strings = view.connections
    .map((c) => {
      const a = byId.get(c.fromCardId);
      const b = byId.get(c.toCardId);
      if (!a || !b) return '';
      const [x1, y1, x2, y2] = [a.x + CARD_W / 2, a.y + 10, b.x + CARD_W / 2, b.y + 10];
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const label = c.label ? `<rect x="${mx - 4 - Math.min(c.label.length, 28) * 3.4}" y="${my - 13}" width="${8 + Math.min(c.label.length, 28) * 6.8}" height="19" rx="3" fill="#fdf6e3" stroke="#b03a2e" stroke-width="1"/><text x="${mx}" y="${my + 1}" text-anchor="middle" font-family="${SANS}" font-size="12" fill="#7b241c">${esc(c.label.length > 28 ? c.label.slice(0, 27) + '…' : c.label)}</text>` : '';
      return `<path d="M${x1},${y1} Q${mx},${Math.max(y1, y2) + 40} ${x2},${y2}" fill="none" stroke="#b03a2e" stroke-width="2.4" stroke-linecap="round" opacity="0.92"/>${label}`;
    })
    .join('');

  const cardSvg = laid
    .map(({ card, x, y, h, lines }) => {
      const resolved = card.state === 'resolved';
      const color = TYPE_COLOR[card.type] ?? '#555';
      let cy = y + 76;
      const facts = lines
        .map((ls) => {
          const out = `<text font-family="${FONT}" font-size="13" fill="#2b2b2b">${ls.map((l, i) => `<tspan x="${x + 14}" y="${cy + i * LINE_H}">${esc(l)}</tspan>`).join('')}</text>`;
          cy += ls.length * LINE_H + 6;
          return out;
        })
        .join('');
      const badge = card.suspicion
        ? `<rect x="${x + 14}" y="${y + h - 28 - (resolved ? 34 : 0)}" width="${SUSPICION_LABEL[card.suspicion].length * 9 + 16}" height="19" rx="3" fill="${card.suspicion === 'cleared' ? '#2e7d32' : '#b03a2e'}"/><text x="${x + 21}" y="${y + h - 14 - (resolved ? 34 : 0)}" font-family="${SANS}" font-size="11" font-weight="700" letter-spacing="1" fill="#fff">${SUSPICION_LABEL[card.suspicion]}</text>`
        : '';
      const stamp = resolved ? `<g transform="rotate(-8 ${x + CARD_W - 62} ${y + h - 18})"><rect x="${x + CARD_W - 118}" y="${y + h - 36}" width="108" height="26" rx="3" fill="none" stroke="#b03a2e" stroke-width="2.5" opacity="0.7"/><text x="${x + CARD_W - 64}" y="${y + h - 17}" text-anchor="middle" font-family="${SANS}" font-size="15" font-weight="800" letter-spacing="2" fill="#b03a2e" opacity="0.7">RESOLVED</text></g>` : '';
      return `<g opacity="${resolved ? 0.82 : 1}">
  <rect x="${x + 4}" y="${y + 6}" width="${CARD_W}" height="${h}" rx="3" fill="#000" opacity="0.28"/>
  <rect x="${x}" y="${y}" width="${CARD_W}" height="${h}" rx="3" fill="#fbf7ec" stroke="#d8cfb8"/>
  <rect x="${x}" y="${y}" width="6" height="${h}" fill="${color}"/>
  <text x="${x + 14}" y="${y + 28}" font-family="${SANS}" font-size="10" font-weight="700" letter-spacing="1.5" fill="${color}">${esc(card.type.toUpperCase())}</text>
  <text x="${x + 14}" y="${y + 50}" font-family="${FONT}" font-size="18" font-weight="700" fill="#1f1f1f">${esc(card.name.length > 22 ? card.name.slice(0, 21) + '…' : card.name)}</text>
  ${facts}${badge}${stamp}
  <circle cx="${x + CARD_W / 2}" cy="${y + 10}" r="7" fill="#c0392b"/><circle cx="${x + CARD_W / 2 - 2}" cy="${y + 8}" r="2.2" fill="#fff" opacity="0.6"/>
</g>`;
    })
    .join('\n');

  const title = `${view.projectTitle} — Chapter ${view.chapter.number}: ${view.chapter.title}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs>
  <pattern id="cork" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="#b88a5a"/><circle cx="2" cy="2" r="1" fill="#a67a4c"/><circle cx="6" cy="5" r="1.2" fill="#c49a69"/></pattern>
</defs>
<rect width="${width}" height="${height}" fill="url(#cork)"/>
<rect x="6" y="6" width="${width - 12}" height="${height - 12}" fill="none" stroke="#6b4a2b" stroke-width="12"/>
<rect x="${PAD}" y="26" width="${Math.min(width - PAD * 2, 48 + title.length * 12.5)}" height="44" rx="3" fill="#fbf7ec" stroke="#d8cfb8"/>
<text x="${PAD + 16}" y="55" font-family="${FONT}" font-size="21" font-weight="700" fill="#1f1f1f">${esc(title)}</text>
${strings}
${cardSvg}
${view.cards.length === 0 ? `<text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-family="${FONT}" font-size="20" fill="#4a3320">Nothing on the board yet.</text>` : ''}
</svg>
`;
}

/** The picture as a PNG. The renderer is loaded on first use, since it is large and most requests never need it. */
export async function renderBoardPng(svg: string): Promise<Uint8Array> {
  const { Resvg } = await import('@resvg/resvg-js');
  return new Resvg(svg, { font: { loadSystemFonts: true, defaultFontFamily: 'DejaVu Serif' }, fitTo: { mode: 'original' } }).render().asPng();
}
