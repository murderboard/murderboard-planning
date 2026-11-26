import type { AttentionItem, AttentionRule } from '@murderboard/core';

/** Rules fixed by placing something; the rest are fixed by changing a beat that is already there. */
const PLACE_RULES: ReadonlySet<AttentionRule> = new Set(['card_not_introduced', 'missing_setup', 'act_level_leftover']);

/** The "needs attention" list that drops down under the top bar. */
export function AttentionList({ items, onSelect }: { items: AttentionItem[]; onSelect: (item: AttentionItem) => void }) {
  return (
    <ul className="attn-list" id="attention-list" aria-label="Needs attention">
      {items.length === 0 && (
        <li className="muted" style={{ fontSize: 14, padding: '8px 0' }}>
          Nothing looks out of order.
        </li>
      )}
      {items.map((item) => (
        <li key={item.id} className={item.severity}>
          <button type="button" onClick={() => onSelect(item)}>
            <span className="attn-dot" aria-hidden="true" />
            <span style={{ flex: 1 }}>{item.message}</span>
            <span className="attn-cta">{PLACE_RULES.has(item.rule) ? 'Place' : 'Fix'}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
