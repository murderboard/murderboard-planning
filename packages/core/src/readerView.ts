/**
 * What the reader has been shown by the end of a chapter. This is the only thing a published board is
 * built from, and it is a strict projection: names, types, surface text, revealed connections, positions.
 * No true readings, tags, private notes or planning state ever appear here.
 */
import { getBoard } from './board';
import type { Db } from './db';
import { NotFoundError, ValidationError } from './errors';
import { getKnown } from './known';
import { getPlanner } from './planner';
import { suspicionAt } from './suspicion';
import { suspicion, type SuspicionLevel } from './schema';

export interface ReaderViewCard {
  id: string;
  name: string;
  type: string;
  /** Active cards sit normally; resolved ones stay on the board in a settled look. */
  state: 'active' | 'resolved';
  x: number;
  y: number;
  /** What the reader has been told, newest reading of each fact. */
  facts: { text: string; phase: string }[];
  /** Omitted while the card is unsuspected. */
  suspicion?: Exclude<SuspicionLevel, 'unsuspected'>;
}

export interface ReaderViewConnection {
  id: string;
  fromCardId: string;
  toCardId: string;
  type: string;
  label: string | null;
}

export interface ReaderView {
  version: 1;
  projectTitle: string;
  chapter: { id: string; number: number; title: string; actTitle: string | null };
  cards: ReaderViewCard[];
  connections: ReaderViewConnection[];
}

export async function buildReaderView(db: Db, projectId: string, chapterId: string): Promise<ReaderView> {
  const planner = await getPlanner(db, projectId);
  const nodes = planner.columns.map((c) => c.node);
  const chapters = nodes.filter((n) => n.kind === 'chapter');
  const index = chapters.findIndex((c) => c.id === chapterId);
  const chapter = chapters[index];
  if (!chapter) {
    if (nodes.some((n) => n.id === chapterId)) throw new ValidationError('Only a chapter can be published.');
    throw new NotFoundError('Chapter not found.');
  }

  const board = await getBoard(db, projectId, chapter.id);
  const known = await getKnown(db, projectId, chapter.id, 'reader');
  const factsByCard = new Map(known.cards.map((k) => [k.card.id, k.facts]));
  const rows = await db.select().from(suspicion);
  const levels = new Map(suspicionAt(nodes, planner.cards.map((c) => c.card), rows, chapter.id).map((s) => [s.cardId, s.level]));

  const cards: ReaderViewCard[] = board.cards
    .filter((b) => b.state === 'active' || b.state === 'resolved')
    .map((b) => {
      const level = levels.get(b.card.id);
      return {
        id: b.card.id,
        name: b.card.name,
        type: b.card.type,
        state: b.state as 'active' | 'resolved',
        x: b.x,
        y: b.y,
        facts: (factsByCard.get(b.card.id) ?? []).filter((f) => f.phase !== 'planted').map((f) => ({ text: f.text, phase: f.phase })),
        ...(level && level !== 'unsuspected' ? { suspicion: level } : {}),
      };
    });
  const onBoard = new Set(cards.map((c) => c.id));
  return {
    version: 1,
    projectTitle: planner.project.title,
    chapter: { id: chapter.id, number: index + 1, title: chapter.title, actTitle: nodes.find((n) => n.id === chapter.parentId)?.title ?? null },
    cards,
    connections: board.connections
      .filter((c) => onBoard.has(c.connection.fromCardId) && onBoard.has(c.connection.toCardId))
      .map((c) => ({ id: c.connection.id, fromCardId: c.connection.fromCardId, toCardId: c.connection.toCardId, type: c.connection.type, label: c.connection.label })),
  };
}
