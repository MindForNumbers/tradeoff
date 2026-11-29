import { Timestamp, collection, doc, getDocs, onSnapshot, serverTimestamp, writeBatch } from 'firebase/firestore';
import { parseRules } from './coachRules.js';
import { db } from './firebase.js';
import { normalizeDecision } from './wrappedStats.js';
import { makeSampleData } from './sampleData.js';

/*
 * The sample data in Firestore, kept apart from the real data:
 *   users/{uid}/sampleDecisions/{id}, users/{uid}/sampleGoals/{id}, users/{uid}/sampleSettings/main
 * Created in one batch, removed in one batch, never updated. The extension never reads these, and
 * the dashboard shows them only in its Sample view (firestore.rules checks the shapes).
 */

const decisionsRef = (uid) => collection(db, 'users', uid, 'sampleDecisions');
const goalsRef = (uid) => collection(db, 'users', uid, 'sampleGoals');
const settingsRef = (uid) => doc(db, 'users', uid, 'sampleSettings', 'main');
const ts = (date) => Timestamp.fromDate(date);

/** Writes a fresh sample history (decisions, goals, rules, monthly savings). */
export async function createSample(uid, now = new Date()) {
  const data = makeSampleData(now);
  const batch = writeBatch(db);
  for (const { id, createdAt, revisitAfter, ...d } of data.decisions) {
    batch.set(doc(decisionsRef(uid), id), { ...d, sample: true, createdAt: ts(createdAt), ...(revisitAfter ? { revisitAfter: ts(revisitAfter) } : {}) });
  }
  for (const { id, ...g } of data.goals) {
    batch.set(doc(goalsRef(uid), id), { ...g, createdAt: ts(now), updatedAt: ts(now) });
  }
  batch.set(settingsRef(uid), { rules: data.rules, monthlySavings: data.monthlySavings, createdAt: serverTimestamp() });
  await batch.commit();
}

/** Removes all of it, in one batch. */
export async function removeSample(uid) {
  const [decisions, goals] = await Promise.all([getDocs(decisionsRef(uid)), getDocs(goalsRef(uid))]);
  const batch = writeBatch(db);
  for (const d of [...decisions.docs, ...goals.docs]) batch.delete(d.ref);
  batch.delete(settingsRef(uid));
  await batch.commit();
}

/**
 * Live sample data: onData({ exists, decisions (normalizeDecision records with id, goalName,
 * route), goals, rules, monthlySavings }). Returns an unsubscribe function.
 */
export function subscribeToSample(uid, onData, onError) {
  const state = { settings: undefined, decisions: undefined, goals: undefined };
  const emit = () => {
    if (state.settings === undefined || state.decisions === undefined || state.goals === undefined) return;
    onData({
      exists: state.settings !== null,
      decisions: state.decisions,
      goals: state.goals,
      rules: state.settings?.rules ?? [],
      monthlySavings: state.settings?.monthlySavings ?? null,
    });
  };
  const stops = [
    onSnapshot(
      settingsRef(uid),
      (snap) => {
        state.settings = snap.exists() ? { rules: parseRules(snap.get('rules')), monthlySavings: Number(snap.get('monthlySavings')) || null } : null;
        emit();
      },
      onError
    ),
    onSnapshot(
      decisionsRef(uid),
      (snap) => {
        state.decisions = snap.docs
          .map((d) => {
            const data = d.data();
            return { ...normalizeDecision({ ...data, createdAt: data.createdAt?.toDate?.() ?? null }), id: d.id, goalName: data.goalName ?? null, sample: true };
          })
          .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
        emit();
      },
      onError
    ),
    onSnapshot(
      goalsRef(uid),
      (snap) => {
        state.goals = snap.docs.map((d) => ({ id: d.id, ...d.data(), sample: true }));
        emit();
      },
      onError
    ),
  ];
  return () => stops.forEach((stop) => stop());
}
