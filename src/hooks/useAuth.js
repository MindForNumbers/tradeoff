import { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../lib/firebase';

/**
 * Returns:
 *  - undefined → still resolving the persisted session
 *  - null      → signed out
 *  - User      → signed in
 */
export function useAuth() {
  const [user, setUser] = useState(undefined);

  useEffect(() => onAuthStateChanged(auth, (u) => setUser(u ?? null)), []);

  return user;
}