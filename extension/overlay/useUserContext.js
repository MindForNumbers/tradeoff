import { useCallback, useEffect, useState } from 'react';
import { MSG_AUTH_CHANGED, MSG_CONTEXT, MSG_SIGN_IN, MSG_SIGN_OUT, OFFSCREEN_PATH, parseContext } from '../src/messages.js';

/*
 * Sign-in state, unfinished goals and monthly savings, from the offscreen document
 * (via the background). Reloads when the offscreen document reports a sign-in or
 * sign-out, e.g. after the user finishes signing in on the hosted page.
 */

const LOG = '[TradeOff overlay]';
const SELECTED_GOAL_KEY = 'selectedGoalId'; // chrome.storage.local
const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH);

async function request(type) {
  const reply = await chrome.runtime.sendMessage({ type });
  if (reply === undefined) throw Object.assign(new Error('the background sent no reply'), { name: 'NoReply' });
  if (!reply.ok) throw Object.assign(new Error(reply.error?.message ?? 'no details'), { name: reply.error?.name ?? 'Error' });
  return reply.result;
}

/**
 * Returns { status, context, reload, signIn, signOut, signInPending, signInError }.
 *   status: 'loading' | 'signed-out' | 'ready' | 'error'
 */
export function useUserContext() {
  const [state, setState] = useState({ status: 'loading', context: null });
  const [version, setVersion] = useState(0); // bump to reload
  const [signInPending, setSignInPending] = useState(false);
  const [signInError, setSignInError] = useState('');

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    request(MSG_CONTEXT)
      .then((raw) => {
        const context = parseContext(raw);
        if (!context) throw new Error('Unexpected context reply');
        if (cancelled) return;
        if (context.signedIn) setSignInPending(false);
        setState({ status: context.signedIn ? 'ready' : 'signed-out', context });
      })
      .catch((err) => {
        console.warn(`${LOG} couldn't load goals (${err?.name}: ${err?.message})`);
        if (!cancelled) setState({ status: 'error', context: null });
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  // The offscreen document broadcasts after a sign-in or sign-out.
  useEffect(() => {
    function onMessage(message, sender) {
      if (sender.id !== chrome.runtime.id || sender.url !== offscreenUrl) return;
      if (message?.type === MSG_AUTH_CHANGED) reload();
    }
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [reload]);

  const signIn = useCallback(async () => {
    setSignInError('');
    setSignInPending(true);
    try {
      await request(MSG_SIGN_IN);
    } catch (err) {
      console.warn(`${LOG} couldn't open the sign-in window (${err?.message})`);
      setSignInPending(false);
      setSignInError("Couldn't open the sign-in window. Try again.");
    }
  }, []);

  const signOut = useCallback(async () => {
    try {
      await request(MSG_SIGN_OUT);
    } catch (err) {
      console.warn(`${LOG} sign-out failed (${err?.message})`);
    }
    reload();
  }, [reload]);

  return { ...state, reload, signIn, signOut, signInPending, signInError };
}

/** The goal to compare against: the remembered choice if it still exists, else the newest. */
export function useSelectedGoal(goals) {
  const [savedId, setSavedId] = useState(null);

  useEffect(() => {
    let cancelled = false;
    chrome.storage.local
      .get(SELECTED_GOAL_KEY)
      .then((stored) => {
        if (!cancelled && typeof stored[SELECTED_GOAL_KEY] === 'string') setSavedId(stored[SELECTED_GOAL_KEY]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const goal = goals?.find((g) => g.id === savedId) ?? goals?.[0] ?? null;

  const select = useCallback((id) => {
    setSavedId(id);
    chrome.storage.local.set({ [SELECTED_GOAL_KEY]: id }).catch(() => {});
  }, []);

  return [goal, select];
}
