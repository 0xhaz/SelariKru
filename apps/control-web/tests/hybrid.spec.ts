/**
 * H4: where each task's AI runs. The "Runs on" control on the Pipeline row and in the task drawers, the data lock, the run default, and the top bar's AI counts.
 * V1: no AI provider is connected, so a task's AI actions say so (the agent results, accepting their proposals and the office's in-flight marks return in V2).
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const T = (local: string) => `feature-delivery.${local}`;

async function open(page: Page, hash: string, extra: Record<string, unknown> = {}): Promise<void> {
  await page.addInitScript((s) => { (window as unknown as { __scenario: unknown }).__scenario = s; }, { spiedFixture: 'feature-delivery', ...extra });
  await page.goto(`/tests/harness/index.html${hash}`);
}

const row = (page: Page, id: string) => page.locator(`[data-testid="pipeline-row"][data-task-id="${id}"]`);
const runsOnIn = (page: Page, id: string) => row(page, id).getByTestId('runs-on');
const inspector = (page: Page) => page.getByTestId('task-inspector');
const commands = (page: Page) => page.evaluate(() => (window.__calls.commands as { method: string; command?: { command: string; args: Record<string, unknown>; expectedRevision: number } }[]).filter((c) => c.method === 'execute').map((c) => c.command!));

async function axe(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

test('switch a task to Local only from its Pipeline row: an owner write, then in force from the snapshot', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '#/pipeline');
  const control = runsOnIn(page, T('search'));
  await expect(control).toContainText('Local first · Run default');
  await expect(control).toContainText('No AI call yet');
  await control.getByLabel('Runs on').selectOption('ONLY_ON_DEVICE');
  await control.getByRole('button', { name: 'Save' }).click();
  await expect(control.getByTestId('runs-on-now')).toHaveText('Local only · Set on this task');
  await expect(control.getByTestId('runs-on-feedback')).toContainText('Saved: Local only');
  const sent = (await commands(page)).filter((c) => c.command === 'setting.set');
  expect(sent).toEqual([expect.objectContaining({ expectedRevision: 0, args: { projectId: 'demo-feature-delivery', key: T('search'), change: { scope: 'task', field: 'route_override', value: 'ONLY_ON_DEVICE' } } })]);
  // The inspector did not open: the control is not a click on the row.
  await expect(inspector(page)).toHaveCount(0);
  await expect(runsOnIn(page, T('web'))).toContainText('Fell back to cloud');
  await expect(runsOnIn(page, T('integrate'))).toContainText('Unknown');
});

test('the locked task shows the padlock and its reason, and offers no cloud route', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, `#/pipeline?task=${T('e2e')}`);
  const control = runsOnIn(page, T('e2e'));
  await expect(control.getByTestId('route-lock')).toHaveText('Restricted data stays on this device');
  for (const v of ['PREFER_ON_DEVICE', 'ONLY_IN_CLOUD', 'PREFER_IN_CLOUD']) await expect(control.locator(`option[value="${v}"]`)).toBeDisabled();
  await expect(control.locator('option[value="ONLY_ON_DEVICE"]')).toBeEnabled();
  await row(page, T('e2e')).getByRole('button', { name: 'End-to-end checks' }).click();
  const full = inspector(page).getByTestId('runs-on');
  await expect(full.getByTestId('route-lock')).toContainText('restricted data');
  await expect(full.getByTestId('runs-on-suggestion')).toContainText('Suggested: Local only.');
  // V1: no AI provider is connected, so no AI action is offered on the task.
  await expect(inspector(page).getByTestId('no-provider')).toHaveText('No AI provider connected. Settings › Providers.');
  await expect(inspector(page).getByTestId('agent-action')).toHaveCount(0);
  await axe(page);
});

test('the run default is set in Settings › Workflow, seeded from setup', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '#/settings?section=workflow');
  const panel = page.getByTestId('run-default');
  await expect(panel.getByTestId('run-default-origin')).toHaveText('Seeded from the choice made at setup.');
  await panel.getByRole('combobox').selectOption('PREFER_IN_CLOUD');
  await panel.getByRole('button', { name: 'Save' }).click();
  await expect(panel.getByTestId('run-default-origin')).toHaveText('Saved here.');
  await expect(panel).toContainText('Saved: new tasks run Cloud first.');
});

test('a cloud route forced onto the locked task is refused by the source, and the refusal is said in words', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '#/pipeline');
  const control = runsOnIn(page, T('e2e'));
  const select = control.getByLabel('Runs on');
  await expect(select).toHaveAccessibleDescription(/Local only: Gemini Nano on this device\. Never the cloud/);
  // Past the disabled option, as a stale or tampered page could: the source still refuses.
  await select.evaluate((el: HTMLSelectElement) => { for (const o of el.options) o.disabled = false; });
  await select.selectOption('ONLY_IN_CLOUD');
  await control.getByRole('button', { name: 'Save' }).click();
  await expect(control.getByTestId('runs-on-feedback')).toHaveText(/restricted data, so its AI steps stay on this device/);
  await expect(control.getByTestId('runs-on-now')).toHaveText('Local only · Locked by restricted data');
  const sent = (await commands(page)).filter((c) => c.command === 'setting.set');
  expect(sent).toHaveLength(1);
});

test('H7: the top bar counts the run\'s AI calls from route records only, and the activity feed explains the latest fallback', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '#/pipeline');
  const counter = page.getByTestId('ai-counter');
  const before = (await counter.textContent())!;
  expect(before).toMatch(/^AI · last call per task: \d+ device · \d+ cloud · \d+ fell back/);
  expect(before).toContain('1 fell back');
  // The fallback banner: one plain line with its task and its reason.
  await page.goto(`/tests/harness/index.html#/office`);
  const banner = page.getByTestId('activity-fallback');
  await expect(banner).toContainText('Fell back to cloud');
  await expect(banner).toContainText('Feedback list UI');
  await expect(banner).toContainText('The device model was not ready, so the cloud answered, which this route allows.');
});
test('H7 fix M4: on a phone the run\'s AI counts head the Boards menu, and the header stays at two rows', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '#/office');
  await expect(page.getByTestId('ai-counter')).toBeHidden();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: /^Boards/ }).click();
  await expect(page.getByTestId('menu-ai-counts')).toHaveText(/^AI · last call per task: \d+ device · \d+ cloud · \d+ fell back/);
  // Round 2: the menu is fully on screen and on top: nothing covers it, and the nav's sideways scroll does not clip it.
  const counts = page.getByTestId('menu-ai-counts');
  const pipeline = page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Pipeline' });
  await expect(counts).toBeInViewport({ ratio: 1 });
  await expect(pipeline).toBeInViewport({ ratio: 1 });
  for (const target of [counts, pipeline, counts.locator('xpath=..')]) expect(await onTop(target)).toBe(true);
  await pipeline.click();
  await expect(page.getByRole('heading', { name: 'Pipeline', level: 1 })).toBeVisible();
});

/** True when the element is the one hit at its own centre (or holds it): it is on screen and on top. */
async function onTop(target: import('@playwright/test').Locator): Promise<boolean> {
  return target.evaluate((el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return hit !== null && (el === hit || el.contains(hit)); });
}

