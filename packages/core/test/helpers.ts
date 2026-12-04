import { addNode, createCard, createFact, createProject, openDb, type Beat, type Card, type Fact, type OpenedDb, type StructureNode } from '../src';

export interface Fixture {
  opened: OpenedDb;
  projectId: string;
  acts: StructureNode[];
  /** Chapters 1-3 under Act 1, 4-6 under Act 2. */
  chapters: StructureNode[];
  card(name?: string, type?: Card['type']): Promise<Card>;
  fact(cardId: string, surface?: string): Promise<Fact>;
}

export async function makeFixture(): Promise<Fixture> {
  const opened = await openDb(':memory:');
  const tree = await createProject(opened.db, { title: 'Test mystery' });
  const projectId = tree.project.id;
  const acts = tree.structure.map((a) => a.node);
  const chapters: StructureNode[] = [];
  for (const [i, act] of acts.slice(0, 2).entries()) {
    for (let n = 1; n <= 3; n++) {
      chapters.push(await addNode(opened.db, { projectId, parentId: act.id, kind: 'chapter', title: `Ch ${i * 3 + n}` }));
    }
  }
  let cardCount = 0;
  return {
    opened,
    projectId,
    acts,
    chapters,
    card: (name = `Card ${++cardCount}`, type = 'evidence') => createCard(opened.db, { projectId, type, name }),
    fact: (cardId, surface = 'A fact') => createFact(opened.db, { cardId, surfaceText: surface }),
  };
}

export const ids = (beats: Beat[]) => beats.map((b) => b.id);
