import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  BEAT_AUDIENCES,
  BEAT_KINDS,
  CARD_TYPES,
  CONNECTION_TYPES,
  FACT_TAGS,
  NODE_KINDS,
  ValidationError,
  addNode,
  cleanSections,
  createBeat,
  createCard,
  createConnection,
  createFact,
  createTimelineEvent,
  getCard,
  getFact,
  getPlanner,
  promoteFact,
  requireText,
  updateCard,
  updateFact,
  updateNode,
  type Db,
  type Fact,
} from '@murderboard/core';
import { projectIdArg, resolveProjectId, safely } from './shared';

/**
 * Tools that let an agent save a brainstorm into the plan as it happens: new cards, facts, notes, connections,
 * placements and timeline events. They add or edit; none delete. Anything readers have already seen (published
 * beats) is refused with a message to make that change in the app.
 */

/** Adds something new. Calling twice adds it twice. */
const ADDS = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
/** Replaces what was there. */
const EDITS = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } as const;

const factInput = z.object({
  surfaceText: z.string().describe('What the reader is told or sees.'),
  trueText: z.string().optional().describe('What it really means. Leave out when the surface reading is accurate.'),
  tag: z.enum(FACT_TAGS).optional().describe('true (default), red_herring, or misleading.'),
});
type FactInput = z.infer<typeof factInput>;

const noteInput = z.object({
  title: z.string().optional().describe('Section heading, e.g. "Backstory" or "Brainstorm". Defaults to "Notes".'),
  body: z.string().describe('Markdown text.'),
});

/** Check facts up front so a bad one doesn't leave a half-made card behind. */
function checkFacts(list: FactInput[]): void {
  list.forEach((f, i) => requireText(f.surfaceText, `facts[${i}].surfaceText`));
}

async function addFacts(db: Db, cardId: string, list: FactInput[]): Promise<Fact[]> {
  const out: Fact[] = [];
  for (const f of list) out.push(await createFact(db, { cardId, surfaceText: f.surfaceText, trueText: f.trueText ?? null, tag: f.tag }));
  return out;
}

const factLines = (list: Fact[]) => list.map((f) => `- Fact: "${f.surfaceText}" [${f.id}]`);

