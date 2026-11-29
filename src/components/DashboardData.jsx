import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DashboardContext } from '../lib/dashboardContext';
import { watchExtension } from '../lib/extensionLink';
import { friendlyFirestoreError, logRawError } from '../lib/friendlyErrors';
import { subscribeToGoals } from '../lib/goals';
import { HISTORY_LIMIT, loadAllTimeTotals, subscribeToDecisions } from '../lib/intercepts';
import { hasAsked, rememberAsked } from '../lib/onboarding';
import { createSample, removeSample, subscribeToSample } from '../lib/sample';
import { totalsFromRecords } from '../lib/sampleData';
import { subscribeToSettings } from '../lib/userSettings';
import { setThemePreference } from '../lib/themeStore';
import { computeStreak } from '../lib/wrappedStats';
import { useNow } from '../lib/format';

const viewKey = (uid) => `tradeoff:view:${uid}`;
const TOTALS_DEBOUNCE_MS = 800;

/** Loads the signed-in user's data once, for every page (see lib/dashboardContext.js). */
export default function DashboardProvider({ user, children }) {
  const uid = user.uid;
  const now = useNow();
  const [errors, setErrors] = useState({});
  const setSourceError = useCallback((source, err) => {
    if (err) logRawError(source, err);
    setErrors((e) => {
      const message = err ? friendlyFirestoreError(err) : null;
      if ((e[source] ?? null) === message) return e;
      const next = { ...e };
      if (message) next[source] = message;
      else delete next[source];
      return next;
    });
  }, []);

  /* ----- your data ----- */
  const [goals, setGoals] = useState({ loading: true, items: [] });
  const [account, setAccount] = useState({ loading: true, monthlySavings: null, rules: [], agentCloudStores: false, checkin: null, tone: null, setupDone: false, checklistDismissed: false });
  const [history, setHistory] = useState({ loading: true, items: null });

  useEffect(
    () =>
      subscribeToDecisions(
        uid,
        (items) => {
          setHistory({ loading: false, items });
          setSourceError('decisions', null);
        },
        (err) => {
          setSourceError('decisions', err);
          setHistory({ loading: false, items: [] });
        }
      ),
    [uid, setSourceError]
  );
  useEffect(
    () =>
      subscribeToSettings(
        uid,
        (data) => {
          // The theme set on another device or in the extension popup wins over this device's copy.
          if (data.theme) setThemePreference(data.theme);
          setAccount({ loading: false, ...data });
          setSourceError('settings', null);
        },
        (err) => {
          setSourceError('settings', err);
          setAccount((s) => ({ ...s, loading: false }));
        }
      ),
    [uid, setSourceError]
  );
  useEffect(
    () =>
      subscribeToGoals(
        uid,
        (items) => {
          setGoals({ loading: false, items });
          setSourceError('goals', null);
        },
        (err) => {
          setSourceError('goals', err);
          setGoals((g) => ({ ...g, loading: false }));
        }
      ),
    [uid, setSourceError]
  );

  /* ----- all-time totals: Firestore aggregation (sum, count), refreshed when decisions change ----- */
  const [aggregate, setAggregate] = useState({ loading: true, value: null, failed: false });
  const lastItems = useRef(null);
  useEffect(() => {
    if (history.loading || history.items === lastItems.current) return undefined;
    lastItems.current = history.items;
    let live = true;
    const timer = setTimeout(() => {
      loadAllTimeTotals(uid, Date.now()).then(
        (value) => live && setAggregate({ loading: false, value, failed: false }),
        (err) => {
          logRawError(`all-time totals failed (${err?.code ?? 'error'}), showing the newest ${HISTORY_LIMIT} instead`, err); // e.g. an index is missing or still building
          if (live) setAggregate({ loading: false, value: null, failed: true });
        }
      );
    }, TOTALS_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [uid, history]);

  /* ----- sample data ----- */
  const [sample, setSample] = useState({ loading: true, exists: false, decisions: [], goals: [], rules: [], monthlySavings: null });
  const [sampleBusy, setSampleBusy] = useState(false);
  const [sampleError, setSampleError] = useState('');
  useEffect(
    () =>
      subscribeToSample(
        uid,
        (data) => setSample({ loading: false, ...data }),
        (err) => {
          setSourceError('sample', err);
          setSample((s) => ({ ...s, loading: false }));
        }
      ),
    [uid, setSourceError]
  );
  const [view, setViewState] = useState(() => {
    try {
      return localStorage.getItem(viewKey(uid)) === 'sample' ? 'sample' : 'real';
    } catch {
      return 'real';
    }
  });
  const setView = useCallback(
    (next) => {
      setViewState(next);
      try {
        localStorage.setItem(viewKey(uid), next);
      } catch {
        // storage blocked: this page only
      }
    },
    [uid]
  );
  const isSample = view === 'sample' && sample.exists;
  const create = useCallback(async () => {
    setSampleBusy(true);
    setSampleError('');
    try {
      await createSample(uid);
      setView('sample');
    } catch (err) {
      logRawError('create sample data', err);
      setSampleError('Couldn’t create the sample data. Try again.');
    } finally {
      setSampleBusy(false);
    }
  }, [uid, setView]);
  const remove = useCallback(async () => {
    setSampleBusy(true);
    setSampleError('');
    try {
      setView('real');
      await removeSample(uid);
    } catch (err) {
      logRawError('remove sample data', err);
      setSampleError('Couldn’t remove the sample data. Try again.');
    } finally {
      setSampleBusy(false);
    }
  }, [uid, setView]);

  /* ----- the extension (externally_connectable ping) ----- */
  const [extension, setExtension] = useState({ status: 'checking', installed: false, signedIn: null, version: null, signInCheck: 'checking' });
  const stopWatch = useRef(null);
  const recheckExtension = useCallback(() => {
    stopWatch.current?.();
    stopWatch.current = watchExtension(setExtension);
  }, []);
  useEffect(() => {
    recheckExtension();
    window.addEventListener('focus', recheckExtension); // after installing it or signing in, back on this tab
    return () => {
      window.removeEventListener('focus', recheckExtension);
      stopWatch.current?.();
    };
  }, [recheckExtension]);

  const [asked, setAsked] = useState(() => hasAsked(uid));
  const markAsked = useCallback(() => {
    rememberAsked(uid);
    setAsked(true);
  }, [uid]);

  /* ----- the view ----- */
  const value = useMemo(() => {
    const viewHistory = isSample ? { loading: false, items: sample.decisions } : history;
    const settings = isSample
      ? { loading: false, rules: sample.rules, monthlySavings: sample.monthlySavings, checkin: null, agentCloudStores: account.agentCloudStores, tone: account.tone }
      : account;
    let totals;
    if (isSample) totals = { loading: false, source: 'sample', ...totalsFromRecords(sample.decisions, now) };
    else if (aggregate.value) totals = { loading: false, source: 'all-time', ...aggregate.value };
    else if (aggregate.failed && history.items) totals = { loading: false, source: 'recent', ...totalsFromRecords(history.items, now) };
    else totals = { loading: true, source: 'all-time', ...totalsFromRecords([], now) };
    return {
      user,
      uid,
      now,
      view: isSample ? 'sample' : 'real',
      isSample,
      setView,
      sample: { ...sample, busy: sampleBusy, error: sampleError, create, remove },
      goals: isSample ? sample.goals : goals.items,
      goalsLoading: isSample ? false : goals.loading,
      settings,
      account,
      history: viewHistory,
      realDecisionCount: history.items?.length ?? 0,
      totals,
      streak: viewHistory.items ? computeStreak(viewHistory.items, new Date(now)) : null,
      errors,
      setSourceError,
      extension,
      recheckExtension,
      asked,
      markAsked,
    };
  }, [user, uid, now, isSample, setView, sample, sampleBusy, sampleError, create, remove, goals, account, history, aggregate, errors, setSourceError, extension, recheckExtension, asked, markAsked]);

  return <DashboardContext.Provider value={value}>{children}</DashboardContext.Provider>;
}
