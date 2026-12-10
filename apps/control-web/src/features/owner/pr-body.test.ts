import { describe, expect, it } from 'vitest';
import { prBodies } from './pr-body.ts';

describe('the PR body store', () => {
  it('keeps one description per run, and an edit replaces it', () => {
    prBodies.getState().setPrBody('run-1', 'Title\n\nBody');
    prBodies.getState().setPrBody('run-1', 'Edited by the owner');
    prBodies.getState().setPrBody('run-2', 'Typed by hand');
    expect(prBodies.getState().prBody).toEqual({ 'run-1': 'Edited by the owner', 'run-2': 'Typed by hand' });
  });
});
