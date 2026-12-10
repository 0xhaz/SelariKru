import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from './api.ts';

type Seen = { url: string; init: RequestInit };

function stubFetch(status: number, body: unknown): Seen[] {
  const seen: Seen[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return new Response(body === undefined ? 'not json' : JSON.stringify(body), { status, statusText: status === 409 ? 'Conflict' : 'Error' });
  }));
  return seen;
}

afterEach(() => { vi.unstubAllGlobals(); });

const client = () => createApiClient({ baseUrl: 'http://api.test/', getToken: async () => 'owner-token-1' });

describe('createApiClient', () => {
  it('sends the owner bearer token and the expected revision, and returns the server body on 2xx', async () => {
    const seen = stubFetch(201, { planRevision: 8, taskIds: ['prop-1'] });
    const r = await client().createPlanRevision({ runId: 'run 1', expectedRevision: 7, idempotencyKey: 'k-1', tasks: [{ taskId: 'prop-1', title: 'Build FB-01', requirementIds: ['FB-01'] }] });
    expect(r).toEqual({ ok: true, value: { planRevision: 8, taskIds: ['prop-1'] } });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe('http://api.test/v1/runs/run%201/plan-revisions');
    expect(seen[0]!.init.method).toBe('POST');
    expect((seen[0]!.init.headers as Record<string, string>)['authorization']).toBe('Bearer owner-token-1');
    expect(JSON.parse(seen[0]!.init.body as string)).toMatchObject({ expectedRevision: 7, idempotencyKey: 'k-1' });
  });

  it('a non-2xx response is an error result with the server\'s code and message', async () => {
    stubFetch(409, { error: { code: 'stale_revision', message: 'The plan moved on.' } });
    const r = await client().reviewProposal({ runId: 'run-1', envelope: { operation: 'draftTaskPlan', status: 'ok', data: { tasks: [] } } } as never);
    expect(r).toEqual({ ok: false, status: 409, code: 'stale_revision', message: 'The plan moved on.', details: undefined });
  });

  it('a non-2xx response with no error body falls back to internal_error and the status text', async () => {
    stubFetch(500, undefined);
    const r = await client().createPlanRevision({ runId: 'run-1', expectedRevision: 1, idempotencyKey: 'k', tasks: [] });
    expect(r).toMatchObject({ ok: false, status: 500, code: 'internal_error', message: 'Error' });
  });

  it('a failed request is a network_error result, not a throw', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const r = await client().reviewProposal({ runId: 'run-1', envelope: { operation: 'draftTaskPlan', status: 'ok', data: null } } as never);
    expect(r).toEqual({ ok: false, status: 0, code: 'network_error', message: 'network error' });
  });
});
