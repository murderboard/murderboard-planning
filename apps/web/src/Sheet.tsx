import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { X } from './icons';

/**
 * A bottom sheet on a phone, a right-hand panel from 860px up (the switch is in CSS).
 * The backdrop only shows on a phone; tapping it or pressing Escape closes the sheet.
 */
export function Sheet({
  label,
  kicker,
  title,
  titleLevel = 3,
  closeLabel = 'Close',
  wide = false,
  onClose,
  children,
}: {
  label: string;
  kicker?: ReactNode;
  title: ReactNode;
  titleLevel?: 2 | 3;
  closeLabel?: string;
  /** From 860px up, fill everything right of the nav instead of a narrow side panel. */
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const [closing, setClosing] = useState(false);
  /** A wide sheet plays its exit before unmounting, unless motion is reduced (or unavailable, as in tests). */
  const close = useCallback(() => {
    const animate = wide && typeof window.matchMedia === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!animate) return onClose();
    setClosing(true);
    window.setTimeout(onClose, 220);
  }, [wide, onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);
  const Heading = titleLevel === 2 ? 'h2' : 'h3';
  return (
    <>
      <div className={`sheet-backdrop${wide ? ' sheet-backdrop-wide' : ''}`} data-closing={closing || undefined} onClick={close} aria-hidden="true" />
      <aside className={wide ? 'sheet sheet-wide' : 'sheet'} data-closing={closing || undefined} aria-label={label}>
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-head">
          <div style={{ minWidth: 0 }}>
            {kicker && <div className="kicker">{kicker}</div>}
            <Heading>{title}</Heading>
          </div>
          <button type="button" className="btn btn-secondary btn-icon" aria-label={closeLabel} onClick={close}>
            <X />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </aside>
    </>
  );
}

/** One row of choices that saves as soon as one is picked. Buttons with aria-pressed, styled as a segmented control. */
export function Seg<T extends string>({
  label,
  options,
  value,
  onChange,
  format = (v) => v,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  format?: (v: T) => string;
}) {
  return (
    <div className="field">
      <span className="label" id={`seg-${label.replace(/\W+/g, '-')}`}>
        {label}
      </span>
      <div className="seg" role="group" aria-labelledby={`seg-${label.replace(/\W+/g, '-')}`}>
        {options.map((o) => (
          <button key={o} type="button" className="seg-opt" aria-pressed={o === value} onClick={() => o !== value && onChange(o)}>
            {format(o)}
          </button>
        ))}
      </div>
    </div>
  );
}
