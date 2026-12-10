/**
 * H9 item 4: the first-visit guided demo story. Four short steps, each on a real screen of the demo data, pointing at the real element that shows it. Plain words;
 * it works the same under ?demo (dev) and in the hosted demo. Hand-rolled, with the app's own components: no tour library.
 */
export const TOUR_FIXTURE = 'feature-delivery';
const T = (local: string): string => `${TOUR_FIXTURE}.${local}`;

export interface TourStep {
  readonly title: string;
  readonly body: string;
  /** Where the step is shown. */
  readonly hash: string;
  /** What it points at: CSS selectors in order of preference (` || ` between them). */
  readonly target: string;
}

/** V1 (T1.2b): the tour shows the app with no AI in it. The device and cloud steps, the offline step and the PM step are gone with the hybrid. */
export const TOUR_STEPS: readonly TourStep[] = [
  {
    title: 'The team in the office',
    body: 'Each worker is a robot at its own desk, and the team panel lists them with the task each one holds. A desk is dimmed while its worker is on a break or not active.',
    hash: '#/office', target: '[data-testid="team-panel"] || [data-testid="team-panel-toggle"]',
  },
  {
    title: 'The plan, task by task',
    body: 'Pipeline lists every task of the run: its stage, who holds it, what is holding it, and its checks. Open a task to see why it waits and what happens next.',
    hash: `#/pipeline?task=${T('api')}`, target: `[data-testid="pipeline-row"][data-task-id="${T('api')}"]`,
  },
  {
    title: 'What waits on you',
    body: 'Action items holds everything that needs a person: approvals, and what workers ask. Nothing is decided until you choose, and each choice says what it changes first.',
    hash: '#/actions', target: '[data-testid="decisions-summary"] || [data-testid="decisions-empty"] || [data-testid="action-items"]',
  },
  {
    title: 'Evidence before a merge',
    body: 'PRs shows the run\'s candidate and the evidence for each acceptance criterion. Only checks recorded on that candidate count; nothing merges on a claim.',
    hash: '#/evidence', target: '[data-testid="evidence-coverage"] || [data-testid="candidate-sha"]',
  },
];

const KEY = 'selarikru.tour.offered';
type Store = Pick<Storage, 'getItem' | 'setItem'> | null;
const local = (): Store => (typeof localStorage === 'undefined' ? null : localStorage);

/** Whether the tour was offered (and put away) in this browser. Read in try/catch: blocked storage only means it is offered again. */
export function tourOffered(storage: Store = local()): boolean {
  try { return storage?.getItem(KEY) === '1'; } catch { return false; }
}

export function markTourOffered(storage: Store = local()): void {
  try { storage?.setItem(KEY, '1'); } catch { /* a convenience only */ }
}

/** The page that starts the tour: the tour's demo project, with the tour open, on the office. */
export function tourStartHref(href: string): string {
  const url = new URL(href);
  url.searchParams.set('fixture', TOUR_FIXTURE);
  url.searchParams.set('tour', '1');
  url.hash = '#/office';
  return url.toString();
}
