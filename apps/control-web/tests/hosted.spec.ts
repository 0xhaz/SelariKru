/** H9, as the shell shows it: the hosted demo tour's Run locally. V1: the cloud call cap, its Go offline control and the Nano banner are gone with the hybrid. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, scenario: Record<string, unknown>, hash = '#/office'): Promise<void> {
  await page.addInitScript((s) => { (window as unknown as { __scenario: unknown }).__scenario = s; }, { spiedFixture: 'feature-delivery', ...scenario });
  await page.goto(`/tests/harness/index.html${hash}`);
}

test('hosted demo: Run locally opens a dialog with the clone, install and start commands; Esc closes it and focus returns', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, { hosted: true });
  // V1: no cloud call cap and no Debug (its one hosted control, Go offline, went with the offline queue).
  await expect(page.getByText(/Cloud calls left/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Debug' })).toHaveCount(0);
  // Wide screens: under the team header, not in the top bar.
  await expect(page.getByTestId('run-locally-card').getByTestId('run-locally')).toBeVisible();
  await expect(page.locator('nav[aria-label="Primary"]').getByTestId('run-locally')).toHaveCount(0);
  await page.getByTestId('run-locally').click();
  const dialog = page.getByRole('dialog', { name: 'Run SelariKru on your computer' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('run-locally-command')).toHaveText('npx github:0xhaz/SelariKru');
  await expect(dialog.getByTestId('run-locally-commands')).toHaveText('git clone https://github.com/0xhaz/SelariKru.git\ncd SelariKru\npnpm install\npnpm start');
  await expect(dialog.getByRole('link', { name: 'Full steps in TESTING.md' })).toHaveAttribute('href', 'https://github.com/0xhaz/SelariKru/blob/main/TESTING.md');
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="run-locally-dialog"]').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('run-locally')).toBeFocused();
});

test('hosted demo, narrow window: Run locally is in the top bar (no side team panel)', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await open(page, { hosted: true });
  await expect(page.locator('nav[aria-label="Primary"]').getByTestId('run-locally')).toBeVisible();
  await expect(page.getByTestId('run-locally-card')).toHaveCount(0);
});

test('not the hosted demo (?demo): no Run locally button', async ({ page }) => {
  await page.goto('/?demo#/office');
  await expect(page.getByTestId('team-panel-row').first()).toBeVisible();
  await expect(page.getByTestId('run-locally')).toHaveCount(0);
});

test('H9 fix round 1 (I3): in dev with no Firebase config, a visible notice says AI calls will fail and what to add', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, { devConfigMissing: true });
  await expect(page.getByTestId('dev-config-missing')).toHaveText('Firebase config missing: AI calls will fail. Add VITE_FIREBASE_* to apps/control-web/.env.local');
});
