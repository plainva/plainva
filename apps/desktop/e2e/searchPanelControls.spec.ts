/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect } from './fixtures/clockedTest';
import { installStabilityVault } from './fixtures/stabilityVault';

/**
 * Every control of a note's find panel can be hit as itself, in a wide editor pane and in the narrowest one the
 * smallest window leaves beside both sidebars (finding 2026-12-29; the phone's gate is
 * `apps/mobile/e2e-prod/search-panel-controls.spec.ts`).
 *
 * CodeMirror sets the close button absolutely in the panel's top right corner. In a narrow pane the find field ran
 * under it and past the panel's edge. The boxes are judged, not a hit test: no two controls overlap, and each lies
 * whole inside the panel.
 */
test.use({ hasTouch: false });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(installStabilityVault);
  await page.addInitScript(() => {
    (window as any).mockFs['/test-vault/Finder.md'] = '# Finder\n\n' + Array.from({ length: 20 }, (_, i) => `Line ${i} with a needle.`).join('\n\n') + '\n';
  });
});

for (const [width, height] of [[720, 600], [1280, 800]] as const) {
  test(`the find panel's controls stand apart in a ${width} px window`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await page.getByText('Finder', { exact: true }).first().click();
    await expect(page.locator('.cm-content')).toBeVisible({ timeout: 10000 });
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+f');
    const panel = page.locator('.cm-panel.cm-search').first();
    await expect(panel).toBeVisible();
    const { faults, controls } = await panel.evaluate((p) => {
      const name = (el: Element) => el.getAttribute('name') ?? el.tagName.toLowerCase();
      const boxes = [...p.querySelectorAll<HTMLElement>('input, button')].map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && r.height > 0);
      const pr = p.getBoundingClientRect();
      const out: string[] = [];
      boxes.forEach(({ el, r }, i) => {
        if (r.left < pr.left - 0.5 || r.right > pr.right + 0.5 || r.top < pr.top - 0.5 || r.bottom > pr.bottom + 0.5) out.push(`${name(el)} outside the panel`);
        for (const { el: other, r: o } of boxes.slice(i + 1)) {
          const w = Math.min(r.right, o.right) - Math.max(r.left, o.left);
          const h = Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top);
          if (w > 0.5 && h > 0.5) out.push(`${name(el)} overlaps ${name(other)} by ${Math.round(w)}x${Math.round(h)}`);
        }
      });
      return { faults: out, controls: boxes.map(({ el }) => name(el)) };
    });
    expect(controls).toEqual(expect.arrayContaining(['search', 'next', 'prev', 'replace', 'close']));
    expect(faults).toEqual([]);
  });
}
