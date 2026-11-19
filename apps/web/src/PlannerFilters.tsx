import type { CardType, PlannerData } from '@murderboard/core';
import { CARD_TYPES } from './constants';

/** What the beat planner shows. Only changes the view; nothing is hidden from exports or other tabs. */
export interface PlannerFilters {
  /** Card types left out of the grid. */
  hiddenTypes: CardType[];
  /** Show only this card (and its facts), whatever the type filters say. */
  focusCardId: string | null;
  /** Show each card's fact rows, or only the card rows. */
  showFacts: boolean;
}

export const DEFAULT_FILTERS: PlannerFilters = { hiddenTypes: [], focusCardId: null, showFacts: true };

export const isFiltered = (f: PlannerFilters) => f.hiddenTypes.length > 0 || f.focusCardId !== null || !f.showFacts;

/** The planner data with the filters applied. A focus on a card that no longer exists is ignored. */
export function applyPlannerFilters(data: PlannerData, filters: PlannerFilters): PlannerData {
  const focus = filters.focusCardId && data.cards.some((c) => c.card.id === filters.focusCardId) ? filters.focusCardId : null;
  const hidden = new Set<CardType>(filters.hiddenTypes);
  const cards = data.cards
    .filter((c) => (focus ? c.card.id === focus : !hidden.has(c.card.type)))
    .map((c) => (filters.showFacts ? c : { ...c, facts: [] }));
  return { ...data, cards };
}

const storageKey = (projectId: string) => `murderboard.plannerFilters.${projectId}`;

/** Filters are a per-browser convenience, so a missing or unreadable store just means the defaults. */
export function loadFilters(projectId: string): PlannerFilters {
  try {
    const raw = JSON.parse(window.localStorage.getItem(storageKey(projectId)) ?? 'null') as Partial<PlannerFilters> | null;
    if (!raw || typeof raw !== 'object') return DEFAULT_FILTERS;
    return {
      hiddenTypes: Array.isArray(raw.hiddenTypes) ? raw.hiddenTypes.filter((t): t is CardType => (CARD_TYPES as readonly string[]).includes(t)) : [],
      focusCardId: typeof raw.focusCardId === 'string' ? raw.focusCardId : null,
      showFacts: raw.showFacts !== false,
    };
  } catch {
    return DEFAULT_FILTERS;
  }
}

export function saveFilters(projectId: string, filters: PlannerFilters): void {
  try {
    if (isFiltered(filters)) window.localStorage.setItem(storageKey(projectId), JSON.stringify(filters));
    else window.localStorage.removeItem(storageKey(projectId));
  } catch {
    /* storage unavailable: the filters just won't survive a reload */
  }
}

export function PlannerFilterBar({ data, filters, onChange }: { data: PlannerData; filters: PlannerFilters; onChange: (f: PlannerFilters) => void }) {
  if (data.cards.length === 0) return null;
  const counts = new Map<CardType, number>();
  for (const { card } of data.cards) counts.set(card.type, (counts.get(card.type) ?? 0) + 1);
  const types = CARD_TYPES.filter((t) => counts.has(t));
  const focused = filters.focusCardId !== null && data.cards.some((c) => c.card.id === filters.focusCardId);
  const shown = applyPlannerFilters(data, filters).cards.length;

  const toggle = (type: CardType) =>
    onChange({ ...filters, hiddenTypes: filters.hiddenTypes.includes(type) ? filters.hiddenTypes.filter((t) => t !== type) : [...filters.hiddenTypes, type] });

  return (
    <section className="filters" aria-label="Planner filters">
      <div className="filter-group" role="group" aria-label="Show card types">
        <span className="muted small">Show</span>
        {types.map((t) => {
          const on = !filters.hiddenTypes.includes(t);
          return (
            <button key={t} type="button" className={`chip${on ? ' on' : ''}`} aria-pressed={on} disabled={focused} onClick={() => toggle(t)}>
              {t} <span className="count">{counts.get(t)}</span>
            </button>
          );
        })}
      </div>
      <label className="filter-group">
        <span className="muted small">Focus on</span>
        <select value={focused ? filters.focusCardId! : ''} aria-label="Focus on card" onChange={(e) => onChange({ ...filters, focusCardId: e.target.value || null })}>
          <option value="">All cards</option>
          {types.map((t) => (
            <optgroup key={t} label={t}>
              {data.cards
                .filter((c) => c.card.type === t)
                .map((c) => (
                  <option key={c.card.id} value={c.card.id}>
                    {c.card.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={filters.showFacts} onChange={(e) => onChange({ ...filters, showFacts: e.target.checked })} />
        Facts
      </label>
      {isFiltered(filters) && (
        <>
          <span className="muted small" role="status">
            Showing {shown} of {data.cards.length} {data.cards.length === 1 ? 'card' : 'cards'}
          </span>
          <button type="button" className="link" onClick={() => onChange(DEFAULT_FILTERS)}>
            Show everything
          </button>
        </>
      )}
    </section>
  );
}
