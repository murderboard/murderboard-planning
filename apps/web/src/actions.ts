import type { NodeDeletionImpact } from '@murderboard/core';
import { ApiError, api } from './api';

/**
 * Run a change; if the API says a published beat is involved, ask the author and retry once with confirmation.
 * Returns undefined when the author declines.
 */
export async function withConfirm<T>(run: (confirmPublished: boolean) => Promise<T>): Promise<T | undefined> {
  try {
    return await run(false);
  } catch (err) {
    if (err instanceof ApiError && err.needsConfirmation) {
      if (window.confirm(`${err.message}\n\nContinue anyway?`)) return run(true);
      return undefined;
    }
    throw err;
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The "are you sure" text for deleting an act, chapter or scene, listing everything that goes with it. */
export function deletionMessage(i: NodeDeletionImpact): string {
  const lines = [`Delete ${i.title}?`];
  const below = [i.chapters > 0 && plural(i.chapters, 'chapter'), i.scenes > 0 && plural(i.scenes, 'scene')].filter(Boolean);
  if (below.length > 0) lines.push(`Its ${below.join(' and ')} go with it.`);
  if (i.beats > 0) {
    lines.push(
      i.kind === 'act'
        ? `The ${plural(i.beats, 'beat')} placed in it are removed too, since an act has nowhere above it to move them.`
        : `Its ${plural(i.beats, 'beat')} move up to the ${i.kind === 'chapter' ? 'act' : 'chapter'}.`,
    );
  }
  const alsoGone = [
    i.chapterBoards > 0 && plural(i.chapterBoards, 'pinned card position'),
    i.suspicionLevels > 0 && plural(i.suspicionLevels, 'suspicion level'),
    i.connectionReveals > 0 && plural(i.connectionReveals, 'connection reveal'),
    i.publishedSnapshots > 0 && plural(i.publishedSnapshots, 'published snapshot'),
  ].filter(Boolean);
  if (alsoGone.length > 0) {
    lines.push(`Also deleted, because they belong to ${i.kind === 'act' ? 'it or its chapters' : 'it'}: ${alsoGone.join(', ')}.`);
    if (i.publishedSnapshots > 0) lines.push('Board images already written to your output folder stay there, but the saved reader views behind them are gone.');
  }
  lines.push('This cannot be undone.');
  return lines.join(' ');
}

/** Ask the author before deleting a node; false when they decline. Falls back to a plain prompt if the impact can't be fetched. */
export async function confirmDeleteNode(nodeId: string, fallbackTitle: string): Promise<boolean> {
  let message: string;
  try {
    message = deletionMessage(await api.nodeDeletionImpact(nodeId));
  } catch {
    message = `Delete ${fallbackTitle}? Everything placed in it is removed or moved up. This cannot be undone.`;
  }
  return window.confirm(message);
}
