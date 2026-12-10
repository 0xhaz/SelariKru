import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTENT_SECURITY_POLICY } from './csp.ts';
import { FIREBASE_ENV_NAMES, firebaseConfigFromEnv, hostedEnvGuard, missingBuildEnv } from './hosted.ts';
import { trackedKeyFiles } from './repo-keys.ts';

/** Placeholders only: no real key or id is ever used in a test. */
const PLACEHOLDER: Record<string, string> = {
  VITE_FIREBASE_API_KEY: 'placeholder-api-key',
  VITE_FIREBASE_AUTH_DOMAIN: 'placeholder.example.invalid',
  VITE_FIREBASE_PROJECT_ID: 'placeholder-project',
  VITE_FIREBASE_STORAGE_BUCKET: 'placeholder.example.invalid',
  VITE_FIREBASE_MESSAGING_SENDER_ID: '000000000000',
  VITE_FIREBASE_APP_ID: '1:000000000000:web:placeholder',
};

describe('H9: the Firebase web config comes from VITE_FIREBASE_* env variables', () => {
  it('names every field, and builds the config from them', () => {
    expect(FIREBASE_ENV_NAMES).toEqual(['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_PROJECT_ID', 'VITE_FIREBASE_STORAGE_BUCKET', 'VITE_FIREBASE_MESSAGING_SENDER_ID', 'VITE_FIREBASE_APP_ID']);
    expect(firebaseConfigFromEnv(PLACEHOLDER)).toEqual({ apiKey: 'placeholder-api-key', authDomain: 'placeholder.example.invalid', projectId: 'placeholder-project', storageBucket: 'placeholder.example.invalid', messagingSenderId: '000000000000', appId: '1:000000000000:web:placeholder' });
  });

  it('is null when any of them is missing or blank', () => {
    expect(firebaseConfigFromEnv({ ...PLACEHOLDER, VITE_FIREBASE_APP_ID: ' ' })).toBeNull();
    expect(firebaseConfigFromEnv({})).toBeNull();
  });

  it('every name is listed in .env.example, with no value', () => {
    const example = readFileSync(new URL('../../../../.env.example', import.meta.url), 'utf8');
    for (const name of FIREBASE_ENV_NAMES) expect(example).toMatch(new RegExp(`^${name}=$`, 'm'));
  });

  it('H9 fix round 1 (H3): no tracked file in the repository holds a web API key literal (the spike reads its config from env too)', () => {
    const root = new URL('../../../../', import.meta.url).pathname;
    expect(trackedKeyFiles((args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }))).toEqual([]);
  });

  it('H9 fix round 2: only git grep\'s "no match" (exit status 1) counts as no hits; any other failure fails the check', () => {
    const fail = (status: number) => () => { throw Object.assign(new Error(`git exited ${status}`), { status }); };
    expect(trackedKeyFiles(fail(1))).toEqual([]);
    expect(() => trackedKeyFiles(fail(2))).toThrow(/git exited 2/);
    expect(() => trackedKeyFiles(() => { throw new Error('spawn git ENOENT'); })).toThrow(/ENOENT/);
    expect(trackedKeyFiles(() => 'a.ts\nb.ts\n')).toEqual(['a.ts', 'b.ts']);
  });

  it('the source holds no web API key literal', () => {
    for (const file of ['../firebase.ts', '../firebase-app.ts']) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8')).not.toMatch(/AIza[0-9A-Za-z_-]{10,}/);
    }
  });
});

describe('H9: the hosted build fails loudly without its env', () => {
  it('every production build needs every Firebase variable, and nothing else', () => {
    expect(missingBuildEnv(PLACEHOLDER)).toEqual([]);
    expect(missingBuildEnv({ ...PLACEHOLDER, VITE_FIREBASE_API_KEY: undefined as never })).toEqual(['VITE_FIREBASE_API_KEY']);
    expect(missingBuildEnv({})).toEqual([...FIREBASE_ENV_NAMES]);
  });

  it('the guard plugin throws at build start with the missing names, and only on a build', () => {
    const plugin = hostedEnvGuard({ VITE_FIREBASE_PROJECT_ID: 'placeholder-project' }, { hosted: true });
    expect(plugin.apply).toBe('build');
    expect(() => (plugin.buildStart as () => void)()).toThrow(/hosted demo build needs VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_STORAGE_BUCKET/);
    expect(() => (hostedEnvGuard(PLACEHOLDER, { hosted: true }).buildStart as () => void)()).not.toThrow();
  });
});

