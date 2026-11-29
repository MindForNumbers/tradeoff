import { Suspense, lazy } from 'react';
import { PageHeader, Spinner } from '../components/ui';
import { useDashboard } from '../lib/dashboardContext';
import { card } from '../lib/format';
import { PRIVACY_COPY } from '../lib/privacyCopy';
import { useTitle } from '../lib/router';

const EngineLab = lazy(() => import('../components/EngineLab'));

const STEPS = [
  { title: 'You reach a checkout', text: 'The extension reads the cart total on the page and pauses the place-order button. It never clicks, submits or buys anything.' },
  { title: 'The numbers are worked out in code', text: 'How many days the purchase delays your goal and what share of what’s left it takes: plain maths, no AI.' },
  { title: 'An AI writes one sentence', text: 'Gemini Nano on this device first, with everything, impulse signals included. Without it, a Firebase AI Logic template in the cloud, with only the numbers and the goal’s name. The sentence is checked against the numbers.' },
  { title: 'You choose', text: 'Wait 24 hours is always available. Buy anyway may wait a few seconds when the impulse score is high or one of your rules applies.' },
];

export default function HowItWorks() {
  useTitle('How it works');
  const d = useDashboard();
  return (
    <div className="space-y-6">
      <PageHeader title="How it works" subtitle="Hybrid AI: private on your device first, the cloud only as a fallback, and the maths always in code." />

      <section aria-labelledby="hiw-steps" className={`${card} p-5 sm:p-6`}>
        <h2 id="hiw-steps" className="text-base font-semibold text-white">
          At a checkout
        </h2>
        <ol className="mt-4 grid gap-3 md:grid-cols-2">
          {STEPS.map((s, i) => (
            <li key={s.title} className="rounded-2xl border border-white/10 bg-zinc-950/40 p-4">
              <p className="flex items-center gap-2 text-sm font-semibold text-white">
                <span aria-hidden="true" className="grid h-6 w-6 place-items-center rounded-full bg-emerald-500/15 text-xs text-emerald-300">
                  {i + 1}
                </span>
                {s.title}
              </p>
              <p className="mt-1.5 text-sm text-zinc-400">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="hiw-privacy" className="grid gap-3 md:grid-cols-3">
        <h2 id="hiw-privacy" className="sr-only">
          Your data
        </h2>
        <div className="rounded-2xl border border-emerald-400/20 bg-emerald-500/5 p-4">
          <p className="text-sm font-semibold text-emerald-200">Never leaves this device</p>
          <p className="mt-1 text-sm text-zinc-300">{PRIVACY_COPY.neverLeaves}</p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-zinc-900/60 p-4">
          <p className="text-sm font-semibold text-white">Saved to your account</p>
          <p className="mt-1 text-sm text-zinc-300">{PRIVACY_COPY.saved}</p>
        </div>
        <div className="rounded-2xl border border-sky-400/20 bg-sky-500/5 p-4">
          <p className="text-sm font-semibold text-sky-200">Sent to the cloud, only as a fallback</p>
          <p className="mt-1 text-sm text-zinc-300">
            The reality check: the cart total, the goal’s name, what it still needs, days delayed and the share of what’s left. Wrapped, the Coach and Ask TradeOff: totals, counts and labels (store names only if you allow it). Every overlay and answer shows what was sent.
          </p>
        </div>
      </section>

      <section aria-labelledby="hiw-firebase" className={`${card} p-5 sm:p-6`}>
        <h2 id="hiw-firebase" className="text-base font-semibold text-white">
          Built on Firebase
        </h2>
        <ul className="mt-3 grid gap-x-6 gap-y-2 text-sm text-zinc-400 sm:grid-cols-2">
          <li><span className="text-zinc-200">AI Logic:</span> Gemini Nano on the device, Server Prompt Templates and function calling in the cloud.</li>
          <li><span className="text-zinc-200">Remote Config:</span> template versions, tone, the on-device switch and the pause timings (see the Engine Lab below).</li>
          <li><span className="text-zinc-200">App Check:</span> reCAPTCHA Enterprise here, so only this site can call the cloud AI.</li>
          <li><span className="text-zinc-200">Auth and Firestore:</span> your goals, rules and decisions, checked by security rules.</li>
          <li><span className="text-zinc-200">Hosting:</span> this dashboard, the demo store and the extension’s sign-in page.</li>
          <li><span className="text-zinc-200">Performance Monitoring:</span> how long each route takes.</li>
        </ul>
      </section>

      <Suspense
        fallback={
          <div role="status" className={`${card} flex h-40 items-center justify-center gap-2 text-sm text-zinc-500`}>
            <Spinner className="h-4 w-4" />
            Loading the Engine Lab…
          </div>
        }
      >
        <EngineLab goals={d.goals} loading={d.goalsLoading} savedMonthlySavings={d.settings.monthlySavings} />
      </Suspense>
    </div>
  );
}
