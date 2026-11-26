import { describe, expect, it } from 'vitest';
import type { NodeDeletionImpact } from '@murderboard/core';
import { deletionMessage } from '../src/actions';

const base: NodeDeletionImpact = { title: 'Act 2', kind: 'act', chapters: 0, scenes: 0, beats: 0, publishedBeats: 0, chapterBoards: 0, suspicionLevels: 0, publishedSnapshots: 0, connectionReveals: 0 };

describe('deletionMessage', () => {
  it('lists chapters, beats and the data that goes with an act', () => {
    const m = deletionMessage({ ...base, chapters: 3, scenes: 1, beats: 5, chapterBoards: 4, suspicionLevels: 1, connectionReveals: 2, publishedSnapshots: 1 });
    expect(m).toContain('Its 3 chapters and 1 scene go with it.');
    expect(m).toContain('The 5 beats placed in it are removed too');
    expect(m).toContain('4 pinned card positions, 1 suspicion level, 2 connection reveals, 1 published snapshot');
    expect(m).toContain('Board images already written to your output folder stay there');
    expect(m.endsWith('This cannot be undone.')).toBe(true);
  });

  it('says beats move up for a chapter and stays quiet when nothing else is lost', () => {
    const m = deletionMessage({ ...base, title: 'Ch 2', kind: 'chapter', beats: 1 });
    expect(m).toContain('Its 1 beat move up to the act.');
    expect(m).not.toContain('Also deleted');
  });
});
