import { describe, expect, it } from 'vitest';
import { prBodies } from './pr-body.ts';

describe('the PR body store', () => {
  it('keeps one description per run, and an edit keeps where it came from', () => {
    prBodies.getState().setPrBody('run-1', 'Title\n\nBody', { taskId: 't1', routeRecordId: 'r1' });
    prBodies.getState().setPrBody('run-1', 'Edited by the owner');
    prBodies.getState().setPrBody('run-2', 'Typed by hand');
    const s = prBodies.getState();
    expect(s.prBody).toEqual({ 'run-1': 'Edited by the owner', 'run-2': 'Typed by hand' });
    expect(s.prBodyFrom).toEqual({ 'run-1': { taskId: 't1', routeRecordId: 'r1' } });
  });
});
