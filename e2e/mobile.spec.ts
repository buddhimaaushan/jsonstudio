import { expect, test, type Page } from '@playwright/test';

async function openApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByText('welcome.json').first()).toBeVisible();
  await expect(page.getByText('Valid JSON')).toBeVisible();
}

async function switchViewMobile(page: Page, name: 'Code' | 'Tree' | 'Form' | 'Table'): Promise<void> {
  await page.getByRole('button', { name: 'Switch view' }).click();
  await page.getByRole('menuitemcheckbox', { name: new RegExp(`^${name}`) }).click();
}

test.describe('mobile & touch (emulated coarse pointer)', () => {
  test('lays out on a phone viewport with coarse-pointer rows and larger targets', async ({ page }) => {
    await openApp(page);

    // No horizontal page overflow on a narrow screen.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    // Touch emulation should activate the coarse-pointer media query and the larger UI.
    const coarse = await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches);
    expect(coarse).toBe(true);

    await switchViewMobile(page, 'Tree');
    await expect(page.getByRole('tree')).toBeVisible();
    const row = page.locator('[role=treeitem]').filter({ hasText: 'private' }).first();
    const rowBox = await row.boundingBox();
    expect(rowBox?.height ?? 0).toBeGreaterThanOrEqual(40); // 44 px touch rows

    const toolbar = await page.locator('.toolbar-btn').first().boundingBox();
    expect(toolbar?.width ?? 0).toBeGreaterThanOrEqual(36);
    expect(toolbar?.height ?? 0).toBeGreaterThanOrEqual(36);
  });

  test('long-press opens the row context menu and touch drag reorders with the grip handle', async ({ page }) => {
    await openApp(page);
    await switchViewMobile(page, 'Tree');
    await expect(page.getByRole('tree')).toBeVisible();

    const rows = page.locator('[role=treeitem]');
    const target = rows.filter({ hasText: 'private' }).first();
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    expect(box).not.toBeNull();

    // Long-press via a real pointerdown with pointerType=touch (480 ms threshold).
    await page.evaluate(({ x, y }) => {
      const row = [...document.querySelectorAll('[role=treeitem]')].find((element) => element.innerText.includes('private'));
      if (!row) throw new Error('row not found');
      row.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          pointerType: 'touch',
          pointerId: 7,
          isPrimary: true,
          button: 0,
          clientX: x,
          clientY: y,
        }),
      );
    }, { x: Math.round(box!.x + 90), y: Math.round(box!.y + box!.height / 2) });

    const menu = page.locator('[role=menu]');
    await expect(menu).toBeVisible({ timeout: 3000 });
    await expect(menu).toContainText('Move up');
    await expect(menu).toContainText('Move down');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    // Touch drag from the grip handle moves the last item ('try') before the first child.
    const orderBefore = await rows.evaluateAll((elements) => elements.map((element) => element.innerText.replace(/\s+/g, ' ').trim()));
    expect(orderBefore.some((text) => text.startsWith('try'))).toBe(true);

    const dragResult = await page.evaluate(async () => {
      const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      const getRows = () => [...document.querySelectorAll('[role=treeitem]')] as HTMLElement[];
      const tryRow = getRows().find((element) => element.innerText.trim().startsWith('try'));
      const firstValueRow = getRows().find((element) => element.innerText.includes('JSON Studio'));
      if (!tryRow || !firstValueRow) return { ok: false, reason: 'rows not found' };
      tryRow.click();
      await sleep(180);
      const handle = tryRow.querySelector('.drag-handle') as HTMLElement | null;
      if (!handle) return { ok: false, reason: 'no drag handle' };
      const handleRect = handle.getBoundingClientRect();
      const targetRect = firstValueRow.getBoundingClientRect();
      const x = handleRect.left + handleRect.width / 2;
      const y = handleRect.top + handleRect.height / 2;
      const targetY = targetRect.top + 2;
      handle.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 9, isPrimary: true, button: 0, clientX: x, clientY: y }),
      );
      await sleep(60);
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 9, isPrimary: true, clientX: x, clientY: targetY }));
      await sleep(140);
      const indicator = getRows().some(
        (element) => element.className.includes('is-drop-before') || element.className.includes('is-drop-after') || element.className.includes('is-drop-inside'),
      );
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 9, isPrimary: true, clientX: x, clientY: targetY }));
      await sleep(450);
      return { ok: true, indicator };
    });
    expect(dragResult.ok, dragResult.reason).toBe(true);
    expect(dragResult.indicator).toBe(true);

    const orderAfter = await rows.evaluateAll((elements) => elements.map((element) => element.innerText.replace(/\s+/g, ' ').trim()));
    expect(orderBefore[0]).toContain('keys');
    expect(orderAfter[0]).toBe(orderBefore[0]); // root stays first
    expect(orderAfter[1].startsWith('try')).toBe(true); // moved from last child to first child
  });
});
