import { useEffect, useMemo, useRef, useState } from 'react';
import { CHECKIN_QUESTION } from '../lib/agent';
import { applyProposal } from '../lib/agentApply';
import { describeProposal } from '../lib/agentTools';
import { createGoal } from '../lib/goals';
import { nanoQueue } from '../lib/nanoQueue';
import { preloadOnDevice, runAgent } from '../lib/opportunityCostEngine';
import { saveAgentCloudStores, saveCheckin, saveMonthlySavings, saveRules } from '../lib/userSettings';
import { MIN_DECISIONS_FOR_SUMMARY } from '../lib/wrappedStats';
import { SuggestedActions } from './CoachCard';
import { SampleBadge } from './ui';

/*
 * Ask TradeOff (iteration I5): the agent's chat. Questions go to runAgent (Gemini Nano on this
 * device, or the cloud with function calling and only totals, counts and labels). Every number in
 * an answer was checked against the tool results. Suggestions come as action cards: only Apply
 * writes anything, through the existing validated paths (agentApply.js) and Firestore's rules.
 * Once a day, opening the dashboard posts a short check-in: a win, a pattern, one action card.
 */

const SAMPLES = ['Where did my money go this month?', 'Why do I keep buying at night?', 'Help me reach my goal sooner.'];
const WRITERS = { saveRules, saveMonthlySavings, createGoal, saveCheckin };
// Today's briefing (the daily check-in), kept for the day on this device, per view.
const briefingKey = (uid, sample) => `tradeoff:briefing:v2:${uid}:${sample ? 'sample' : 'real'}`;
const today = (now) => new Date(now).toDateString();
const focusRing = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400';

const ROUTE_UI = {
  'on-device': { label: 'On-device · Gemini Nano', cls: 'bg-emerald-500/15 text-emerald-300', dot: 'bg-emerald-400' },
  cloud: { label: 'Cloud · Gemini with tools', cls: 'bg-indigo-500/15 text-indigo-300', dot: 'bg-indigo-400' },
  code: { label: 'From your stats', cls: 'bg-white/10 text-zinc-300', dot: 'bg-zinc-400' },
};

function readBriefing(uid, sample, now) {
  try {
    const saved = JSON.parse(localStorage.getItem(briefingKey(uid, sample)) ?? 'null');
    return saved && saved.date === today(now) ? saved : null;
  } catch {
    return null;
  }
}

/**
 * Ask TradeOff, as the dashboard's right rail (a panel from a floating button on narrow screens):
 * Today's briefing on top, suggested questions, the Coach's insight cards, the conversation, and
 * the input at the bottom. In the Sample view it answers from the sample data, labels every answer
 * "Sample", and Apply is off.
 */
