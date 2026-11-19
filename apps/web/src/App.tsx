import { useCallback, useEffect, useState } from 'react';
import type { NodeTree, ProjectTree } from '@murderboard/core';
import { api } from './api';

type Load =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'empty' }
  | { state: 'ready'; tree: ProjectTree };

export function App() {
  const [load, setLoad] = useState<Load>({ state: 'loading' });

  const refresh = useCallback(async () => {
    try {
      const projects = await api.listProjects();
      const first = projects[0];
      setLoad(first ? { state: 'ready', tree: await api.getProject(first.id) } : { state: 'empty' });
    } catch (err) {
      setLoad({ state: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <main>
      <header>
        <h1>Murder Board Planner</h1>
      </header>
      {load.state === 'loading' && <p className="muted">Loading…</p>}
      {load.state === 'error' && (
        <p role="alert" className="error">
          Could not reach the API: {load.message}. Is it running? (<code>npm run dev</code>)
        </p>
      )}
      {load.state === 'empty' && <NewProject onCreated={refresh} />}
      {load.state === 'ready' && <Structure tree={load.tree} />}
    </main>
  );
}

function NewProject({ onCreated }: { onCreated: () => void }) {
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createProject(title);
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <form onSubmit={submit} className="new-project">
      <p>No projects yet. Name your mystery to start with three acts.</p>
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Working title" autoFocus />
      <button type="submit" disabled={!title.trim()}>
        Create project
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </form>
  );
}

function Structure({ tree }: { tree: ProjectTree }) {
  return (
    <section>
      <h2>{tree.project.title}</h2>
      <ol className="acts">
        {tree.structure.map((act) => (
          <ActColumn key={act.node.id} act={act} />
        ))}
      </ol>
    </section>
  );
}

function ActColumn({ act }: { act: NodeTree }) {
  return (
    <li className="act">
      <h3>{act.node.title}</h3>
      {act.children.length === 0 ? (
        <p className="muted">No chapters yet</p>
      ) : (
        <ul>
          {act.children.map((ch) => (
            <li key={ch.node.id}>{ch.node.title}</li>
          ))}
        </ul>
      )}
    </li>
  );
}
