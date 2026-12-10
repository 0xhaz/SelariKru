import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { app } from './firebase-app.ts';

// H9: the web config comes from the VITE_FIREBASE_* env variables (firebase-app.ts), never from the source. V1: Firebase is used for Auth only; no AI runs in
// the browser.
export { app };

export const auth = getAuth(app);
// Auth Emulator in dev (pnpm dev:stack). Hosted builds go to Firebase Auth by the same code path.
export const usingAuthEmulator = import.meta.env.DEV;
if (usingAuthEmulator) {
  connectAuthEmulator(auth, (import.meta.env.VITE_AUTH_EMULATOR_URL as string | undefined) || 'http://127.0.0.1:9099', { disableWarnings: true });
}

export const getOwnerToken = async (): Promise<string> => {
  const user = auth.currentUser;
  // Firebase's own code for this state, so callers read one vocabulary.
  if (!user) throw Object.assign(new Error('not signed in'), { code: 'auth/no-current-user' });
  return user.getIdToken();
};
