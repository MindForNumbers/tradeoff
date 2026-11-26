import { useCallback, useEffect, useState } from 'react';
import {
  MSG_AUTH_CHANGED,
  MSG_DISABLE_SITE,
  MSG_PAUSE_SITE,
  MSG_SET_TONE,
  MSG_SIGN_IN,
  MSG_SIGN_OUT,
  MSG_STATUS,
  OFFSCREEN_PATH,
  parseStatus,
} from '../src/messages.js';

/*
 * The popup's data: tradeoff:status from the background (sign-in, engine, saves, tone,
 * and the active tab's site), plus the actions. Errors are logged here and turned into
 * friendly copy by the popup; no raw error text reaches the UI.
 */

const LOG = '[TradeOff popup]';
const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH);

async function request(message) {
  const reply = await chrome.runtime.sendMessage(message);
  if (reply === undefined) throw Object.assign(new Error('the background sent no reply'), { name: 'NoReply' });
  if (!reply.ok) throw Object.assign(new Error(reply.error?.message ?? 'no details'), { name: reply.error?.name ?? 'Error' });
  return reply.result;
}

/** navigator.onLine, kept current. */
export function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

/**
 * Returns { status: 'loading' | 'ready' | 'error', data, reload, setTone, setPaused, signIn, signOut,
 *           toneState, pauseState, signInState }.
 * data is parseStatus()'s shape. *State: { pending: boolean, failed: boolean }.
 */
export function usePopupStatus() {
  const [state, setState] = useState({ status: 'loading', data: null });
  const [version, setVersion] = useState(0);
  const [toneState, setToneState] = useState({ pending: false, failed: false });
  const [pauseState, setPauseState] = useState({ pending: false, failed: false });
  const [signInState, setSignInState] = useState({ pending: false, failed: false });
  const [siteState, setSiteState] = useState({ pending: false, failed: false, denied: false });

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    request({ type: MSG_STATUS })
      .then((raw) => {
        const data = parseStatus(raw);
        if (!data) throw new Error('Unexpected status reply');
        if (!cancelled) setState({ status: 'ready', data });
      })
      .catch((err) => {
        console.warn(`${LOG} couldn't load the status (${err?.name}: ${err?.message})`);
        if (!cancelled) setState((s) => (s.data ? s : { status: 'error', data: null }));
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

  const patch = useCallback((fn) => setState((s) => (s.data ? { ...s, data: fn(s.data) } : s)), []);

  const setTone = useCallback(
    async (tone) => {
      setToneState({ pending: true, failed: false });
      let previous = null;
      patch((d) => {
        previous = d.account?.tone ?? null;
        return { ...d, account: { ...d.account, tone } };
      });
      try {
        await request({ type: MSG_SET_TONE, tone });
        setToneState({ pending: false, failed: false });
      } catch (err) {
        console.warn(`${LOG} couldn't save the tone (${err?.message})`);
        patch((d) => ({ ...d, account: { ...d.account, tone: previous } }));
        setToneState({ pending: false, failed: true });
      }
    },
    [patch]
  );

  const setPaused = useCallback(
    async (paused) => {
      setPauseState({ pending: true, failed: false });
      patch((d) => ({ ...d, site: { ...d.site, paused } }));
      try {
        await request({ type: MSG_PAUSE_SITE, paused });
        setPauseState({ pending: false, failed: false });
      } catch (err) {
        console.warn(`${LOG} couldn't change the pause setting (${err?.message})`);
        patch((d) => ({ ...d, site: { ...d.site, paused: !paused } }));
        setPauseState({ pending: false, failed: true });
      }
    },
    [patch]
  );

  const signIn = useCallback(async () => {
    setSignInState({ pending: true, failed: false });
    try {
      await request({ type: MSG_SIGN_IN }); // the sign-in window takes focus, which closes the popup
    } catch (err) {
      console.warn(`${LOG} couldn't open the sign-in window (${err?.message})`);
      setSignInState({ pending: false, failed: true });
    }
  }, []);

  const signOut = useCallback(async () => {
    try {
      await request({ type: MSG_SIGN_OUT });
    } catch (err) {
      console.warn(`${LOG} sign-out failed (${err?.message})`);
    }
    reload();
  }, [reload]);

  /**
   * "Enable TradeOff on this site": asks Chrome for this one origin. Must run straight from the
   * click (Chrome only shows the prompt for a user gesture), so nothing is awaited before it.
   * The background registers the content script when the permission is added.
   */
  const enableSite = useCallback(
    (origin) => {
      setSiteState({ pending: true, failed: false, denied: false });
      let request;
      try {
        request = chrome.permissions.request({ origins: [`${origin}/*`] });
      } catch (err) {
        console.warn(`${LOG} couldn't ask for this site (${err?.message})`);
        setSiteState({ pending: false, failed: true, denied: false });
        return;
      }
      request
        .then((granted) => {
          setSiteState({ pending: false, failed: false, denied: !granted });
          if (granted) setTimeout(reload, 400); // after the background registered the script
        })
        .catch((err) => {
          console.warn(`${LOG} couldn't ask for this site (${err?.message})`);
          setSiteState({ pending: false, failed: true, denied: false });
        });
    },
    [reload]
  );

  /** Turns TradeOff off on a site the user enabled (removes its permission too). */
  const disableSite = useCallback(
    async (host) => {
      setSiteState({ pending: true, failed: false, denied: false });
      try {
        await request({ type: MSG_DISABLE_SITE, host });
        setSiteState({ pending: false, failed: false, denied: false });
      } catch (err) {
        console.warn(`${LOG} couldn't turn TradeOff off on ${host} (${err?.message})`);
        setSiteState({ pending: false, failed: true, denied: false });
      }
      reload();
    },
    [reload]
  );

  return {
    ...state,
    reload,
    setTone,
    setPaused,
    signIn,
    signOut,
    enableSite,
    disableSite,
    toneState,
    pauseState,
    signInState,
    siteState,
  };
}
