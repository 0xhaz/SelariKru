import { describe, expect, it } from 'vitest';
import { TOUR_FIXTURE, TOUR_STEPS, tourOffered, markTourOffered, tourStartHref } from './tour.ts';

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe('H9 item 4: the first-visit guided demo story', () => {
  it('V1: has four short steps, in the order of the story, each pointing at a real element on a real screen, with no AI in it', () => {
    expect(TOUR_STEPS.map((s) => s.title)).toEqual(['The team in the office', 'The plan, task by task', 'What waits on you', 'Evidence before a merge']);
    expect(TOUR_STEPS.map((s) => s.hash.replace(/\?.*$/, ''))).toEqual(['#/office', '#/pipeline', '#/actions', '#/evidence']);
    for (const s of TOUR_STEPS) {
      expect(s.hash).toMatch(/^#\//);
      expect(s.target.length).toBeGreaterThan(0);
      expect(s.body.length).toBeLessThan(400);
      expect(`${s.title} ${s.body}`).not.toMatch(/Gemini|Nano|cloud|on this device|offline|AI call/i);
    }
  });

  it('is offered once: dismissal is kept in localStorage, and a storage that throws only means it is offered again', () => {
    const s = memory();
    expect(tourOffered(s)).toBe(false);
    markTourOffered(s);
    expect(tourOffered(s)).toBe(true);
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(tourOffered(broken)).toBe(false);
    expect(() => markTourOffered(broken)).not.toThrow();
  });

  it('starts on the demo project that shows every route, keeping ?demo', () => {
    expect(TOUR_FIXTURE).toBe('feature-delivery');
    expect(tourStartHref('http://127.0.0.1:5174/?demo&fixture=human-wait#/team')).toBe('http://127.0.0.1:5174/?demo=&fixture=feature-delivery&tour=1#/office');
    expect(tourStartHref('https://selarikru.web.app/')).toBe('https://selarikru.web.app/?fixture=feature-delivery&tour=1#/office');
  });
});
