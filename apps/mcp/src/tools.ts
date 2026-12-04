import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { READ_ONLY, projectIdArg, resolveProjectId, safely } from './shared';
import { registerWriteTools } from './writeTools';
import {
  BEAT_KINDS,
  CARD_TYPES,
  NotFoundError,
  buildBriefing,
  cardMarkdown,
  getCardDetail,
  getKnown,
  getPlanner,
  listProjects,
  listTimeline,
  type Beat,
  type Db,
  type KnownData,
  type NodeTree,
  type PlannerData,
} from '@murderboard/core';

/**
 * Read tools over the planner. Everything goes through @murderboard/core,
 * so agents see exactly what the app shows. Output is compact markdown with
 * ids in [brackets] so an agent can chain one call into the next.
 */

// ---------- formatting ----------

function outlineLines(trees: NodeTree[], depth = 0): string[] {
  return trees.flatMap(({ node, children }) => {
    const summary = node.summary?.trim() ? ` — ${node.summary.trim()}` : '';
    return [`${'  '.repeat(depth)}- ${node.kind}: ${node.title} [${node.id}] (${node.status})${summary}`, ...outlineLines(children, depth + 1)];
  });
}

export function formatOutline(p: PlannerData): string {
  const out = [`# ${p.project.title} [${p.project.id}]`, '', '## Structure', '', ...outlineLines(p.structure), '', '## Cards', ''];
  if (p.cards.length === 0) out.push('_None yet._');
  for (const type of CARD_TYPES) {
    const list = p.cards.filter((c) => c.card.type === type);
    if (list.length) out.push(`- ${type}: ${list.map((c) => `${c.card.name} [${c.card.id}]`).join(', ')}`);
  }
  if (p.hiddenCards.length) out.push(`- hidden (kept for reference, not in this story): ${p.hiddenCards.map((c) => `${c.name} [${c.id}]`).join(', ')}`);
  const warnings = p.attention.filter((a) => a.severity === 'warning').length;
  out.push('', `${p.beats.length} beats placed · ${p.attention.length} continuity notes (${warnings} warnings; see get_continuity_issues)`);
  return out.join('\n');
}

function beatLabel(p: PlannerData, b: Beat): string {
  const card = b.targetType === 'card' ? p.cards.find((c) => c.card.id === b.targetId) : p.cards.find((c) => c.facts.some((f) => f.id === b.targetId));
  const fact = b.targetType === 'fact' ? card?.facts.find((f) => f.id === b.targetId) : undefined;
  const name = card?.card.name ?? '(unknown card)';
  let line = `- ${b.kind} **${name}**`;
  if (fact) {
    line += `: "${b.readerText?.trim() || fact.surfaceText}"`;
    if (fact.trueText && fact.trueText !== fact.surfaceText) line += ` (really: "${fact.trueText}")`;
    if (fact.tag !== 'true') line += ` [${fact.tag.replace('_', ' ')}]`;
  } else if (b.readerText?.trim()) {
    line += `: "${b.readerText.trim()}"`;
  }
  line += ` _(${b.audience}, ${b.status})_ [beat ${b.id}]`;
  if (b.note?.trim()) line += `\n  - Note: ${b.note.trim()}`;
  return line;
}

export function formatBeatPlan(p: PlannerData, nodeId?: string): string {
  const columns = nodeId ? p.columns.filter((c) => c.node.id === nodeId) : p.columns;
  if (nodeId && columns.length === 0) throw new NotFoundError('Structure node not found.');
  const out = [`# Beat plan: ${p.project.title}`, '', 'Beats in story order. "really" is the answer key: never state it in reader-facing prose before a reframe or resolve beat.', ''];
  for (const { node, depth } of columns) {
    const here = p.beats.filter((b) => b.nodeId === node.id).sort((a, b) => a.position - b.position);
    if (nodeId === undefined && here.length === 0 && node.kind !== 'chapter') continue;
    out.push(`${'#'.repeat(Math.min(depth + 2, 4))} ${node.title} [${node.id}]`, '');
    out.push(...(here.length ? here.map((b) => beatLabel(p, b)) : ['_No beats._']), '');
  }
  return out.join('\n').trimEnd();
}

