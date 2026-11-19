import type { AttentionItem } from '@murderboard/core';

export function AttentionPanel({ items, onSelect }: { items: AttentionItem[]; onSelect: (item: AttentionItem) => void }) {
  return (
    <section className="attention" aria-label="Needs attention">
      <h3>
        Needs attention <span className="count">{items.length}</span>
      </h3>
      {items.length === 0 ? (
        <p className="muted">Nothing looks out of order.</p>
      ) : (
        <ul>
          {items.map((item) => (
            <li key={item.id} className={item.severity}>
              <button type="button" onClick={() => onSelect(item)}>
                <span className="sev">{item.severity === 'warning' ? '⚠' : 'ℹ'}</span> {item.message}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
