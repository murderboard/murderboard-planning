import { useState } from 'react';
import type { NodePatch, NodeStatus, NodeKind, PlannerData } from '@murderboard/core';
import { withConfirm } from './actions';
import { api } from './api';
import { NODE_STATUSES } from './constants';

type Tree = PlannerData['structure'][number];
type Run = (fn: () => Promise<unknown>) => void;

const KIND_CHILD: Record<NodeKind, NodeKind | null> = { act: 'chapter', chapter: 'scene', scene: null };

function subtreeIds(tree: Tree): Set<string> {
  const ids = new Set<string>([tree.node.id]);
  const walk = (t: Tree) => t.children.forEach((c) => (ids.add(c.node.id), walk(c)));
  walk(tree);
  return ids;
}

function countNodes(tree: Tree, kind: NodeKind): number {
  return tree.children.reduce((n, c) => n + countNodes(c, kind), 0) + tree.children.filter((c) => c.node.kind === kind).length;
}

/** The story-wide editor: acts, chapters and scenes, and the details the briefings are built from. */
export function StoryView({ data, run }: { data: PlannerData; run: Run }) {
  const projectId = data.project.id;
  const beatCount = (tree: Tree) => {
    const ids = subtreeIds(tree);
    return data.beats.filter((b) => ids.has(b.nodeId)).length;
  };

  const remove = (tree: Tree) => {
    const { node } = tree;
    const beats = beatCount(tree);
    let message: string;
    if (node.kind === 'act') {
      const chapters = countNodes(tree, 'chapter');
      message =
        `Delete ${node.title}?` +
        (chapters > 0 ? ` Its ${chapters} chapter${chapters === 1 ? '' : 's'} go with it.` : '') +
        (beats > 0 ? ` The ${beats} beat${beats === 1 ? '' : 's'} placed in it are removed too, since an act has nowhere above it to move them.` : '') +
        ' This cannot be undone.';
    } else {
      message = `Delete ${node.title}?${beats > 0 ? ` Its ${beats} beat${beats === 1 ? '' : 's'} move up to the ${node.kind === 'chapter' ? 'act' : 'chapter'}.` : ''}`;
    }
    if (!window.confirm(message)) return;
    run(() => withConfirm((c) => api.deleteNode(node.id, c)));
  };

  return (
    <div className="story-view" aria-label="Story editor">
      <p className="muted small">
        The shape of the story. Acts, chapters and scenes are where beats are placed; the details below feed each chapter's briefing in the bible.
      </p>
      {data.structure.length === 0 && <p className="muted">No acts yet. Add the first one below.</p>}
      <ol className="story-tree">
        {data.structure.map((tree, i) => (
          <NodeRow key={tree.node.id} tree={tree} siblings={data.structure.length} index={i} run={run} remove={remove} projectId={projectId} />
        ))}
      </ol>
      <section aria-label="Story-wide" className="story-wide">
        <h3>Story-wide</h3>
        <button type="button" onClick={() => run(() => api.addNode(projectId, { parentId: null, kind: 'act', title: `Act ${data.structure.length + 1}` }))}>
          Add act
        </button>
      </section>
    </div>
  );
}

function NodeRow({ tree, siblings, index, run, remove, projectId }: { tree: Tree; siblings: number; index: number; run: Run; remove: (t: Tree) => void; projectId: string }) {
  const { node } = tree;
  const [open, setOpen] = useState(false);
  const childKind = KIND_CHILD[node.kind];
  return (
    <li className={`story-node story-${node.kind}`}>
      <div className="story-row">
        <strong>{node.title}</strong>
        <span className="muted small">{node.kind}</span>
        <select value={node.status} aria-label={`Status of ${node.title}`} onChange={(e) => run(() => api.updateNode(node.id, { status: e.target.value as NodeStatus }))}>
          {NODE_STATUSES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <span className="head-actions">
          <button type="button" className="icon" aria-label={`Move ${node.title} earlier`} disabled={index === 0} onClick={() => run(() => api.reorderNode(node.id, 'earlier'))}>
            ‹
          </button>
          <button type="button" className="icon" aria-label={`Move ${node.title} later`} disabled={index === siblings - 1} onClick={() => run(() => api.reorderNode(node.id, 'later'))}>
            ›
          </button>
          <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide details' : `Edit ${node.title}`}
          </button>
          {childKind && (
            <button
              type="button"
              className="link"
              onClick={() => run(() => api.addNode(projectId, { parentId: node.id, kind: childKind, title: `${childKind === 'chapter' ? 'Chapter' : 'Scene'} ${tree.children.length + 1}` }))}
            >
              + {childKind}
            </button>
          )}
          <button type="button" className="danger" aria-label={`Delete ${node.title}`} onClick={() => remove(tree)}>
            Delete
          </button>
        </span>
      </div>
      {open && <NodeForm key={JSON.stringify(node)} tree={tree} onSave={(patch) => run(() => api.updateNode(node.id, patch))} />}
      {tree.children.length > 0 && (
        <ol className="story-tree">
          {tree.children.map((child, i) => (
            <NodeRow key={child.node.id} tree={child} siblings={tree.children.length} index={i} run={run} remove={remove} projectId={projectId} />
          ))}
        </ol>
      )}
    </li>
  );
}

function NodeForm({ tree, onSave }: { tree: Tree; onSave: (patch: NodePatch) => void }) {
  const n = tree.node;
  const [title, setTitle] = useState(n.title);
  const [summary, setSummary] = useState(n.summary ?? '');
  const [turn, setTurn] = useState(n.turn ?? '');
  const [hook, setHook] = useState(n.hook ?? '');
  const [warm, setWarm] = useState(n.warmBeat ?? '');
  const [felt, setFelt] = useState(n.antagonistFelt ?? '');
  const [track, setTrack] = useState(n.track ?? '');
  const [day, setDay] = useState(n.storyDay ?? '');
  const [words, setWords] = useState(n.wordTarget?.toString() ?? '');
  const isChapter = n.kind === 'chapter';
  const wordsValid = words.trim() === '' || /^\d+$/.test(words.trim());
  const field = (label: string, value: string, set: (v: string) => void, multiline = false) => (
    <label>
      {label}
      {multiline ? <textarea value={value} onChange={(e) => set(e.target.value)} rows={2} /> : <input value={value} onChange={(e) => set(e.target.value)} />}
    </label>
  );
  return (
    <form
      className="drawer-form story-form"
      aria-label={`Details for ${n.title}`}
      onSubmit={(e) => {
        e.preventDefault();
        const patch: NodePatch = { title, summary: summary.trim() || null };
        if (n.kind !== 'act') patch.storyDay = day.trim() || null;
        if (isChapter) Object.assign(patch, { turn: turn.trim() || null, hook: hook.trim() || null, warmBeat: warm.trim() || null, antagonistFelt: felt.trim() || null, track: track.trim() || null, wordTarget: words.trim() === '' ? null : Number(words) });
        onSave(patch);
      }}
    >
      {field('Title', title, setTitle)}
      {field('Summary', summary, setSummary, true)}
      {n.kind !== 'act' && field('Story day', day, setDay)}
      {isChapter && (
        <>
          {field('Track', track, setTrack)}
          {field('Turn', turn, setTurn, true)}
          {field('Hook', hook, setHook, true)}
          {field('Warm beat', warm, setWarm, true)}
          {field('Antagonist felt', felt, setFelt, true)}
          {field('Word target', words, setWords)}
        </>
      )}
      <button type="submit" disabled={!title.trim() || !wordsValid}>
        Save {n.kind}
      </button>
    </form>
  );
}
