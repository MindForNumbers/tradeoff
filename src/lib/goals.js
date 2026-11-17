import {
    addDoc,
    collection,
    deleteDoc,
    doc,
    onSnapshot,
    orderBy,
    query,
    serverTimestamp,
  } from 'firebase/firestore';
  import { db } from './firebase';
  
  export const GOAL_TYPES = [
    { value: 'savings', label: 'Savings' },
    { value: 'trip', label: 'Trip' },
    { value: 'investment', label: 'Investment' },
  ];
  
  const goalsRef = (uid) => collection(db, 'users', uid, 'goals');
  
  /** Live-subscribe to a user's goals, newest first. Returns an unsubscribe fn. */
  export function subscribeToGoals(uid, onData, onError) {
    const q = query(goalsRef(uid), orderBy('createdAt', 'desc'));
    return onSnapshot(
      q,
      (snapshot) => {
        onData(
          snapshot.docs.map((d) => ({
            id: d.id,
            // 'estimate' fills pending serverTimestamps so new goals sort correctly instantly
            ...d.data({ serverTimestamps: 'estimate' }),
          }))
        );
      },
      onError
    );
  }
  
  export function createGoal(uid, { goalName, goalType, goalTarget, goalCurrent }) {
    return addDoc(goalsRef(uid), {
      goalName,
      goalType,
      goalTarget,
      goalCurrent,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  
  export function deleteGoal(uid, goalId) {
    return deleteDoc(doc(db, 'users', uid, 'goals', goalId));
  }