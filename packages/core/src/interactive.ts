/**
 * The interactive board: one self-contained HTML page with the published snapshots embedded as JSON and a
 * chapter slider. No server, no database, no network requests; host it anywhere or open it from disk.
 *
 * It is built only from snapshots (the reader view), so it cannot reveal anything the reader hasn't seen.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './db';
import { latestSnapshots } from './publish';
import type { ReaderView } from './readerView';

export const INTERACTIVE_PATH = 'board/index.html';

/** JSON that is safe inside a <script> element. */
const embed = (value: unknown) =>
  JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function buildInteractiveHtml(title: string, views: ReaderView[]): string {
  const sorted = [...views].sort((a, b) => a.chapter.number - b.chapter.number);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} — Murder Board</title>
<style>
:root { --paper: #fbf7ec; --ink: #1f1f1f; --string: #b03a2e; --edge: #d8cfb8; }
* { box-sizing: border-box; }
body { margin: 0; font-family: Georgia, 'DejaVu Serif', serif; color: var(--ink); background: #6b4a2b; }
header { padding: 14px 20px; background: var(--paper); border-bottom: 3px solid #6b4a2b; display: flex; flex-wrap: wrap; gap: 12px 24px; align-items: center; }
header h1 { font-size: 1.2rem; margin: 0; }
.controls { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 260px; }
.controls input[type=range] { flex: 1; }
.controls button { font: inherit; padding: 4px 10px; border: 1px solid var(--edge); border-radius: 4px; background: #fff; cursor: pointer; }
.controls button:disabled { opacity: 0.4; cursor: default; }
#chapter-label { font-weight: 700; min-width: 14ch; }
main { display: flex; min-height: calc(100vh - 62px); }
#stage { flex: 1; overflow: auto; background: #b88a5a; background-image: radial-gradient(#a67a4c 1px, transparent 1px); background-size: 8px 8px; padding: 0; }
#board { position: relative; transform-origin: 0 0; }
#strings { position: absolute; inset: 0; pointer-events: none; }
.card { position: absolute; width: 220px; background: var(--paper); border: 1px solid var(--edge); border-left: 6px solid var(--accent, #555); border-radius: 3px; padding: 22px 12px 12px 12px; box-shadow: 4px 6px 0 rgba(0,0,0,.28); cursor: pointer; transition: opacity .35s; text-align: left; font: inherit; color: inherit; }
.card:focus-visible { outline: 3px solid #1a5fb4; }
.card::before { content: ''; position: absolute; top: 3px; left: calc(50% - 7px); width: 14px; height: 14px; border-radius: 50%; background: #c0392b; box-shadow: inset -2px -2px 3px rgba(0,0,0,.25); }
.card.hidden { opacity: 0; pointer-events: none; }
.card.new { box-shadow: 0 0 0 3px #f5c542, 4px 6px 0 rgba(0,0,0,.28); }
.card.resolved { opacity: .8; background: #f0e6d2; }
.card .type { font: 700 10px/1 Helvetica, Arial, sans-serif; letter-spacing: 1.5px; text-transform: uppercase; color: var(--accent, #555); margin: 4px 0 6px; }
.card h3 { margin: 0 0 8px; font-size: 1.1rem; }
.card ul { margin: 0; padding: 0; list-style: none; font-size: .8rem; line-height: 1.35; }
.card li { margin-bottom: 5px; }
.card li.fresh::before { content: 'new · '; color: #9a6b00; font: 700 10px Helvetica, Arial, sans-serif; text-transform: uppercase; }
.card .more { color: #666; font-size: .75rem; }
.badge, .stamp { display: inline-block; margin-top: 6px; font: 700 11px Helvetica, Arial, sans-serif; letter-spacing: 1px; text-transform: uppercase; padding: 3px 7px; border-radius: 3px; }
.badge { color: #fff; background: var(--string); }
.badge.cleared { background: #2e7d32; }
.stamp { color: var(--string); border: 2px solid var(--string); margin-left: 6px; transform: rotate(-6deg); }
.label { position: absolute; transform: translate(-50%, -50%); background: var(--paper); border: 1px solid var(--string); border-radius: 3px; padding: 1px 6px; font: 12px Helvetica, Arial, sans-serif; color: #7b241c; white-space: nowrap; pointer-events: none; }
aside { width: 320px; background: var(--paper); border-left: 3px solid #6b4a2b; padding: 16px; overflow: auto; }
aside[hidden] { display: none; }
aside h2 { margin: 0 0 4px; }
aside .type { font: 700 11px Helvetica, Arial, sans-serif; letter-spacing: 1.5px; text-transform: uppercase; color: #666; margin-bottom: 12px; }
aside h3 { font-size: .9rem; margin: 16px 0 6px; }
aside ul { padding-left: 18px; margin: 0; }
aside .phase { color: #777; font-size: .75rem; }
.empty { padding: 40px; color: #fff; }
@media (max-width: 760px) { main { flex-direction: column; } aside { width: auto; border-left: 0; border-top: 3px solid #6b4a2b; } }
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(title)}</h1>
  <div class="controls">
    <button type="button" id="prev" aria-label="Previous chapter">←</button>
    <input type="range" id="slider" min="0" value="0" aria-label="Chapter">
    <button type="button" id="next" aria-label="Next chapter">→</button>
    <span id="chapter-label" role="status" aria-live="polite"></span>
  </div>
</header>
<main>
  <div id="stage"><div id="board"><svg id="strings" aria-hidden="true"></svg></div></div>
  <aside id="detail" hidden aria-label="Card details"></aside>
</main>
<script id="board-data" type="application/json">${embed({ title, views: sorted })}</script>
<script>
(function () {
  var data = JSON.parse(document.getElementById('board-data').textContent);
  var views = data.views;
  var stage = document.getElementById('stage');
  var board = document.getElementById('board');
  var strings = document.getElementById('strings');
  var slider = document.getElementById('slider');
  var label = document.getElementById('chapter-label');
  var detail = document.getElementById('detail');
  var prev = document.getElementById('prev');
  var next = document.getElementById('next');
  var NS = 'http://www.w3.org/2000/svg';
  var CARD_W = 220, PAD = 50;
  var COLORS = { victim: '#c0392b', suspect: '#8e44ad', poi: '#2c7a7b', witness: '#2c7a7b', evidence: '#b9770e', location: '#2e6da4', event: '#555', finding: '#4d7c0f', other: '#555' };
  var BADGES = { suspected: 'Suspected', prime_suspect: 'Prime suspect', cleared: 'Cleared' };

  if (views.length === 0) {
    board.textContent = '';
    var empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'No chapters have been published yet.';
    stage.replaceChildren(empty);
    slider.disabled = prev.disabled = next.disabled = true;
    return;
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // One shared coordinate space, so cards never jump when you move between chapters.
  var minX = 0, minY = 0, maxX = 0, maxY = 0;
  views.forEach(function (v) { v.cards.forEach(function (c) {
    minX = Math.min(minX, c.x); minY = Math.min(minY, c.y); maxX = Math.max(maxX, c.x); maxY = Math.max(maxY, c.y);
  }); });
  var boardW = maxX - minX + CARD_W + PAD * 2;
  var boardH = maxY - minY + 420 + PAD * 2;
  board.style.width = boardW + 'px';
  board.style.height = boardH + 'px';
  strings.setAttribute('width', boardW);
  strings.setAttribute('height', boardH);

  var nodes = {};
  var current = views.length - 1;
  var openCardId = null;

  function factsOf(view, id) {
    var c = view.cards.find(function (x) { return x.id === id; });
    return c ? c.facts.map(function (f) { return f.text; }) : [];
  }

  function draw(index, instant) {
    var view = views[index];
    var before = views[index - 1];
    var prevIds = new Set((before ? before.cards : []).map(function (c) { return c.id; }));
    var seen = new Set();

    view.cards.forEach(function (c) {
      seen.add(c.id);
      var node = nodes[c.id];
      if (!node) {
        node = el('button', 'card');
        node.type = 'button';
        node.addEventListener('click', function () { show(c.id); });
        nodes[c.id] = node;
        board.appendChild(node);
      }
      var priorFacts = before ? factsOf(before, c.id) : [];
      node.replaceChildren();
      node.style.setProperty('--accent', COLORS[c.type] || '#555');
      node.className = 'card' + (c.state === 'resolved' ? ' resolved' : '') + (before && !prevIds.has(c.id) ? ' new' : '');
      node.style.left = (c.x - minX + PAD) + 'px';
      node.style.top = (c.y - minY + PAD) + 'px';
      node.appendChild(el('div', 'type', c.type));
      node.appendChild(el('h3', '', c.name));
      var list = el('ul');
      c.facts.slice(0, 3).forEach(function (f) {
        var li = el('li', before && priorFacts.indexOf(f.text) === -1 ? 'fresh' : '', f.text);
        list.appendChild(li);
      });
      node.appendChild(list);
      if (c.facts.length > 3) node.appendChild(el('div', 'more', '+' + (c.facts.length - 3) + ' more'));
      var foot = el('div');
      if (c.suspicion) foot.appendChild(el('span', 'badge' + (c.suspicion === 'cleared' ? ' cleared' : ''), BADGES[c.suspicion]));
      if (c.state === 'resolved') foot.appendChild(el('span', 'stamp', 'Resolved'));
      if (foot.childNodes.length) node.appendChild(foot);
      node.setAttribute('aria-label', c.name + ', ' + c.type + (c.state === 'resolved' ? ', resolved' : ''));
    });
    Object.keys(nodes).forEach(function (id) {
      var hide = !seen.has(id);
      nodes[id].classList.toggle('hidden', hide);
      nodes[id].tabIndex = hide ? -1 : 0;
      nodes[id].setAttribute('aria-hidden', hide ? 'true' : 'false');
    });

    drawStrings(view);
    label.textContent = 'Chapter ' + view.chapter.number + ': ' + view.chapter.title;
    slider.value = String(index);
    prev.disabled = index === 0;
    next.disabled = index === views.length - 1;
    if (openCardId) { if (seen.has(openCardId)) show(openCardId); else closeDetail(); }
    fit();
  }

  function drawStrings(view) {
    strings.replaceChildren();
    board.querySelectorAll('.label').forEach(function (n) { n.remove(); });
    view.connections.forEach(function (conn) {
      var a = nodes[conn.fromCardId], b = nodes[conn.toCardId];
      if (!a || !b) return;
      var x1 = a.offsetLeft + CARD_W / 2, y1 = a.offsetTop + 10, x2 = b.offsetLeft + CARD_W / 2, y2 = b.offsetTop + 10;
      var mx = (x1 + x2) / 2, my = Math.max(y1, y2) + 36;
      var path = document.createElementNS(NS, 'path');
      path.setAttribute('d', 'M' + x1 + ',' + y1 + ' Q' + mx + ',' + my + ' ' + x2 + ',' + y2);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', '#b03a2e');
      path.setAttribute('stroke-width', '2.4');
      path.setAttribute('stroke-linecap', 'round');
      strings.appendChild(path);
      if (conn.label) {
        var tag = el('div', 'label', conn.label);
        tag.style.left = ((x1 + x2) / 2) + 'px';
        tag.style.top = (my * 0.5 + (y1 + y2) / 4) + 'px';
        board.appendChild(tag);
      }
    });
  }

  function show(id) {
    var view = views[current];
    var c = view.cards.find(function (x) { return x.id === id; });
    if (!c) return;
    openCardId = id;
    detail.hidden = false;
    detail.replaceChildren();
    var close = el('button', '', 'Close');
    close.type = 'button';
    close.addEventListener('click', closeDetail);
    detail.appendChild(close);
    detail.appendChild(el('h2', '', c.name));
    detail.appendChild(el('div', 'type', c.type + (c.state === 'resolved' ? ' · resolved' : '')));
    detail.appendChild(el('h3', '', 'What we know'));
    if (c.facts.length === 0) detail.appendChild(el('p', '', 'Nothing yet.'));
    var ul = el('ul');
    c.facts.forEach(function (f) {
      var li = el('li', '', f.text);
      li.appendChild(el('span', 'phase', ' (' + f.phase + ')'));
      ul.appendChild(li);
    });
    detail.appendChild(ul);
    var links = view.connections.filter(function (k) { return k.fromCardId === id || k.toCardId === id; });
    if (links.length) {
      detail.appendChild(el('h3', '', 'Connections'));
      var cl = el('ul');
      links.forEach(function (k) {
        var other = view.cards.find(function (x) { return x.id === (k.fromCardId === id ? k.toCardId : k.fromCardId); });
        cl.appendChild(el('li', '', (other ? other.name : '') + ': ' + (k.label || k.type.replace('_', ' '))));
      });
      detail.appendChild(cl);
    }
    if (c.suspicion) detail.appendChild(el('p', '', 'Suspicion: ' + BADGES[c.suspicion]));
  }

  function closeDetail() {
    openCardId = null;
    detail.hidden = true;
    detail.replaceChildren();
  }

  function fit() {
    var w = stage.clientWidth;
    var scale = w > 0 ? Math.min(1, w / boardW) : 1;
    board.style.transform = scale < 1 ? 'scale(' + scale + ')' : '';
    stage.style.height = scale < 1 ? Math.ceil(boardH * scale) + 'px' : '';
  }

  function go(index) {
    current = Math.max(0, Math.min(views.length - 1, index));
    draw(current);
  }

  slider.max = String(views.length - 1);
  slider.addEventListener('input', function () { go(Number(slider.value)); });
  prev.addEventListener('click', function () { go(current - 1); });
  next.addEventListener('click', function () { go(current + 1); });
  document.addEventListener('keydown', function (e) {
    if (e.target && e.target.tagName === 'INPUT') return;
    if (e.key === 'ArrowLeft') go(current - 1);
    else if (e.key === 'ArrowRight') go(current + 1);
    else if (e.key === 'Escape') closeDetail();
  });
  window.addEventListener('resize', fit);
  draw(current);
})();
</script>
</body>
</html>
`;
}

/** The interactive page for everything published so far (the latest snapshot of each chapter). */
export async function buildInteractiveBoard(db: Db, projectId: string, title: string): Promise<string> {
  return buildInteractiveHtml(title, (await latestSnapshots(db, projectId)).map((s) => s.readerView));
}

export async function writeInteractiveBoard(db: Db, projectId: string, title: string, dir: string): Promise<string> {
  mkdirSync(join(dir, 'board'), { recursive: true });
  writeFileSync(join(dir, INTERACTIVE_PATH), await buildInteractiveBoard(db, projectId, title));
  return INTERACTIVE_PATH;
}
