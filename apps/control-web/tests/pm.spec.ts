/**
 * H11: Talk to the Project Manager, and its settings in Settings › Workflow. V1: no AI provider is connected, so the panel says so in place of its questions and
 * the plan brief; the PM's replies, plans, assignments and brief checks return in V2.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, hash: string): Promise<void> {
  await page.addInitScript(() => { (window as unknown as { __scenario: unknown }).__scenario = { spiedFixture: 'feature-delivery' }; });
  await page.goto(`/tests/harness/index.html${hash}`);
}
type Live = { world: { pm: { name: string } } };

test('V1: Talk to the PM opens from the Boards menu and says no AI provider is connected', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '#/office');
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: /^Boards/ }).click();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Talk to the PM' }).click();
  await expect(page.getByRole('heading', { name: 'Talk to the Project Manager', level: 1 })).toBeVisible();
  await expect(page.getByTestId('pm-panel').getByTestId('no-provider')).toHaveText('No AI provider connected. Settings › Providers.');
  await expect(page.getByTestId('pm-question')).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
});

test('Settings › Workflow turns auto-delegate off', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '#/settings?section=workflow');
  const panel = page.getByTestId('auto-delegate');
  await expect(panel).toHaveAttribute('data-on', 'true');
  await panel.getByRole('button', { name: 'Turn off auto-delegate' }).click();
  await expect(panel).toHaveAttribute('data-on', 'false');
});

test('a worker is renamed in its drawer and shown as "Name · Role"', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '#/office?worker=runner_local_1');
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('tab', { name: 'Settings' }).click();
  await drawer.getByTestId('worker-name-input').fill('Nurul');
  await drawer.getByRole('button', { name: 'Save name' }).click();
  await expect(drawer.getByRole('heading', { level: 2 })).toHaveText(/^Nurul · /);
});

test('I5: Google Search (web research) is turned on in Settings › Workflow', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '#/settings?section=workflow');
  await expect(page.getByTestId('web-research')).toHaveAttribute('data-on', 'false');
  await page.getByTestId('web-research').getByRole('button', { name: 'Turn on Google Search (web research)' }).click();
  await expect(page.getByTestId('web-research')).toHaveAttribute('data-on', 'true');
});

test('M10: the PM is named in Settings before any worker holds the role, and the office shows the name', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '#/settings?section=workflow');
  await page.getByTestId('pm-name-input').fill('Puan Zara');
  await page.getByTestId('pm-name').getByRole('button', { name: 'Save name' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __selarikruOffice?: Live }).__selarikruOffice?.world.pm.name)).toBe('Puan Zara');
});

test('M11: Search Suggestions keep their markup but nothing that runs', async ({ page }) => {
  await open(page, '#/pm');
  const out = await page.evaluate(async () => {
    const m = await import('/src/features/pm/suggestions.ts' as string) as { sanitizeSuggestions: (h: string) => string };
    return m.sanitizeSuggestions('<style>.c{color:red}</style><div class="c"><a href="https://www.google.com/search?q=x">x</a><img src="x" onerror="window.__pwned=1"><a href=" javascript:alert(1)">y</a><script>window.__pwned=2</script></div>');
  });
  expect(out).toContain('<style>.c{color:red}</style>');
  expect(out).toContain('href="https://www.google.com/search?q=x"');
  expect(out).not.toMatch(/onerror|javascript:|<script/i);
  // Fix round 2: SVG animation that can set an attribute, and inert containers whose content is parsed later, are removed too.
  const svg = await page.evaluate(async () => {
    const m = await import('/src/features/pm/suggestions.ts' as string) as { sanitizeSuggestions: (h: string) => string };
    return m.sanitizeSuggestions('<svg><a><animate attributeName="href" values="javascript:alert(1)"/><set attributeName="href" to="javascript:alert(1)"/><text>x</text></a></svg><noscript><img src=x onerror=alert(1)></noscript><template><img src=x onerror=alert(1)></template><b>kept</b>');
  });
  expect(svg).toContain('<b>kept</b>');
  expect(svg).not.toMatch(/<animate|<set|<noscript|<template/i);
});

for (const width of [1280, 1366, 1440, 1536, 1920]) {
  test(`H13 fix rounds 1 (M4) and 2 (N2): at ${width} px with "Boards: Talk to the PM" active, no two top-bar controls overlap and Demo data is uncovered`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, '#/pm');
    const boards = page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: /^Boards/ });
    await expect(boards).toHaveAttribute('title', 'Boards: Talk to the PM');
    await expect(boards).toHaveAttribute('aria-label', 'Boards: Talk to the PM');
    const boxes = await page.getByTestId('top-bar').evaluate((bar) => [...bar.querySelectorAll('button, a, [data-testid="sandbox-chip"], [data-testid="demo-badge"]')]
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('[hidden]'); })
      .map((el) => { const r = el.getBoundingClientRect(); return { name: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40), x: r.left, y: r.top, w: r.width, h: r.height }; }));
    expect(boxes.length).toBeGreaterThan(4);
    const overlaps: string[] = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!; const b = boxes[j]!;
      if (a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5) overlaps.push(`${a.name} × ${b.name}`);
    }
    expect(overlaps).toEqual([]);
    // The Demo data chip is fully on screen and nothing covers it: its centre and corners hit the chip itself.
    const covered = await page.getByTestId('demo-badge').evaluate((chip) => {
      const r = chip.getBoundingClientRect();
      const points = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2]];
      const off = r.left < 0 || r.top < 0 || r.right > window.innerWidth || r.bottom > window.innerHeight;
      return { off, hits: points.filter(([x, y]) => { const el = document.elementFromPoint(x!, y!); return !(el === chip || chip.contains(el)); }).length };
    });
    expect(covered).toEqual({ off: false, hits: 0 });
    // Every menu stays reachable: none is cut off at the right edge.
    for (const b of boxes) expect(b.x + b.w, b.name).toBeLessThanOrEqual(width);
  });
}