export default function AgentPanel({ uid, history, goals, settings, now, sample = false, onAsked, onClose }) {
  const [messages, setMessages] = useState([]);
  const [briefing, setBriefing] = useState(() => readBriefing(uid, sample, now)); // { date, result } | null
  const [briefingBusy, setBriefingBusy] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  const sectionRef = useRef(null);
  const started = useRef(false);
  const userAsked = useRef(false); // the user asked something before the check-in started: skip it

  const data = useMemo(
    () => ({
      records: history.items ?? [],
      goals,
      rules: settings.rules ?? [],
      monthlySavings: settings.monthlySavings,
      checkin: settings.checkin,
      now: new Date(now),
    }),
    [history.items, goals, settings.rules, settings.monthlySavings, settings.checkin, now]
  );

  async function ask(question, { checkin = false } = {}) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (checkin) setBriefingBusy(true);
    else setBusy(true);
    if (!checkin) {
      userAsked.current = true;
      onAsked?.();
      setMessages((m) => [...m, { id: `${id}-q`, role: 'user', text: question }]);
    }
    const result = await runAgent(question, data, { showStores: settings.agentCloudStores === true, kind: checkin ? 'checkin' : 'question' });
    // The check-in's one action card (the Coach's top suggestion or a monthly-savings card) is
    // picked in code by planCheckin (agent.js).
    const answer = { ...result, proposals: result.proposals.slice(0, checkin ? 1 : 2) };
    if (checkin) {
      const saved = { date: today(now), result: answer };
      setBriefing(saved);
      setBriefingBusy(false);
      try {
        localStorage.setItem(briefingKey(uid, sample), JSON.stringify(saved));
      } catch {
        // storage blocked: written again on the next visit
      }
      return;
    }
    setMessages((m) => [...m, { id, role: 'agent', checkin, result: answer }]);
    setBusy(false);
  }

  // Warm Gemini Nano up as soon as Ask TradeOff comes into view, so the first answer is quick.
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver !== 'function') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        observer.disconnect();
        preloadOnDevice();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Opened from the weekly reminder (dashboard#ask): bring the agent into view.
  useEffect(() => {
    if (location.hash !== '#ask') return;
    sectionRef.current?.scrollIntoView({ block: 'start' });
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  // Today's briefing (the daily check-in): once a day, when there's enough history.
  useEffect(() => {
    if (started.current || history.loading || !history.items || settings.loading) return;
    if (history.items.length < MIN_DECISIONS_FOR_SUMMARY) return;
    if (readBriefing(uid, sample, now)) return;
    started.current = true;
    // After the Wrapped summary and the Coach reasons have settled (they start in the same render;
    // the grace lets them register). A question asked meanwhile still goes first in the Nano queue.
    nanoQueue.settled(['wrapped', 'coach'], { graceMs: 300, timeoutMs: 90_000 }).then(() => {
      if (!userAsked.current) ask(CHECKIN_QUESTION, { checkin: true });
    });
  }, [history.loading, history.items, settings.loading, uid, now]); // eslint-disable-line react-hooks/exhaustive-deps

  function submit(e) {
    e.preventDefault();
    const q = input.trim().slice(0, 300);
    if (!q || busy) return;
    setInput('');
    ask(q);
  }

  const enoughForBriefing = (history.items?.length ?? 0) >= MIN_DECISIONS_FOR_SUMMARY;
  return (
    <section ref={sectionRef} id="ask" aria-labelledby="agent-title" className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="min-w-0">
          <h2 id="agent-title" className="flex items-center gap-2 text-base font-semibold tracking-tight text-white">
            Ask TradeOff
            {sample && <SampleBadge />}
          </h2>
          <p className="text-xs leading-snug text-zinc-500">Looks things up in {sample ? 'the sample data' : 'your own data'}. Nothing changes until you press Apply.</p>
        </div>
        {onClose && (
          <button type="button" onClick={onClose} className={`rounded-lg px-2.5 py-1.5 text-sm text-zinc-300 hover:bg-white/5 lg:hidden ${focusRing}`}>
            Close
          </button>
        )}
      </header>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4">
        <section aria-labelledby="briefing-title" className="rounded-2xl border border-emerald-400/20 bg-linear-to-br from-emerald-500/10 to-zinc-950/40 p-3.5">
          <h3 id="briefing-title" className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
            Today’s briefing
          </h3>
          <div aria-live="polite">
            {briefing ? (
              <AgentMessage uid={uid} message={{ result: briefing.result, checkin: true }} rules={settings.rules ?? []} busy={busy} onAsk={ask} sample={sample} bare />
            ) : briefingBusy ? (
              <p className="mt-2 text-sm text-zinc-400">Writing today’s briefing…</p>
            ) : (
              <p className="mt-2 text-sm text-zinc-400">
                {enoughForBriefing ? 'Your briefing will be here shortly.' : `Your daily briefing starts after ${MIN_DECISIONS_FOR_SUMMARY} checkouts: a win, a pattern and one idea.`}
              </p>
            )}
          </div>
        </section>

        <div>
          <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-500">Try asking</h3>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {SAMPLES.map((q) => (
              <button key={q} type="button" disabled={busy} onClick={() => ask(q)} className={`rounded-full border border-white/10 px-3 py-1 text-xs text-zinc-300 hover:border-emerald-400/30 hover:text-white disabled:opacity-50 ${focusRing}`}>
                {q}
              </button>
            ))}
          </div>
        </div>

        {messages.length === 0 && (
          <SuggestedActions uid={uid} history={history} rules={settings.rules ?? []} rulesLoading={settings.loading} now={now} layout="stack" readOnly={sample} />
        )}

        <div role="log" aria-live="polite" aria-label="Conversation with TradeOff" className="space-y-4">
          {messages.map((m) =>
            m.role === 'user' ? (
              <p key={m.id} className="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-md bg-emerald-500/15 px-3.5 py-2 text-sm text-emerald-50">
                {m.text}
              </p>
            ) : (
              <AgentMessage key={m.id} uid={uid} message={m} rules={settings.rules ?? []} busy={busy} onAsk={ask} sample={sample} />
            )
          )}
          {busy && (
            <div aria-busy="true" className="w-fit rounded-2xl rounded-bl-md border border-white/10 bg-zinc-950/50 px-4 py-3 text-sm text-zinc-400">
              Looking at {sample ? 'the sample data' : 'your data'}…
              <span aria-hidden="true" className="ml-2 inline-block h-2 w-8 rounded bg-white/10 align-middle motion-safe:animate-pulse" />
            </div>
          )}
        </div>
      </div>

      <form onSubmit={submit} className="shrink-0 border-t border-white/10 px-4 py-3">
        <div className="flex gap-2">
          <label htmlFor="agent-input" className="sr-only">
            Ask TradeOff
          </label>
          <input
            id="agent-input"
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            maxLength={300}
            autoComplete="off"
            placeholder="Ask about your spending…"
            title="Ask about your spending, a goal or a rule"
            className="min-w-0 flex-1 rounded-xl border border-white/10 bg-zinc-950/60 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-emerald-400/20"
          />
          <button type="submit" disabled={busy || !input.trim()} className={`rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 ${focusRing}`}>
            Ask
          </button>
        </div>
        <CloudStoresSetting uid={uid} on={settings.agentCloudStores === true} disabled={settings.loading || sample} />
      </form>
    </section>
  );
}