export function formatKnown(k: KnownData): string {
  const who = k.audience === 'reader' ? 'The reader' : 'The protagonist';
  const out = [`# ${who} as of: ${k.scopeTitle}`, ''];
  if (k.cards.length === 0) out.push('_Nothing yet._', '');
  for (const { card, state, facts } of k.cards) {
    out.push(`## ${card.name} (${card.type}) [${card.id}]${state !== 'active' ? ` — ${state}` : ''}${card.aliases.length ? ` · also called ${card.aliases.join(', ')}` : ''}`);
    for (const f of facts) out.push(`- ${f.phase}: "${f.text}"`);
    out.push('');
  }
  if (k.connections.length) {
    out.push('## Connections known', '');
    for (const c of k.connections) out.push(`- ${c.fromName} → ${c.toName}: ${c.label ?? c.type.replace('_', ' ')}`);
    out.push('');
  }
  if (k.changes.length) {
    out.push('## New in this part', '');
    for (const c of k.changes) out.push(`- ${c.kind} ${c.cardName}${c.text.trim() ? `: "${c.text}"` : ''} (${c.nodeTitle})`);
  }
  return out.join('\n').trimEnd();
}

export function formatContinuity(p: PlannerData): string {
  if (p.attention.length === 0) return 'No continuity issues found.';
  const title = (id: string | null) => (id ? (p.columns.find((c) => c.node.id === id)?.node.title ?? id) : null);
  const lines = p.attention
    .slice()
    .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'warning' ? -1 : 1))
    .map((a) => {
      const where = title(a.nodeId);
      return `- ${a.severity.toUpperCase()} ${a.rule}: ${a.message}${where ? ` (${where})` : ''} [${a.targetType} ${a.targetId}${a.beatIds.length ? `; beats ${a.beatIds.join(', ')}` : ''}]`;
    });
  return [`# Continuity: ${p.project.title}`, '', ...lines].join('\n');
}

// ---------- registration ----------

