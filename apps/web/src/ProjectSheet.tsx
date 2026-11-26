import { useState } from 'react';
import type { Project } from '@murderboard/core';
import { Sheet } from './Sheet';

/** Switch between projects, or start a new one with three acts. */
export function ProjectSheet({
  projects,
  currentId,
  onClose,
  onSwitch,
  onCreate,
}: {
  projects: Project[];
  currentId: string;
  onClose: () => void;
  onSwitch: (id: string) => void;
  onCreate: (title: string) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Sheet label="Projects" kicker="Projects" title="Switch project" onClose={onClose}>
      <ul className="project-list">
        {projects.map((p) => {
          const current = p.id === currentId;
          return (
            <li key={p.id}>
              <button type="button" className={`list-row${current ? ' current' : ''}`} aria-current={current || undefined} onClick={() => onSwitch(p.id)}>
                <span>
                  <span className="list-row-title">{p.title}</span>
                  <span className="list-row-desc">{current ? 'Current project' : 'Tap to switch'}</span>
                </span>
                {current && <span className="tag tag-accent">Open</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <form
        style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          setBusy(true);
          onCreate(title.trim()).catch((err: unknown) => {
            setError(err instanceof Error ? err.message : String(err));
            setBusy(false);
          });
        }}
      >
        <div className="field">
          <label htmlFor="new-project-title">New project</label>
          <input id="new-project-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Working title" />
        </div>
        <button type="submit" className="btn btn-primary" disabled={!title.trim() || busy}>
          Create with three acts
        </button>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </form>
    </Sheet>
  );
}
