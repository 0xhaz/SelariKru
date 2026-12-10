/**
 * V1: no AI runs in the browser. Boards and Settings work (onboarding: onboarding.spec.ts) with no AI provider connected, and every AI action says
 * "No AI provider connected. Settings › Providers." with a link to the Providers section of Settings.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const NO_PROVIDER = 'No AI provider connected. Settings › Providers.';

async function spied(page: Page, hash: string): Promise<void> {
  await page.addInitScript(() => { (window as unknown as { __scenario: unknown }).__scenario = { spiedFixture: 'feature-delivery' }; });
  await page.goto(`/tests/harness/index.html${hash}`);
}

async function axe(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

test('Boards: the Pipeline task inspector says no AI provider is connected, and its link opens Settings › Providers', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await spied(page, '#/pipeline');
  await page.locator('[data-testid="pipeline-row"][data-task-id="feature-delivery.search"]').getByRole('button', { name: 'Search index' }).click();
  const inspector = page.getByTestId('task-inspector');
  const none = inspector.getByTestId('no-provider');
  await expect(none).toHaveText(NO_PROVIDER);
  await expect(inspector.getByTestId('agent-action')).toHaveCount(0);
  // T1.2b: the "Runs on" control went with the hybrid, from the inspector and the Pipeline rows.
  await expect(page.getByTestId('runs-on')).toHaveCount(0);
  await expect(inspector.getByText('Runs on')).toHaveCount(0);
  await axe(page);
  await none.getByRole('link', { name: 'Settings › Providers' }).click();
  await expect(page).toHaveURL(/#\/settings\?section=providers$/);
  await expect(page.getByTestId('settings-providers')).toBeVisible();
});

test('the worker drawer\'s Task tab says no AI provider is connected', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { try { localStorage.setItem('selarikru.tour.offered', '1'); } catch { /* none */ } });
  await page.goto('/?demo&fixture=feature-delivery#/office');
  await page.getByTestId('team-panel-row').first().click();
  const drawer = page.getByTestId('worker-drawer');
  await drawer.getByRole('tab', { name: 'Task' }).click();
  await expect(drawer.getByTestId('no-provider')).toHaveText(NO_PROVIDER);
});

test('Talk to the PM says no AI provider is connected, once, in place of its questions and the plan brief', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await spied(page, '#/pm');
  const panel = page.getByTestId('pm-panel');
  await expect(panel.getByTestId('no-provider')).toHaveCount(1);
  await expect(panel.getByTestId('no-provider')).toHaveText(NO_PROVIDER);
  // T1.2b: neutral copy, with no hybrid in it.
  await expect(panel).toContainText('The Project Manager coordinates the workers');
  await expect(panel).toContainText('In a later release, connecting an AI provider in Settings › Providers lets it plan the run');
  await expect(panel).not.toContainText(/Firebase|web research/i);
  await expect(page.getByTestId('pm-question')).toHaveCount(0);
  await expect(page.getByTestId('pm-brief')).toHaveCount(0);
  await axe(page);
});

test('the Assistant says no AI provider is connected, offers only demo output, and asks nothing of the API', async ({ page }) => {
  await page.addInitScript(() => { (window as unknown as { __scenario: unknown }).__scenario = {}; });
  await page.goto('/tests/harness/index.html');
  await expect(page.getByRole('heading', { name: 'Assistant', level: 1 })).toBeVisible();
  await expect(page.getByTestId('no-provider')).toHaveText(NO_PROVIDER);
  // Only the canned demo output (no model call) is offered.
  await expect(page.getByRole('checkbox', { name: /Use demo output/ })).toBeChecked();
  expect(await page.evaluate(() => (window as unknown as { __calls: { api: unknown[] } }).__calls.api)).toEqual([]);
  // The harness mounts the Assistant on its own, with no page landmarks: the WCAG rules only, as the Assistant's own spec scanned it.
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);
});

test('Settings › Providers says no provider is connected and that support comes in a later release', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await spied(page, '#/settings');
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: /^Providers/ }).click();
  await expect(page).toHaveURL(/#\/settings\?section=providers$/);
  const section = page.locator('#providers');
  await expect(section.getByRole('heading', { name: 'Providers', level: 2 })).toBeVisible();
  await expect(section.getByTestId('settings-providers-none')).toHaveText('No AI provider is connected.');
  await expect(section).toContainText('arrives in a later release');
  await expect(section.getByRole('img')).toHaveCount(0);
  await axe(page);
});

test('T1.2d: Settings › Workflow has no web research grant; the Project Manager panel keeps auto-delegate and its name', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await spied(page, '#/settings?section=workflow');
  const panel = page.getByTestId('auto-delegate');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('pm-name')).toBeVisible();
  await expect(page.getByTestId('web-research')).toHaveCount(0);
  await expect(page.getByTestId('settings-page')).not.toContainText(/Google Search|web research/i);
});