export function registerTools(server: McpServer, db: Db): void {
  server.registerTool(
    'list_projects',
    { title: 'List projects', description: 'List every Murderboard project with its id.', annotations: READ_ONLY },
    () =>
      safely(async () => {
        const all = await listProjects(db);
        return all.length ? all.map((p) => `- ${p.title} [${p.id}]`).join('\n') : 'There are no projects yet.';
      }),
  );

  server.registerTool(
    'get_outline',
    {
      title: 'Get story outline',
      description: 'The story structure (acts, chapters, scenes with ids, status and summary) and every card grouped by type. Start here to get the ids other tools need.',
      inputSchema: { projectId: projectIdArg },
      annotations: READ_ONLY,
    },
    ({ projectId }) => safely(async () => formatOutline(await getPlanner(db, await resolveProjectId(db, projectId)))),
  );

  server.registerTool(
    'list_cards',
    {
      title: 'List cards',
      description: 'Cards in a project, optionally filtered by type or by a name/alias search. Hidden cards are left out unless includeHidden is true.',
      inputSchema: {
        projectId: projectIdArg,
        type: z.enum(CARD_TYPES).optional(),
        search: z.string().optional().describe('Case-insensitive match on name or alias.'),
        includeHidden: z.boolean().optional(),
      },
      annotations: READ_ONLY,
    },
    ({ projectId, type, search, includeHidden }) =>
      safely(async () => {
        const p = await getPlanner(db, await resolveProjectId(db, projectId));
        const q = search?.trim().toLowerCase();
        const rows = [
          ...p.cards.map((c) => ({ card: c.card, facts: c.facts.length })),
          ...(includeHidden ? p.hiddenCards.map((card) => ({ card, facts: null })) : []),
        ].filter(({ card }) => (!type || card.type === type) && (!q || [card.name, ...card.aliases].some((n) => n.toLowerCase().includes(q))));
        if (rows.length === 0) return 'No cards match.';
        return rows
          .map(({ card, facts }) => `- ${card.name} (${card.type}${card.hidden ? ', hidden' : ''}${card.culprit ? ', culprit' : ''}) [${card.id}]${card.aliases.length ? ` · aka ${card.aliases.join(', ')}` : ''}${facts !== null ? ` · ${facts} facts` : ''}`)
          .join('\n');
      }),
  );

  server.registerTool(
    'get_card',
    {
      title: 'Get card',
      description: 'Everything about one card: private notes, reference sections, each fact (what the reader sees versus what is really true), where each is placed in the story, connections and suspicion. Contains the answer key.',
      inputSchema: { cardId: z.string() },
      annotations: READ_ONLY,
    },
    ({ cardId }) =>
      safely(async () => {
        const d = await getCardDetail(db, cardId);
        const ids = d.facts.map(({ fact }, i) => `- Fact ${i + 1}: [${fact.id}]`);
        return [cardMarkdown(d).trimEnd(), '', `## Ids`, '', `- Card: [${d.card.id}]`, ...ids].join('\n');
      }),
  );

  server.registerTool(
    'what_audience_knows',
    {
      title: 'What the reader (or protagonist) knows',
      description: 'What the reader or protagonist has been told by the end of a given act, chapter or scene: cards on the board, each fact as they currently understand it, known connections, and what changed in that part. No answer key. Leave nodeId out for the end of the story.',
      inputSchema: {
        projectId: projectIdArg,
        nodeId: z.string().optional().describe('Act, chapter or scene id from get_outline.'),
        audience: z.enum(['reader', 'protagonist']).optional().describe('Defaults to reader.'),
      },
      annotations: READ_ONLY,
    },
    ({ projectId, nodeId, audience }) => safely(async () => formatKnown(await getKnown(db, await resolveProjectId(db, projectId), nodeId ?? null, audience ?? 'reader'))),
  );

  server.registerTool(
    'get_chapter_briefing',
    {
      title: 'Get chapter briefing',
      description: 'The writing briefing for one chapter: what to reveal, what the reader already knows going in, and answer-key notes on what must not be stated yet. Use before drafting or reviewing a chapter.',
      inputSchema: { projectId: projectIdArg, chapterId: z.string().describe('Chapter id from get_outline.') },
      annotations: READ_ONLY,
    },
    ({ projectId, chapterId }) => safely(async () => buildBriefing(db, await resolveProjectId(db, projectId), chapterId)),
  );

  server.registerTool(
    'get_beat_plan',
    {
      title: 'Get beat plan',
      description: `Every planned beat (${BEAT_KINDS.join(', ')}) in story order, grouped by act, chapter and scene, with the answer key alongside. Pass nodeId to see only one part.`,
      inputSchema: { projectId: projectIdArg, nodeId: z.string().optional() },
      annotations: READ_ONLY,
    },
    ({ projectId, nodeId }) => safely(async () => formatBeatPlan(await getPlanner(db, await resolveProjectId(db, projectId)), nodeId)),
  );

  server.registerTool(
    'get_timeline',
    {
      title: 'Get timeline',
      description: 'The in-world chronology of events: when each happened, the public version, the true version, and which cards are involved.',
      inputSchema: { projectId: projectIdArg },
      annotations: READ_ONLY,
    },
    ({ projectId }) =>
      safely(async () => {
        const pid = await resolveProjectId(db, projectId);
        const p = await getPlanner(db, pid);
        const name = new Map([...p.cards.map((c) => c.card), ...p.hiddenCards].map((c) => [c.id, c.name]));
        const events = await listTimeline(db, pid);
        if (events.length === 0) return 'The timeline is empty.';
        return events
          .map(({ event: e, cardIds }) => {
            const lines = [`- **${e.whenLabel}** [${e.id}]`];
            if (e.publicVersion) lines.push(`  - Public: ${e.publicVersion}`);
            if (e.trueVersion && e.trueVersion !== e.publicVersion) lines.push(`  - Truly: ${e.trueVersion}`);
            if (cardIds.length) lines.push(`  - Cards: ${cardIds.map((id) => name.get(id) ?? id).join(', ')}`);
            return lines.join('\n');
          })
          .join('\n');
      }),
  );

  server.registerTool(
    'get_continuity_issues',
    {
      title: 'Get continuity issues',
      description: "The app's own continuity checks: beats out of order, facts surfaced before their card is introduced, reveals that never land, and similar. Warnings first.",
      inputSchema: { projectId: projectIdArg },
      annotations: READ_ONLY,
    },
    ({ projectId }) => safely(async () => formatContinuity(await getPlanner(db, await resolveProjectId(db, projectId)))),
  );
}

export { resolveProjectId } from './shared';

const READ_INSTRUCTIONS =
  'Access to a Murderboard murder-mystery plan. Call get_outline first for ids. Tools that include the answer key (get_card, get_beat_plan, get_chapter_briefing, get_timeline) say so; what_audience_knows never does.';
const WRITE_INSTRUCTIONS =
  ' You can also save a brainstorm into the plan as it happens: create_card (with facts and notes), add_facts, add_card_note, promote_fact, connect_cards, place_beat, add_structure_node and add_timeline_event. Check list_cards before creating a card so you add to existing ones instead of duplicating them. Nothing can be deleted, and changes to what readers have already seen are refused. Tell the writer what you saved.';

export interface ServerOptions {
  /** Leave out the tools that change the plan. */
  readOnly?: boolean;
}

export function createServer(db: Db, opts: ServerOptions = {}): McpServer {
  const server = new McpServer(
    { name: 'murderboard', version: '0.2.0' },
    { instructions: opts.readOnly ? `Read-only. ${READ_INSTRUCTIONS}` : READ_INSTRUCTIONS + WRITE_INSTRUCTIONS },
  );
  registerTools(server, db);
  if (!opts.readOnly) registerWriteTools(server, db);
  return server;
}
