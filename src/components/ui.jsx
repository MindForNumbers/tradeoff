import { navigate } from '../lib/router';
import { THEMES, THEME_LABELS } from '../lib/theme';
import { decisionStatus } from '../lib/decisionStatus';
import { ROUTE_UI, STATUS_UI, card, focusRing, formatMoney, inputClass, relativeTime } from '../lib/format';

/* Shared dashboard UI: TradeOff's dark green look (zinc-950 with emerald accents). */

export function Backdrop({ children }) {
  return (
    <div className="relative min-h-screen overflow-x-clip bg-zinc-950">
      <div aria-hidden="true" className="pointer-events-none absolute -top-40 left-1/2 h-[480px] w-[880px] -translate-x-1/2 rounded-full bg-emerald-500/15 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-48 -right-32 h-[420px] w-[420px] rounded-full bg-teal-500/10 blur-3xl" />
      <div className="relative">{children}</div>
    </div>
  );
}

export function Logo({ compact = false }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-linear-to-br from-emerald-400 to-teal-600 shadow-lg shadow-emerald-500/20">
        <svg viewBox="0 0 24 24" className="h-5 w-5 text-zinc-950" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 17l5-5 4 4 7-8" />
          <path d="M15 8h5v5" />
        </svg>
      </span>
      <span className={`text-lg font-semibold tracking-tight text-white ${compact ? 'sr-only sm:not-sr-only' : ''}`}>TradeOff</span>
    </span>
  );
}

export function Spinner({ className = 'h-5 w-5' }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function FullScreenLoader() {
  return (
    <Backdrop>
      <div role="status" className="grid min-h-screen place-items-center text-emerald-400">
        <Spinner className="h-8 w-8" />
        <span className="sr-only">Loading TradeOff…</span>
      </div>
    </Backdrop>
  );
}

export function ProgressBar({ value, className = 'h-2', label }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div role={label ? 'progressbar' : undefined} aria-label={label} aria-valuenow={label ? Math.round(pct) : undefined} aria-valuemin={label ? 0 : undefined} aria-valuemax={label ? 100 : undefined} className={`w-full overflow-hidden rounded-full bg-white/5 ${className}`}>
      <div className="h-full rounded-full bg-linear-to-r from-emerald-400 to-teal-400 transition-[width] duration-700 ease-out" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** "Sample" label: everything from the sample data carries it. */
export function SampleBadge({ className = '' }) {
  return <span className={`inline-flex items-center rounded-full border border-amber-300/40 bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-amber-200 ${className}`}>Sample</span>;
}

export function PageHeader({ title, subtitle, sample, actions }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3 pb-5">
      <div className="min-w-0">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          {title}
          {sample && <SampleBadge />}
        </h1>
        {subtitle && <p className="mt-1 text-sm text-zinc-400">{subtitle}</p>}
      </div>
      {actions}
    </header>
  );
}

export function MoneyInput({ id, label, className = inputClass, ...props }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-zinc-400">
        {label}
      </label>
      <div className="relative">
        <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-sm text-zinc-500">$</span>
        <input id={id} type="text" inputMode="decimal" autoComplete="off" className={`${className} pl-7 tabular-nums`} {...props} />
      </div>
    </div>
  );
}

/* ---------- decisions (Home and Activity) ---------- */

export function DecisionList({ items, now, sample = false, empty }) {
  if (items.length === 0) return empty ?? null;
  return (
    <ul className="divide-y divide-white/5">
      {items.map((d) => {
        const route = ROUTE_UI[d.route] ?? ROUTE_UI.fallback;
        const status = STATUS_UI[decisionStatus(d, now)];
        return (
          <li key={d.id} className="flex items-center gap-3 py-3 sm:gap-4">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 truncate text-sm font-medium text-white">
                <span className="truncate">{d.itemName || 'A purchase'}</span>
                {sample && <SampleBadge />}
              </p>
              <p className="mt-0.5 truncate text-xs text-zinc-500">
                {[d.store, d.goalName && `Goal: ${d.goalName}`].filter(Boolean).join(' · ') || 'No goal'}
                <span className="sm:hidden"> · {relativeTime(d.createdAt, now)}</span>
              </p>
            </div>
            <div className="hidden shrink-0 items-center gap-2 sm:flex">
              <span title={route.title} className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${route.className}`}>
                {route.label}
                <span className="sr-only">: {route.title}</span>
              </span>
              <time dateTime={d.createdAt?.toISOString()} title={d.createdAt?.toLocaleString()} className="w-24 text-right text-xs text-zinc-500">
                {relativeTime(d.createdAt, now)}
              </time>
            </div>
            {/* A fixed-width column, so the rows line up whatever the pill says ("Changed your mind"). */}
            <div className="flex w-32 shrink-0 flex-col items-end gap-1">
              <span className="text-sm font-semibold text-white tabular-nums">{formatMoney(d.amount)}</span>
              <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${status.className}`} title={status.hint}>
                {status.label}
                <span className="sr-only"> ({status.hint})</span>
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** A card that links somewhere (internal route, or a new tab for the demo store). */
export function LinkCard({ to, href, children, className = '' }) {
  const cls = `group block ${card} p-5 transition hover:border-emerald-400/30 hover:bg-zinc-900/80 ${focusRing} ${className}`;
  if (href) {
    return (
      <a href={href} target="_blank" rel="noopener" className={cls}>
        {children}
      </a>
    );
  }
  return (
    <Link to={to} className={cls}>
      {children}
    </Link>
  );
}

/** An <a> that navigates without a page load (ctrl/cmd-click still opens a new tab). */
export function Link({ to, children, onClick, ...rest }) {
  return (
    <a
      href={to}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(to);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}


/** System / Light / Dark, as a row of radio buttons (the account menu). */
export function ThemePicker({ value, onChange, className = '' }) {
  return (
    <fieldset className={className}>
      <legend className="px-3 pb-1.5 text-xs font-medium text-zinc-500">Appearance</legend>
      <div className="mx-2 grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-zinc-950/60 p-1">
        {THEMES.map((t) => (
          <label key={t} className={`relative cursor-pointer rounded-lg px-2 py-1.5 text-center text-xs font-medium transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-emerald-400 ${value === t ? 'bg-emerald-500/15 text-emerald-200' : 'text-zinc-400 hover:text-zinc-200'}`}>
            <input type="radio" name="theme" value={t} checked={value === t} onChange={() => onChange(t)} className="sr-only" />
            {THEME_LABELS[t]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
