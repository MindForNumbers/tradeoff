import { createContext, useContext } from 'react';

/*
 * Everything the dashboard's pages read (components/DashboardData.jsx provides it):
 *   user, uid, now
 *   view 'real' | 'sample', isSample, setView, sample { exists, loading, busy, error, create, remove }
 *   goals, goalsLoading            the view's goals (sample goals in the Sample view)
 *   settings                       the view's settings { loading, rules, monthlySavings, checkin, agentCloudStores, tone }
 *   account                        the real users/{uid} settings (onboarding flags, tone)
 *   history { loading, items }     the view's decisions (newest 500 of yours, or all sample ones)
 *   realDecisionCount              how many real decisions the listener has (for onboarding)
 *   totals                         all-time { loading, source, heldBack, changedMind, wentAhead, bought, waitingForOrder }
 *   streak                         calm-day streak for the view
 *   errors, setSourceError
 *   extension { status: 'checking' | 'done', installed, signedIn, version }, recheckExtension
 *   asked, markAsked               the checklist's "ask a question" step
 */
export const DashboardContext = createContext(null);

export function useDashboard() {
  const value = useContext(DashboardContext);
  if (!value) throw new Error('useDashboard needs a DashboardProvider');
  return value;
}
