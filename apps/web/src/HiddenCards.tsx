import type { Card } from '@murderboard/core';

/** Cards kept for reference but left out of this story. They stay out of the planner, board and published boards until brought back. */
export function HiddenCards({ cards, onOpen, onBringBack }: { cards: Card[]; onOpen: (id: string) => void; onBringBack: (id: string) => void }) {
  if (cards.length === 0) return null;
  return (
    <details className="hidden-cards">
      <summary>
        Hidden cards <span className="count">{cards.length}</span>
      </summary>
      <p className="muted small">Kept for reference, but not in this story: not on the planner, board or published boards.</p>
      <ul>
        {cards.map((c) => (
          <li key={c.id}>
            <button type="button" className="link name" aria-label={`Open hidden card ${c.name}`} onClick={() => onOpen(c.id)}>
              {c.name}
            </button>
            <span className="muted small">{c.type}</span>
            <button type="button" aria-label={`Bring back ${c.name}`} onClick={() => onBringBack(c.id)}>
              Bring back
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
