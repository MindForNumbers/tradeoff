/*
 * Every checkout decision that doesn't reach Firestore is logged in the offscreen console
 * (chrome://extensions → TradeOff → Inspect views: offscreen.html), one line each:
 *   [TradeOff engine] decision lost (<where>): <why>
 * where: 'background' (its checks, or the tab's site), 'offscreen' (its checks, or signed out),
 * 'Firestore' (refused the write). A write Firestore hasn't answered within the timeout is
 * followed to the end: it's logged again as saved late, or as lost.
 * The lines carry no amounts, items, stores or goal names: only the reason, the choice and the
 * new document's id.
 */

export const LOG = '[TradeOff engine]';

/** "[TradeOff engine] decision lost (Firestore): refused (permission-denied)" */
export function lostDecisionLine(where, reason) {
  return `${LOG} decision lost (${where}): ${reason}`;
}

/** Logs one lost decision. `log` is console.warn unless given (tests pass their own). */
export function reportLostDecision(where, reason, { log = console.warn, detail } = {}) {
  const line = lostDecisionLine(where, reason);
  if (detail === undefined) log(line);
  else log(line, detail);
  return line;
}

/** A Firestore error's code (permission-denied, unavailable, ...), else its name: never its data. */
export function writeErrorCode(error) {
  const code = error?.code ?? error?.name ?? 'unknown error';
  return String(code).slice(0, 80);
}

/**
 * A decision write that hadn't answered within the timeout (still queued in this document): logs
 * how it ended. Resolves to { saved: true } or { saved: false, code }; never rejects.
 */
export function followQueuedWrite(pending, { id, decision }, { info = console.info, warn = console.warn } = {}) {
  return Promise.resolve(pending).then(
    () => {
      info(`${LOG} decision saved late (${decision}): Firestore answered after the timeout`, { id });
      return { saved: true, code: null };
    },
    (error) => {
      const code = writeErrorCode(error);
      reportLostDecision('Firestore', `refused after it was queued (${code})`, { log: warn, detail: { id } });
      return { saved: false, code };
    }
  );
}