test('round 2: every top-bar menu is fully on screen and on top at 390 px and at desktop width', async ({ page }) => {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await open(page, '#/office');
    const nav = page.getByRole('navigation', { name: 'Primary' });
    // Round 3: each control is scrolled into view in the sideways nav first, then it and what it opens must be on screen and on top.
    const reach = async (control: import('@playwright/test').Locator, what: string): Promise<void> => {
      await control.scrollIntoViewIfNeeded();
      await expect(control, what).toBeInViewport({ ratio: 1 });
      expect(await onTop(control), `${what} at ${width}`).toBe(true);
    };
    const boards = nav.getByRole('button', { name: /^Boards/ });
    await reach(boards, 'Boards');
    await boards.click();
    await reach(nav.getByRole('link', { name: 'Benchmark' }), 'Boards › Benchmark');
    // The open menu's both edges stay inside the 8 px gutter.
    const edges = await nav.getByRole('link', { name: 'Benchmark' }).evaluate((el) => { const r = el.closest('ul')!.getBoundingClientRect(); return { left: r.left, right: r.right, width: window.innerWidth }; });
    expect(edges.left, `menu left at ${width}`).toBeGreaterThanOrEqual(8);
    expect(edges.right, `menu right at ${width}`).toBeLessThanOrEqual(edges.width - 8);
    await page.keyboard.press('Escape');
    const terminal = nav.getByRole('button', { name: 'Terminal' });
    await reach(terminal, 'Terminal');
    await terminal.click();
    await reach(nav.getByRole('link', { name: /terminal$/ }).first(), 'Terminal › first worker');
    await page.keyboard.press('Escape');
    await reach(nav.getByRole('link', { name: 'Settings', exact: true }), 'Settings');
    await reach(nav.getByTestId('action-items'), 'Action items');
  }
});
