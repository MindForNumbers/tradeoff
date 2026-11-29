import { useState } from 'react';
import { useDashboard } from '../lib/dashboardContext';
import { card, focusRing, primaryButton, quietButton } from '../lib/format';
import { checklistState } from '../lib/onboarding';
import { saveOnboarding } from '../lib/userSettings';
import { Link } from './ui';

/** The extension's state, from the dashboard's ping: checking, missing, installed (signed in or not). */
export function ExtensionStatus({ extension, onRecheck }) {
  const { status, installed, signedIn, version, signInCheck } = extension;
  const name = `TradeOff${version ? ` ${version}` : ''}`;
  let tone = 'text-zinc-400';
  let text = 'Looking for the TradeOff extension…';
  if (status === 'done' && !installed) {
    tone = 'text-amber-200';
    text = 'The TradeOff extension isn’t installed in this browser (or it’s switched off).';
  } else if (installed && signedIn === null && signInCheck === 'checking') {
    tone = 'text-emerald-300';
    text = `${name} is installed. Checking sign-in…`;
  } else if (installed && signedIn === null) {
    tone = 'text-zinc-300';
    text = `${name} is installed. Its sign-in state didn’t come through: click the TradeOff icon to check.`;
  } else if (installed && signedIn === false) {
    tone = 'text-amber-200';
    text = `${name} is installed, but not signed in yet.`;
  } else if (installed) {
    tone = 'text-emerald-300';
    text = `${name} is installed and signed in.`;
  }
  return (
    <p role="status" className={`flex flex-wrap items-center gap-2 text-sm ${tone}`}>
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${installed && signedIn !== false ? 'bg-emerald-400' : status === 'checking' ? 'bg-zinc-500' : 'bg-amber-300'}`} />
      {text}
      {status === 'done' && signInCheck !== 'checking' && (
        <button type="button" onClick={onRecheck} className={`rounded text-xs text-zinc-400 underline decoration-dotted underline-offset-2 hover:text-zinc-200 ${focusRing}`}>
          Check again
        </button>
      )}
    </p>
  );
}

/** How to install the unpacked extension and sign it in. */
export function InstallSteps({ extension }) {
  const missing = !extension.installed;
  return (
    <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-zinc-300 marker:text-zinc-500">
      {missing && (
        <>
          <li>
            Get the extension folder (<code className="rounded bg-white/5 px-1 text-xs">extension-dist</code>) from the TradeOff project. It isn’t in the Chrome Web Store yet.
          </li>
          <li>
            Open <code className="rounded bg-white/5 px-1 text-xs">chrome://extensions</code>, turn on <strong className="font-medium text-white">Developer mode</strong>, click <strong className="font-medium text-white">Load unpacked</strong> and choose that folder.
          </li>
          <li>Pin TradeOff from the puzzle-piece menu so its icon stays in the toolbar.</li>
        </>
      )}
      <li>Click the TradeOff icon and choose <strong className="font-medium text-white">Sign in with Google</strong>, with the same account as this dashboard.</li>
      <li>
        Try it on the{' '}
        <a href="/demo-store/sponsored.html" target="_blank" rel="noopener" className={`rounded text-emerald-300 underline underline-offset-2 hover:text-emerald-200 ${focusRing}`}>
          demo store<span className="sr-only"> (opens in a new tab)</span>
        </a>
        : nothing is ever bought there.
      </li>
    </ol>
  );
}

/** Home's dismissible "Get started" checklist (your own data only). */
export function GetStarted({ onAsk }) {
  const d = useDashboard();
  const [open, setOpen] = useState(null);
  const state = checklistState({ goals: d.goals, extension: d.extension, realDecisions: d.realDecisionCount, asked: d.asked });
  const dismiss = () => saveOnboarding(d.uid, { checklistDismissed: true }).catch((err) => d.setSourceError('settings', err));
  return (
    <section aria-labelledby="get-started" className={`${card} p-5`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="get-started" className="text-base font-semibold text-white">
            Get started <span className="ml-1 text-sm font-normal text-zinc-500">{state.doneCount} of {state.items.length} done</span>
          </h2>
          <p className="text-sm text-zinc-400">{state.allDone ? 'You’re all set. TradeOff steps in at your next checkout.' : 'Four steps to see TradeOff at work.'}</p>
        </div>
        <button type="button" onClick={dismiss} className={`rounded-lg px-2.5 py-1.5 text-xs text-zinc-400 hover:bg-white/5 hover:text-zinc-200 ${focusRing}`}>
          {state.allDone ? 'Done' : 'Dismiss'}
        </button>
      </div>
      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {state.items.map((item) => (
          <li key={item.id} className={`rounded-2xl border px-4 py-3 ${item.done ? 'border-emerald-400/20 bg-emerald-500/5' : 'border-white/10 bg-zinc-950/40'}`}>
            <div className="flex items-start gap-3">
              <span aria-hidden="true" className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold ${item.done ? 'bg-emerald-400 text-zinc-950' : 'border border-white/20 text-transparent'}`}>
                ✓
              </span>
              <div className="min-w-0 flex-1">
                <p className={`text-sm font-medium ${item.done ? 'text-zinc-400 line-through decoration-zinc-600' : 'text-white'}`}>
                  {item.title}
                  <span className="sr-only">{item.done ? ' (done)' : ' (to do)'}</span>
                </p>
                <p className="text-xs text-zinc-500">{item.detail}</p>
                {!item.done && (
                  <div className="mt-2">
                    {item.id === 'extension' ? (
                      <button type="button" aria-expanded={open === 'extension'} onClick={() => setOpen(open === 'extension' ? null : 'extension')} className={`text-xs font-medium text-emerald-300 hover:text-emerald-200 ${focusRing}`}>
                        {open === 'extension' ? 'Hide the steps' : 'Show me how'}
                      </button>
                    ) : item.href ? (
                      <a href={item.href} target="_blank" rel="noopener" className={`text-xs font-medium text-emerald-300 hover:text-emerald-200 ${focusRing}`}>
                        Open the demo store ↗
                      </a>
                    ) : item.action === 'ask' ? (
                      <button type="button" onClick={onAsk} className={`text-xs font-medium text-emerald-300 hover:text-emerald-200 ${focusRing}`}>
                        Ask now
                      </button>
                    ) : (
                      <Link to={item.to} className={`text-xs font-medium text-emerald-300 hover:text-emerald-200 ${focusRing}`}>
                        Go
                      </Link>
                    )}
                  </div>
                )}
              </div>
            </div>
            {item.id === 'extension' && open === 'extension' && !item.done && (
              <div className="mt-3 border-t border-white/5 pt-3">
                <ExtensionStatus extension={d.extension} onRecheck={d.recheckExtension} />
                <InstallSteps extension={d.extension} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "Explore with sample data": for new users and judges. */
export function SampleOffer({ compact = false }) {
  const { sample, setView } = useDashboard();
  if (sample.loading) return null;
  if (sample.exists) {
    return (
      <button type="button" onClick={() => setView('sample')} className={compact ? `text-sm font-medium text-amber-200 hover:text-amber-100 ${focusRing}` : quietButton}>
        View the sample data
      </button>
    );
  }
  return (
    <div className={compact ? '' : 'flex flex-wrap items-center gap-3'}>
      <button type="button" onClick={sample.create} disabled={sample.busy} className={compact ? `text-sm font-medium text-amber-200 hover:text-amber-100 disabled:opacity-60 ${focusRing}` : primaryButton}>
        {sample.busy ? 'Creating sample data…' : 'Explore with sample data'}
      </button>
      {!compact && <p className="text-xs text-zinc-500">Made-up checkouts, goals and rules, labelled “Sample”, kept apart from yours. Remove them in one click.</p>}
      {sample.error && <p role="alert" className="text-xs text-rose-300">{sample.error}</p>}
    </div>
  );
}
