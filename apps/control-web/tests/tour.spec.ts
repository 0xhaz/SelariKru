/** H9 item 4: the first-visit guided demo story, end to end under ?demo, by keyboard only. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const serious = async (page: Page, include: string) => (await new AxeBuilder({ page }).include(include).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);

test('offered once on a first visit; Not now is remembered in this browser', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?demo#/office');
  const offer = page.getByTestId('tour-offer');
  await expect(offer).toBeVisible();
  expect(await serious(page, '[data-testid="tour-offer"]')).toEqual([]);
  await offer.getByRole('button', { name: 'Not now' }).click();
  await expect(offer).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('team-panel-row').first()).toBeVisible();
  await expect(offer).toHaveCount(0);
  // Still there whenever it is wanted.
  await expect(page.getByTestId('start-tour')).toBeVisible();
});

test('the tour runs end to end on demo data, by keyboard, each step on the real element it is about', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?demo&fixture=human-wait#/team');
  await page.getByTestId('start-tour').focus();
  await page.keyboard.press('Enter');
  // It moves to the tour's demo project, and opens on the office.
  await expect(page).toHaveURL(/fixture=feature-delivery/);
  const tour = page.getByTestId('tour');
  const ring = page.getByTestId('tour-ring');
  const next = async (n: number) => {
    await tour.getByRole('button', { name: 'Next' }).focus();
    await page.keyboard.press('Enter');
    await expect(tour).toHaveAttribute('data-step', String(n));
    // The step's heading takes focus once the screen it moved to has settled (H9 fix round 2: wait for that, not a moment).
    await expect(tour.getByRole('heading', { level: 2 })).toBeFocused();
  };
  await expect(tour).toHaveAttribute('data-step', '1');
  await expect(tour.getByRole('heading', { name: 'The team in the office' })).toBeFocused();
  await expect(tour).toContainText('Tour · step 1 of 4');
  await expect(ring).toBeVisible();
  expect(await serious(page, '[data-testid="tour"]')).toEqual([]);

  await next(2);
  await expect(page).toHaveURL(/#\/pipeline\?task=feature-delivery\.api/);
  await expect(ring).toBeVisible();

  await next(3);
  await expect(page).toHaveURL(/#\/actions/);
  await expect(ring).toBeVisible();

  await next(4);
  await expect(page).toHaveURL(/#\/evidence/);
  await expect(ring).toBeVisible();
  // V1 (T1.2b): no step runs or names an AI call, and no step needs an AI provider.
  await expect(tour.getByTestId('no-provider')).toHaveCount(0);
  await expect(tour).not.toContainText(/Gemini|Nano|cloud|offline/i);
  await tour.getByRole('button', { name: 'Finish' }).focus();
  await page.keyboard.press('Enter');
  await expect(tour).toHaveCount(0);
  await expect(ring).toHaveCount(0);
  await expect(page).not.toHaveURL(/tour=1/);
});

test('Escape closes the tour, and Back goes back a step', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?demo&fixture=feature-delivery&tour=1#/office');
  const tour = page.getByTestId('tour');
  await tour.getByRole('button', { name: 'Next' }).click();
  await expect(tour).toHaveAttribute('data-step', '2');
  await tour.getByRole('button', { name: 'Back' }).click();
  await expect(tour).toHaveAttribute('data-step', '1');
  await page.keyboard.press('Escape');
  await expect(tour).toHaveCount(0);
});
