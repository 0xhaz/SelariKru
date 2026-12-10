/**
 * The Assistant with no AI provider connected (V1). The canned demo output calls no model, so it stays: the request form offers it alone, marked Demo data and
 * never evidence. Drafts from a model (and so the review and handoff to the workflow, which refuse demo data) return with a provider in V2.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, scenario: Record<string, unknown> = {}): Promise<void> {
  await page.addInitScript((s) => {
    (window as unknown as { __scenario: unknown }).__scenario = s;
  }, scenario);
  await page.goto('/tests/harness/index.html');
  await expect(page.getByRole('heading', { name: 'Assistant', level: 1 })).toBeVisible();
}

const calls = (page: Page) => page.evaluate(() => (window as any).__calls as { api: any[] });
const generate = (page: Page) => page.getByRole('button', { name: 'Generate draft' }).click();
const scan = async (page: Page) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
};

test('with no provider the form offers only demo output: no route or cloud controls, no model card, and it says no provider is connected', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('no-provider')).toHaveText('No AI provider connected. Settings › Providers.');
  // The header describes the demo-only form, not a device or cloud choice.
  await expect(page.getByRole('banner').or(page.locator('header')).first()).toContainText('Try drafting requirements and task plans on demo output');
  await expect(page.locator('header').first()).not.toContainText(/device|cloud/i);
  const demo = page.getByRole('checkbox', { name: /Use demo output/ });
  await expect(demo).toBeChecked();
  await expect(demo).toBeDisabled();
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: /cloud inference/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download on-device model' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Generate draft' })).toBeEnabled();
  await scan(page);
});

test('fixture output visibly marked and excluded from evidence', async ({ page }) => {
  await open(page);
  await page.getByLabel('Operation').selectOption({ label: 'Draft task plan' });
  await generate(page);

  const out = page.getByRole('region', { name: 'Draft output' });
  await expect(out.getByText('Demo data', { exact: true })).toBeVisible();
  await expect(out).toContainText('Not evidence');
  await expect(page.getByRole('button', { name: 'Review with server' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Accept plan' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Handoff to workflow' })).toContainText('Demo data cannot be accepted');
  await expect(page.getByRole('region', { name: 'Handoff to workflow' })).toContainText('reviewed by the server here, and becomes a plan revision only once you accept it');
  expect((await calls(page)).api).toHaveLength(0);
  await scan(page);
});

test('a restricted brief has no demo output, so with no provider it cannot be drafted, and nothing is sent', async ({ page }) => {
  await open(page);
  await page.getByLabel('Brief', { exact: true }).selectOption('restricted-brief');
  await expect(page.getByRole('checkbox', { name: /Use demo output/ })).not.toBeChecked();
  await expect(page.getByTestId('demo-only-restricted')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Generate draft' })).toBeDisabled();
  await expect(page.getByRole('region', { name: 'Draft output' })).toContainText('No draft yet');
  expect((await calls(page)).api).toHaveLength(0);
});

test('changing the project clears a demo draft', async ({ page }) => {
  await open(page);
  await generate(page);
  await expect(page.getByRole('region', { name: 'Draft output' }).getByText('Demo data', { exact: true })).toBeVisible();
  await page.locator('#project-id').fill('proj-2');
  await expect(page.getByRole('region', { name: 'Draft output' })).toContainText('No draft yet');
});

test('a restricted task plan (seeded: V1 has no producer for one) is never posted: the handoff says so and offers no review', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const data = { tasks: [{ title: 'Restricted task', description: 'From restricted text.', requirementIds: ['FB-01'], role: 'backend' }] };
    (window as any).__store.getState().setResult({
      requestId: 'seeded', operation: 'draftTaskPlan', status: 'ok', demo: false, restricted: true, briefId: 'restricted-brief', runId: 'run-1', baseline: ['FB-01'],
      proposal: { trust: 'untrusted_proposal', status: 'ok', operation: 'draftTaskPlan', data, requestId: 'seeded', allowedRequirementIds: ['FB-01'] },
    });
  });
  const handoff = page.getByRole('region', { name: 'Handoff to workflow' });
  await expect(handoff).toHaveText(/This draft is restricted\. Nothing posts it\. Handing restricted work to the workflow needs a provider you have allowed for restricted work\./);
  await expect(page.getByRole('region', { name: 'Draft output' }).getByText('Restricted draft', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review with server' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Accept plan' })).toHaveCount(0);
  expect((await calls(page)).api).toHaveLength(0);
});