function CloudStoresSetting({ uid, on, disabled }) {
  const [saving, setSaving] = useState(false);
  const toggle = async () => {
    setSaving(true);
    try {
      await saveAgentCloudStores(uid, !on);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="mt-2 flex items-center justify-between gap-3">
      <p id="cloud-stores-label" className="text-[11px] leading-snug text-zinc-500">
        <span className="text-zinc-300">Let the cloud coach see store names</span> ·{' '}
        {on ? 'on: store names may go to the cloud' : 'off: totals, counts and labels only'}. Item names and dates never leave this device.
      </p>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby="cloud-stores-label"
        disabled={disabled || saving}
        onClick={toggle}
        className={`relative h-5 w-9 shrink-0 rounded-full motion-safe:transition-colors ${focusRing} ${on ? 'bg-amber-500' : 'bg-zinc-700'} disabled:opacity-60`}
      >
        <span aria-hidden="true" className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow motion-safe:transition-[left] ${on ? 'left-[1.125rem]' : 'left-0.5'}`} />
      </button>
    </div>
  );
}

function AgentMessage({ uid, message, rules, busy, onAsk, sample = false, bare = false }) {
  const { result } = message;
  const ui = ROUTE_UI[result.route] ?? ROUTE_UI.code;
  return (
    <div className={bare ? 'mt-2' : 'max-w-[96%] rounded-2xl rounded-bl-md border border-white/10 bg-zinc-950/50 p-3.5'}>
      <div className="flex flex-wrap items-center gap-2">
        {sample && <SampleBadge />}
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${ui.cls}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${ui.dot}`} />
          {ui.label}
        </span>
        {result.validated ? (
          <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300">Numbers checked ✓</span>
        ) : (
          <span className="rounded-full border border-white/10 px-2.5 py-1 text-xs text-zinc-400">Your numbers, as they are</span>
        )}
        {result.calls.length > 0 && <span className="text-[11px] text-zinc-500">Looked up: {[...new Set(result.calls.map((c) => c.name))].join(', ')}</span>}
      </div>
      {result.briefing ? (
        <dl className="mt-3 space-y-2 text-sm leading-relaxed">
          <BriefingLine label="Win" text={result.briefing.win} />
          <BriefingLine label="Pattern" text={result.briefing.pattern} />
          <BriefingLine label={result.proposals.length ? 'Try this' : 'Keep going'} text={result.briefing.advice} />
        </dl>
      ) : (
        <p className="mt-3 text-sm leading-relaxed text-white">{result.text}</p>
      )}
      {result.fallbackNote && <p className="mt-1.5 text-xs text-zinc-500">{result.fallbackNote}</p>}
      {result.choices?.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {result.choices.map((c) => (
            <button
              key={c.label}
              type="button"
              disabled={busy}
              onClick={() => onAsk(c.question)}
              className={`rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50 ${focusRing}`}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
      {result.proposals.length > 0 && (
        <ul className="mt-3 space-y-2">
          {result.proposals.map((p, i) => (
            <ActionCard key={i} uid={uid} proposal={p} rules={rules} readOnly={sample} />
          ))}
        </ul>
      )}
      <details className="mt-3 rounded-xl border border-white/5 bg-zinc-950/40 px-3 py-2">
        <summary className={`cursor-pointer text-xs text-zinc-400 ${focusRing}`}>What left this device</summary>
        {result.sentToCloud ? (
          <div className="mt-2 space-y-2 text-xs">
            <p className="text-zinc-400">
              Your question: <span className="text-zinc-200">“{result.sentToCloud.question}”</span>
            </p>
            {result.sentToCloud.results.map((r, i) => (
              <div key={i}>
                <p className="font-mono text-zinc-500">{r.tool}</p>
                <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-black/30 p-2 text-[11px] text-zinc-300">{JSON.stringify(r.result, null, 1)}</pre>
              </div>
            ))}
            <p className="text-zinc-500">Kept on this device: item names, dates and days{result.sentToCloud.results.some((r) => JSON.stringify(r.result).includes('"store"')) ? '' : ', store names'}.</p>
          </div>
        ) : (
          <p className="mt-2 text-xs text-emerald-300">Nothing. Your question and your data stayed on this computer.</p>
        )}
      </details>
    </div>
  );
}

function BriefingLine({ label, text }) {
  return (
    <div className="flex gap-2.5">
      <dt className="w-16 shrink-0 pt-0.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300/80">{label}</dt>
      <dd className="min-w-0 text-white">{text}</dd>
    </div>
  );
}

function ActionCard({ uid, proposal, rules, readOnly = false }) {
  const [state, setState] = useState('open'); // open | saving | applied | dismissed | failed
  const { title, detail } = describeProposal(proposal);
  if (state === 'dismissed') return null;
  const apply = async () => {
    setState('saving');
    try {
      await applyProposal(proposal, { uid, rules, writers: WRITERS });
      setState('applied');
    } catch (err) {
      console.warn('[agent] Apply failed', err);
      setState('failed');
    }
  };
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-400/20 bg-emerald-500/5 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-white">{title}</p>
        <p className="text-xs text-zinc-400">{detail}</p>
        {readOnly && <p className="mt-1 text-[11px] text-amber-200/80">Sample data: switch to your data to apply suggestions.</p>}
        {state === 'failed' && <p role="alert" className="mt-1 text-xs text-rose-300">Couldn’t apply that. Try again.</p>}
      </div>
      {state === 'applied' ? (
        <span className="text-xs font-medium text-emerald-300">Applied ✓</span>
      ) : (
        <div className="flex gap-2">
          <button type="button" onClick={apply} disabled={readOnly || state === 'saving'} className={`rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400 disabled:shadow-none ${focusRing}`}>
            Apply
          </button>
          <button type="button" onClick={() => setState('dismissed')} className={`rounded-lg border border-white/10 px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/5 ${focusRing}`}>
            Not now
          </button>
        </div>
      )}
    </li>
  );
}