export function registerWriteTools(server: McpServer, db: Db): void {
  server.registerTool(
    'create_card',
    {
      title: 'Create card',
      description:
        'Add a card to the board: a character, place, piece of evidence, finding, and so on. Can include facts and reference notes in the same call. Refuses a name that is already used (check list_cards) unless allowDuplicateName is true. The card is not placed in the story yet; use place_beat to introduce it.',
      inputSchema: {
        projectId: projectIdArg,
        type: z.enum(CARD_TYPES),
        name: z.string(),
        aliases: z.array(z.string()).optional().describe('Other names the card goes by.'),
        privateNotes: z.string().optional().describe('Writer-only notes. May contain the answer key.'),
        facts: z.array(factInput).optional(),
        notes: z.array(noteInput).optional().describe('Reference sections, e.g. backstory or a brainstorm summary.'),
        allowDuplicateName: z.boolean().optional(),
      },
      annotations: ADDS,
    },
    ({ projectId, type, name, aliases, privateNotes, facts, notes, allowDuplicateName }) =>
      safely(async () => {
        const pid = await resolveProjectId(db, projectId);
        const wanted = requireText(name, 'name').toLowerCase();
        const p = await getPlanner(db, pid);
        const clash = [...p.cards.map((c) => c.card), ...p.hiddenCards].find((c) => [c.name, ...c.aliases].some((n) => n.trim().toLowerCase() === wanted));
        if (clash && !allowDuplicateName) {
          throw new ValidationError(`"${clash.name}" (${clash.type}) already exists [${clash.id}]. Add to it instead, or pass allowDuplicateName: true if this really is a different card.`);
        }
        checkFacts(facts ?? []);
        const sections = notes ? cleanSections(notes) : undefined;

        const card = await createCard(db, { projectId: pid, type, name });
        if (aliases?.length || privateNotes?.trim() || sections?.length) {
          await updateCard(db, card.id, { aliases, privateNotes: privateNotes?.trim() || undefined, sections });
        }
        const added = await addFacts(db, card.id, facts ?? []);
        return [`Created ${type} card "${card.name}" [${card.id}].`, ...factLines(added), ...(sections?.length ? [`- ${sections.length} note section${sections.length === 1 ? '' : 's'}`] : [])].join('\n');
      }),
  );

  server.registerTool(
    'add_facts',
    {
      title: 'Add facts to a card',
      description:
        'Add one or more facts to an existing card. A fact is a single thing the reader can learn about the card, with an optional true meaning when the surface reading misleads. If a fact is big enough to sit on the board by itself, use promote_fact afterwards or create_card with type "finding".',
      inputSchema: { cardId: z.string(), facts: z.array(factInput).min(1) },
      annotations: ADDS,
    },
    ({ cardId, facts }) =>
      safely(async () => {
        const card = await getCard(db, cardId);
        checkFacts(facts);
        const added = await addFacts(db, card.id, facts);
        return [`Added ${added.length} fact${added.length === 1 ? '' : 's'} to "${card.name}".`, ...factLines(added)].join('\n');
      }),
  );

  server.registerTool(
    'update_fact',
    {
      title: 'Update fact',
      description: 'Rewrite a fact: its surface text, its true meaning (empty text clears it), or its tag. Only the fields given change.',
      inputSchema: { factId: z.string(), surfaceText: z.string().optional(), trueText: z.string().optional(), tag: z.enum(FACT_TAGS).optional() },
      annotations: EDITS,
    },
    ({ factId, surfaceText, trueText, tag }) =>
      safely(async () => {
        const f = await updateFact(db, factId, { surfaceText, trueText, tag });
        return `Updated fact [${f.id}]: "${f.surfaceText}"${f.trueText ? ` (really: "${f.trueText}")` : ''} [${f.tag}]`;
      }),
  );

  server.registerTool(
    'update_card',
    {
      title: 'Update card',
      description:
        'Change a card\'s name, type, aliases, private notes or culprit flag. Only the fields given change, but each one given replaces what was there: aliases replaces the whole list and privateNotes replaces the notes. To add to a card\'s notes without overwriting, use add_card_note.',
      inputSchema: {
        cardId: z.string(),
        name: z.string().optional(),
        type: z.enum(CARD_TYPES).optional(),
        aliases: z.array(z.string()).optional(),
        privateNotes: z.string().optional(),
        culprit: z.boolean().optional(),
      },
      annotations: EDITS,
    },
    ({ cardId, ...patch }) =>
      safely(async () => {
        const c = await updateCard(db, cardId, patch);
        return `Updated "${c.name}" (${c.type}) [${c.id}].`;
      }),
  );

  server.registerTool(
    'add_card_note',
    {
      title: 'Add note to card',
      description:
        'Save text to a card\'s reference notes without touching anything else: backstory, a summary of this conversation, open questions. If the card already has a section with this title, the text is added to the end of it; otherwise a new section is made.',
      inputSchema: { cardId: z.string(), title: z.string().optional().describe('Defaults to "Notes".'), body: z.string() },
      annotations: ADDS,
    },
    ({ cardId, title, body }) =>
      safely(async () => {
        const card = await getCard(db, cardId);
        const [note] = cleanSections([{ title, body }]);
        if (!note) throw new ValidationError('"body" is required.');
        const sections = [...card.sections];
        const i = sections.findIndex((s) => s.title.toLowerCase() === note.title.toLowerCase());
        if (i >= 0) sections[i] = { title: sections[i]!.title, body: `${sections[i]!.body}\n\n${note.body}` };
        else sections.push(note);
        await updateCard(db, card.id, { sections: cleanSections(sections) });
        return `${i >= 0 ? 'Added to' : 'Created'} the "${i >= 0 ? sections[i]!.title : note.title}" section on "${card.name}".`;
      }),
  );

  server.registerTool(
    'promote_fact',
    {
      title: 'Make a fact its own card',
      description:
        'Turn a fact into a card of its own, for a finding big enough to sit on the board (e.g. "the victim was in debt"). The fact moves to the new card with its placements; the new card is introduced where the fact first appears and linked back to the card it came from.',
      inputSchema: {
        factId: z.string(),
        name: z.string().optional().describe('Defaults to the start of the fact.'),
        type: z.enum(CARD_TYPES).optional().describe('Defaults to finding.'),
      },
      annotations: ADDS,
    },
    ({ factId, name, type }) =>
      safely(async () => {
        const from = await getCard(db, (await getFact(db, factId)).cardId);
        const { card } = await promoteFact(db, factId, { name, type });
        return `Made "${card.name}" (${card.type}) [${card.id}] from a fact on "${from.name}", linked back to it.`;
      }),
  );

  server.registerTool(
    'connect_cards',
    {
      title: 'Connect two cards',
      description:
        'Link two cards on the board, e.g. evidence that implicates a suspect, or an alibi. Give revealNodeId (a chapter or scene id) for where the reader learns of the link; leave it out to keep the link hidden for now.',
      inputSchema: {
        projectId: projectIdArg,
        fromCardId: z.string(),
        toCardId: z.string(),
        type: z.enum(CONNECTION_TYPES).optional().describe('Defaults to related.'),
        label: z.string().optional().describe('Short description shown on the link.'),
        readerShouldInfer: z.boolean().optional().describe('True when the reader is meant to work the link out themselves.'),
        revealNodeId: z.string().optional(),
      },
      annotations: ADDS,
    },
    ({ projectId, fromCardId, toCardId, type, label, readerShouldInfer, revealNodeId }) =>
      safely(async () => {
        const pid = projectId ?? (await getCard(db, fromCardId)).projectId;
        const c = await createConnection(db, { projectId: pid, fromCardId, toCardId, type, label, readerShouldInfer, revealNodeId });
        return `Connected "${(await getCard(db, fromCardId)).name}" → "${(await getCard(db, toCardId)).name}" (${c.type}${c.label ? `: ${c.label}` : ''}) [${c.id}]${revealNodeId ? '' : ', hidden for now'}.`;
      }),
  );

  server.registerTool(
    'place_beat',
    {
      title: 'Place a beat',
      description:
        'Place a card or fact in the story: introduce a card, plant or surface a fact, reframe it (the reader learns its true meaning), resolve it, or retire a card. Placed in the given act, chapter or scene, after anything already there.',
      inputSchema: {
        targetType: z.enum(['card', 'fact']),
        targetId: z.string().describe('Card id or fact id.'),
        nodeId: z.string().describe('Act, chapter or scene id from get_outline.'),
        kind: z.enum(BEAT_KINDS),
        audience: z.enum(BEAT_AUDIENCES).optional().describe('Who learns it: reader (default), protagonist, or both.'),
        readerText: z.string().optional().describe('How it reads on the page, if different from the fact.'),
        note: z.string().optional().describe('Private note for the writer.'),
      },
      annotations: ADDS,
    },
    (input) =>
      safely(async () => {
        const b = await createBeat(db, input);
        const name = input.targetType === 'card' ? (await getCard(db, input.targetId)).name : `"${(await getFact(db, input.targetId)).surfaceText}"`;
        return `Placed ${b.kind} ${name} for the ${b.audience} [beat ${b.id}].`;
      }),
  );

  server.registerTool(
    'add_structure_node',
    {
      title: 'Add act, chapter or scene',
      description: 'Add to the story structure: an act (no parent), a chapter (parent is an act) or a scene (parent is a chapter), at the end of its parent.',
      inputSchema: {
        projectId: projectIdArg,
        kind: z.enum(NODE_KINDS),
        title: z.string(),
        parentId: z.string().optional().describe('Required for chapters and scenes.'),
        summary: z.string().optional(),
      },
      annotations: ADDS,
    },
    ({ projectId, kind, title, parentId, summary }) =>
      safely(async () => {
        const node = await addNode(db, { projectId: await resolveProjectId(db, projectId), parentId: parentId ?? null, kind, title });
        if (summary?.trim()) await updateNode(db, node.id, { summary });
        return `Added ${kind} "${node.title}" [${node.id}].`;
      }),
  );

  server.registerTool(
    'add_timeline_event',
    {
      title: 'Add timeline event',
      description: 'Add an in-world event to the end of the timeline, with what people believe happened and what really happened.',
      inputSchema: {
        projectId: projectIdArg,
        whenLabel: z.string().describe('e.g. "The night before" or "1998".'),
        publicVersion: z.string().optional(),
        trueVersion: z.string().optional(),
        cardIds: z.array(z.string()).optional().describe('Cards involved.'),
      },
      annotations: ADDS,
    },
    ({ projectId, ...input }) =>
      safely(async () => {
        const { event } = await createTimelineEvent(db, await resolveProjectId(db, projectId), input);
        return `Added "${event.whenLabel}" to the timeline [${event.id}].`;
      }),
  );
}
