import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { FirebaseHybridAssistantAdapter, createFirebaseSdk, type FetchRoute } from '@selarikru/inference-firebase-web';
import { app } from './firebase-app.ts';

// H9: the web config comes from the VITE_FIREBASE_* env variables (firebase-app.ts), never from the source.
export { app };

export const auth = getAuth(app);
// Auth Emulator in dev (pnpm dev:stack). Hosted builds go to Firebase Auth by the same code path.
export const usingAuthEmulator = import.meta.env.DEV;
if (usingAuthEmulator) {
  connectAuthEmulator(auth, (import.meta.env.VITE_AUTH_EMULATOR_URL as string | undefined) || 'http://127.0.0.1:9099', { disableWarnings: true });
}

/** App Check (reCAPTCHA Enterprise) is set up inside createFirebaseSdk; the debug provider exists only when import.meta.env.DEV. */
/**
 * `fetchRoute` reads a task's route fresh before every AI call that names a task: the live data source's `getTaskRoute` (LiveRoot wires it). With no source there is
 * none, and a call that names a task is blocked (`route_fetch_failed`); calls that name no task, such as onboarding drafts, are unaffected. V1: nothing calls this; step (d)
 * removes it.
 */
export function createAdapter(fetchRoute: FetchRoute = async () => { throw new Error('no task route source is wired'); }): FirebaseHybridAssistantAdapter {
  const siteKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY as string | undefined;
  // T1.2b: the offline queue and the AI calls board are gone; step (d) removes this adapter.
  return new FirebaseHybridAssistantAdapter({ sdk: createFirebaseSdk({ app, recaptchaSiteKey: siteKey || undefined }), fetchRoute, isOnline: () => typeof navigator === 'undefined' || navigator.onLine });
}

export const getOwnerToken = async (): Promise<string> => {
  const user = auth.currentUser;
  // Firebase's own code for this state, so callers read one vocabulary.
  if (!user) throw Object.assign(new Error('not signed in'), { code: 'auth/no-current-user' });
  return user.getIdToken();
};
