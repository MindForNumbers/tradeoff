import { useMemo } from 'react';
import { DecisionList, LinkCard, Link, SampleBadge } from '../components/ui';
import { GetStarted, SampleOffer } from '../components/Onboarding';
import { useDashboard } from '../lib/dashboardContext';
import { card, focusRing, formatMoney, plural } from '../lib/format';
import { useTitle } from '../lib/router';
import { goalRunway } from '../lib/runway';
import { computeStats, streakCopy } from '../lib/wrappedStats';

const greeting = (now) => {
  const h = new Date(now).getHours();
  return h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};

export default function Home({ onAsk }) {
  useTitle('Home');
  const d = useDashboard();
  const { goals, history, totals, streak, isSample, settings, now } = d;
  const first = d.user.displayName?.split(' ')[0];
  const runway = goalRunway(goals, settings.monthlySavings);
  const week = useMemo(() => (history.items ? computeStats(history.items, { period: 'week', now: new Date(now) }) : null), [history.items, now]);
  const progress = useMemo(() => {
    const target = goals.reduce((s, g) => s + (Number(g.goalTarget) || 0), 0);
    const saved = goals.reduce((s, g) => s + (Number(g.goalCurrent) || 0), 0);
    return { target, saved, pct: target > 0 ? Math.min(100, (saved / target) * 100) : 0 };
  }, [goals]);
  const recent = (history.items ?? []).slice(0, 5);
  const enabledRules = (settings.rules ?? []).filter((r) => r.enabled).length;
  const showChecklist = !isSample && !d.account.loading && !d.account.checklistDismissed;
  const totalsNote = totals.source === 'sample' ? 'Sample data' : totals.source === 'recent' ? 'From your newest 500 decisions' : 'All time';

  return (
    <div className="space-y-6">
      <section aria-labelledby="home-greeting">
        <p className="text-sm text-zinc-400">{greeting(now)}{first ? `, ${first}` : ''}.</p>
        <h1 id="home-greeting" className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          {runway.text}
          {isSample && <SampleBadge />}
        </h1>
        {!isSample && d.realDecisionCount < 3 && (
          <div className="mt-4">
            <SampleOffer />
          </div>
        )}
      </section>

      {showChecklist && <GetStarted onAsk={onAsk} />}

      <section aria-label="Shortcuts" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <LinkCard href="/demo-store/sponsored.html">
          <CardTitle icon="▶" title="Try a checkout" arrow="↗" />
          <p className="mt-1 text-sm text-zinc-400">A made-up store and a sponsored post. Nothing is bought.</p>
        </LinkCard>
        <LinkCard to="/wrapped">
          <CardTitle icon="✦" title="Your Wrapped" />
          <p className="mt-1 text-sm text-zinc-400">{week && week.decisions > 0 ? `This week: ${formatMoney(week.saved.amount)} held back · ${plural(week.decisions, 'checkout')}.` : 'Your week and month in checkouts.'}</p>
        </LinkCard>
        <LinkCard to="/goals">
          <CardTitle icon="◎" title="Your goals" />
          <p className="mt-1 text-sm text-zinc-400">{goals.length ? `${plural(goals.length, 'goal')} · ${Math.round(progress.pct)}% of the way` : 'Add what you’re saving for.'}</p>
        </LinkCard>
        <LinkCard to="/coach">
          <CardTitle icon="⏸" title="Your rules" />
          <p className="mt-1 text-sm text-zinc-400">{settings.rules?.length ? `${plural(enabledRules, 'rule')} on${settings.rules.length > enabledRules ? `, ${settings.rules.length - enabledRules} off` : ''}` : 'No rules yet: see the Coach’s suggestions.'}</p>
        </LinkCard>
      </section>

      <section aria-label="Your numbers" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile to="/activity?status=waiting" label="Money held back" value={totals.loading ? '–' : formatMoney(totals.heldBack.amount)} note={totals.loading ? 'Adding up…' : `${plural(totals.heldBack.count, 'wait')} · ${totalsNote}`} accent />
        <Tile to="/activity?status=changed" label="Changed your mind" value={totals.loading ? '–' : String(totals.changedMind.count)} note={totals.loading ? ' ' : `${formatMoney(totals.changedMind.amount)} not bought after going ahead`} />
        <Tile to="/wrapped" label="Calm streak" value={streak ? plural(streak.current, 'day') : '–'} note={streak ? streakCopy(streak).best ?? 'No high-impulse purchases' : ' '} />
        <Tile to="/goals" label="Goal progress" value={`${Math.round(progress.pct)}%`} note={progress.target > 0 ? `${formatMoney(progress.saved)} of ${formatMoney(progress.target)}` : 'No goals yet'} />
      </section>

      <section aria-labelledby="recent-title" className={`${card} p-5`}>
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="recent-title" className="text-base font-semibold text-white">
            Recent decisions
          </h2>
          <Link to="/activity" className={`rounded text-sm font-medium text-emerald-300 hover:text-emerald-200 ${focusRing}`}>
            View all
          </Link>
        </div>
        <div className="mt-2">
          {history.loading ? (
            <div aria-hidden="true" className="space-y-2 pt-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-12 animate-pulse rounded-xl bg-white/5" />
              ))}
            </div>
          ) : (
            <DecisionList
              items={recent}
              now={now}
              sample={isSample}
              empty={<p className="py-6 text-center text-sm text-zinc-500">No decisions yet. When the extension pauses a checkout, your choice shows up here.</p>}
            />
          )}
        </div>
      </section>
    </div>
  );
}

function CardTitle({ icon, title, arrow = '→' }) {
  return (
    <p className="flex items-center justify-between gap-2 text-sm font-semibold text-white">
      <span className="flex items-center gap-2">
        <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-lg bg-emerald-500/15 text-emerald-300">
          {icon}
        </span>
        {title}
      </span>
      <span aria-hidden="true" className="text-zinc-500 transition group-hover:translate-x-0.5 group-hover:text-emerald-300">
        {arrow}
      </span>
    </p>
  );
}

function Tile({ to, label, value, note, accent = false }) {
  return (
    <Link to={to} className={`group block rounded-2xl border p-4 transition hover:border-emerald-400/30 ${accent ? 'border-emerald-400/20 bg-linear-to-br from-emerald-500/15 to-zinc-900/70' : 'border-white/10 bg-zinc-900/60'} ${focusRing}`}>
      <p className="text-xs font-medium text-zinc-400">{label}</p>
      <p className="mt-1 truncate text-2xl font-semibold tracking-tight text-white tabular-nums">{value}</p>
      <p className="mt-0.5 truncate text-xs text-zinc-500">{note}</p>
    </Link>
  );
}
