import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { build } from 'vite';
import { CONTENT_SECURITY_POLICY } from './csp.ts';

/**
 * H9: the hosted demo's bundle, built for real with placeholder env (never a real key or id). It must hold no demo SDK, no Firebase code, no web API key, and no
 * env value it does not use. It needs no env at all: the hosted demo has no sign-in and makes no Firebase or model calls.
 */
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PLACEHOLDER: Record<string, string> = {
  VITE_FIREBASE_API_KEY: 'placeholder-api-key', VITE_FIREBASE_AUTH_DOMAIN: 'placeholder.example.invalid', VITE_FIREBASE_PROJECT_ID: 'placeholder-project',
  VITE_FIREBASE_STORAGE_BUCKET: 'placeholder.example.invalid', VITE_FIREBASE_MESSAGING_SENDER_ID: '000000000000', VITE_FIREBASE_APP_ID: '1:000000000000:web:placeholder',
  // An env value the hosted demo does not use: it must not be inlined.
  VITE_AUTH_EMULATOR_URL: 'http://canary-unused.example.invalid',
};
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

async function buildWith(mode: 'hosted' | 'production', env: Record<string, string>): Promise<string> {
  const outDir = mkdtempSync(join(tmpdir(), 'selarikru-h9-'));
  dirs.push(outDir);
  const saved = { ...process.env };
  // Vitest runs with NODE_ENV=test, which Vite would read as a development build; the bundle is checked as the production build it is.
  Object.assign(process.env, { ...env, NODE_ENV: 'production' });
  try {
    await build({ root: ROOT, configFile: join(ROOT, 'vite.config.ts'), mode, logLevel: 'silent', build: { outDir, emptyOutDir: true } });
  } finally {
    for (const k of [...Object.keys(env), 'NODE_ENV']) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
  return outDir;
}
const files = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.(js|html)$/.test(e.name)).map((e) => join(e.parentPath, e.name));
const text = (dir: string): string => files(dir).map((f) => readFileSync(f, 'utf8')).join('\n');

describe('H9: the hosted demo bundle', () => {
  it('has demo data, and none of: the demo SDK, any Firebase code, a web API key, the live root, an unused env value', async () => {
    const all = text(await buildWith('hosted', PLACEHOLDER));
    // Demo data and the hosted root are in it.
    expect(all).toContain('healthy-parallel-work');
    expect(all).toContain('Run SelariKru on your computer');
    // The demo SDK (removed in V1) is not: none of its canned answers.
    expect(all).not.toContain('Demo brief: the task as written');
    expect(all).not.toContain('demo-proposal.ts');
    // No model runs in the browser, and the hosted demo has no sign-in: no Firebase SDK is bundled, for AI or for Auth.
    expect(all).not.toContain('firebasevertexai.googleapis.com');
    expect(all).not.toContain('identitytoolkit.googleapis.com');
    // No web API key literal (a redaction pattern for one is not a key).
    expect(all).not.toMatch(/AIza[0-9A-Za-z_-]{35}/);
    // No live root, no Auth Emulator, and no env value the build does not read.
    expect(all).not.toContain('connectAuthEmulator');
    expect(all).not.toContain('canary-unused.example.invalid');
    // H9 fix round 1 (H1): coding workers are off in the hosted demo: no Claude catalog or assignment is in its data.
    expect(all).not.toContain('claude-sonnet-5-5');
    expect(all).not.toMatch(/['"`]anthropic['"`]/);
  }, 240_000);

  it('carries the Content-Security-Policy in its page', async () => {
    const dir = await buildWith('hosted', PLACEHOLDER);
    expect(readFileSync(join(dir, 'index.html'), 'utf8')).toContain(`<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />`);
  }, 240_000);

  it('builds with no Firebase env; the real build fails without it', async () => {
    const empty = Object.fromEntries(Object.keys(PLACEHOLDER).map((k) => [k, '']));
    const all = text(await buildWith('hosted', { ...empty }));
    expect(all).toContain('Run SelariKru on your computer');
    await expect(buildWith('production', { ...empty })).rejects.toThrow(/VITE_FIREBASE_API_KEY/);
    await expect(buildWith('production', { ...PLACEHOLDER, VITE_FIREBASE_APP_ID: '' })).rejects.toThrow(/VITE_FIREBASE_APP_ID/);
  }, 240_000);

  it('the real build has no demo data and no hosted root', async () => {
    const all = text(await buildWith('production', PLACEHOLDER));
    expect(all).not.toContain('healthy-parallel-work');
    // The hosted root's local review of the guide's answer (features/onboarding/demo-api.ts) is not in it.
    expect(all).not.toContain('selarikru.hosted-cloud-calls');
    expect(all).not.toContain('Demo brief: the task as written');
    // V1 final review (M1): the real build, which once shipped firebase/ai and App Check, holds none of that code. It keeps Firebase Auth only.
    expect(all).not.toContain('firebasevertexai.googleapis.com');
    expect(all).not.toContain('content-firebaseappcheck.googleapis.com');
    // Firebase Auth itself carries "recaptcha" error codes, so the check is for the App Check providers and the reCAPTCHA script, not the word.
    expect(all).not.toContain('ReCaptchaV3Provider');
    expect(all).not.toContain('ReCaptchaEnterpriseProvider');
    expect(all).not.toContain('VITE_RECAPTCHA_SITE_KEY');
    expect(all).not.toContain('app-check-token');
    expect(all).not.toContain('initializeAppCheck');
    // (Package names are no use here: firebase/app lists every package name in its version registry.) These are the AI SDK's own entry points.
    expect(all).not.toContain('getGenerativeModel');
    expect(all).not.toContain('GoogleAIBackend');
    expect(all).not.toContain('VertexAIBackend');
    expect(all).not.toContain('getLimitedUseToken');
  }, 240_000);
});