describe('H9: Firebase Hosting config (hosting only, never deployed from here)', () => {
  const json = JSON.parse(readFileSync(new URL('../../../../firebase.json', import.meta.url), 'utf8')) as { hosting: { public: string; rewrites: unknown[]; headers: { source?: string; regex?: string; headers: { key: string; value: string }[] }[] } } & Record<string, unknown>;
  const rc = JSON.parse(readFileSync(new URL('../../../../.firebaserc', import.meta.url), 'utf8')) as { projects: { default: string } };
  // As Hosting matches a header rule: a glob `source` (extglob, as node:path matchesGlob reads it) or an RE2 `regex`.
  const headersFor = (path: string): Record<string, string> => Object.fromEntries(json.hosting.headers.filter((h) => (h.source !== undefined && matchesGlob(path, h.source)) || (h.regex !== undefined && new RegExp(h.regex).test(path))).flatMap((h) => h.headers).map((h) => [h.key, h.value]));

  it('is hosting only, serving the hosted build as a single-page app, for project selarikru', () => {
    expect(Object.keys(json)).toEqual(['hosting']);
    expect(json.hosting.public).toBe('apps/control-web/dist-hosted');
    expect(json.hosting.rewrites).toEqual([{ source: '**', destination: '/index.html' }]);
    expect(rc.projects.default).toBe('selarikru');
  });

  it('builds the hosted demo and runs the pre-deploy check before every deploy, so a failed check uploads nothing', () => {
    expect((json.hosting as unknown as { predeploy: string[] }).predeploy).toEqual(['pnpm --filter @selarikru/control-web build:hosted', 'node tools/deploy/check-hosted.mjs']);
  });

  it('sends the security headers on every response, with a CSP that is the page\'s meta CSP plus, for now, only the two old script origins', () => {
    const all = headersFor('**');
    // V1: the page's meta CSP allows scripts from this origin only. firebase.json still lists the two script origins App Check used; a browser enforces both
    // policies, so the page's stricter one holds. Exactly those two are tolerated: any other origin, or 'unsafe-inline', fails here.
    // T1.6 removes them from firebase.json and tightens this back to toBe(CONTENT_SECURITY_POLICY).
    const OLD_SCRIPT_ORIGINS = ' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/';
    const tolerated = [CONTENT_SECURITY_POLICY, CONTENT_SECURITY_POLICY.replace("script-src 'self'", `script-src 'self'${OLD_SCRIPT_ORIGINS}`)];
    expect(tolerated).toContain(all['Content-Security-Policy']);
    // The pin is exact: one more origin, or 'unsafe-inline', is not tolerated.
    for (const extra of [" https://evil.example", " 'unsafe-inline'"]) expect(tolerated).not.toContain(all['Content-Security-Policy']!.replace("script-src 'self'", `script-src 'self'${extra}`));
    expect(all['X-Content-Type-Options']).toBe('nosniff');
    expect(all['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    // Allows nothing extra: every powerful feature is off.
    expect(all['Permissions-Policy']).toMatch(/camera=\(\)/);
    expect(all['Permissions-Policy']).toMatch(/microphone=\(\)/);
    expect(all['Permissions-Policy']).toMatch(/geolocation=\(\)/);
    expect(all['Permissions-Policy']).not.toMatch(/=\(self|=\*/);
  });

  it('caches hashed assets for a long time and never caches index.html, whichever path served it (the SPA rewrite)', () => {
    expect(headersFor('/assets/index-abc123.js')['Cache-Control']).toBe('public, max-age=31536000, immutable');
    for (const path of ['/', '/index.html', '/anything', '/a/b']) expect(headersFor(path)['Cache-Control']).toBe('no-cache');
    // The Hosting emulator showed its matcher does not match `/` with `**/!(*.*)`: the root has its own rule.
    expect(json.hosting.headers.find((h) => h.source === '/')?.headers).toEqual([{ key: 'Cache-Control', value: 'no-cache' }]);
  });

  it('H9 fix round 1 (H2): Hosting reads regex rules as RE2, which has no lookaround: none is used', () => {
    for (const h of json.hosting.headers) if (h.regex !== undefined) expect(h.regex).not.toMatch(/\(\?[=!<]/);
    expect(JSON.stringify(json)).not.toMatch(/\(\?[=!]/);
  });
});
