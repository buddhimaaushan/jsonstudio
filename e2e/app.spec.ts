import { expect, test, type Page } from '@playwright/test';

const WELCOME_MINIFIED = '{"welcome":"JSON Studio","private":true';

async function openApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByText('welcome.json').first()).toBeVisible();
  await expect(page.locator('.cm-content')).toBeVisible();
  await expect(page.getByText('Valid JSON')).toBeVisible();
}

async function switchView(page: Page, name: 'Code' | 'Tree' | 'Form' | 'Table'): Promise<void> {
  await page.locator('[role=tab]').filter({ hasText: new RegExp(`^${name}$`) }).first().click();
}

async function cmText(page: Page): Promise<string> {
  return page.locator('.cm-content').evaluate((element) => (element as HTMLElement).innerText);
}

test.describe('JSON Studio production build', () => {
  test('loads the welcome document and switches between every view', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.cm-content')).toContainText('"welcome": "JSON Studio"');

    await switchView(page, 'Tree');
    await expect(page.locator('[role=treeitem]').filter({ hasText: 'private' })).toBeVisible();
    await expect(page.getByRole('tree')).toBeVisible();

    await switchView(page, 'Form');
    await expect(page.getByText('private')).toBeVisible();

    await switchView(page, 'Table');
    await expect(page.getByRole('button', { name: 'Add property' }).first()).toBeVisible();
    await expect(page.locator('body')).toContainText('JSON Studio');

    await switchView(page, 'Code');
    await expect(page.locator('.cm-content')).toBeVisible();
  });

  test('unified undo: a tree deletion can be undone from the code editor', async ({ page }) => {
    await openApp(page);
    await switchView(page, 'Tree');
    const privateRow = page.locator('[role=treeitem]').filter({ hasText: /^private\s*:\s*true/ });
    await expect(privateRow).toBeVisible();
    await privateRow.click();
    await page.keyboard.press('Delete');
    await expect(page.locator('[role=treeitem]').filter({ hasText: /^private\s*:/ })).toHaveCount(0);
    await expect(page.getByText('5 keys')).toBeVisible();

    await switchView(page, 'Code');
    const editor = page.locator('.cm-content');
    await expect(editor).not.toContainText('"private"');
    await editor.click();
    await page.keyboard.press('Control+z');
    await expect(editor).toContainText('"private": true');
    await expect(page.getByText('Undone: Delete')).toBeVisible();

    await page.keyboard.press('Control+Shift+Z');
    await expect(editor).not.toContainText('"private"');
    await expect(page.getByText('Redone: Delete')).toBeVisible();
  });

  test('split view mirrors tree edits into the code pane and shares undo', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Toggle split view' }).click();
    const tree = page.locator('[role=tree]');
    await expect(tree).toBeVisible();
    const privateRow = tree.locator('[role=treeitem]').filter({ hasText: /^private\s*:\s*true/ });
    await privateRow.click();
    await page.keyboard.press('Delete');

    const editor = page.locator('.cm-content');
    await expect(editor).not.toContainText('"private"');
    await expect(tree.locator('[role=treeitem]').filter({ hasText: /^private\s*:/ })).toHaveCount(0);

    // Undo from the code side restores both panes.
    await editor.click();
    await page.keyboard.press('Control+z');
    await expect(editor).toContainText('"private": true');
    await expect(tree.locator('[role=treeitem]').filter({ hasText: /^private\s*:\s*true/ })).toBeVisible();
    await expect(page.getByText('Undone: Delete')).toBeVisible();
  });

  test('minify from the command palette is an undoable, labelled step', async ({ page }) => {
    await openApp(page);
    const editor = page.locator('.cm-content');
    await editor.click();
    await page.keyboard.press('Control+k');
    const paletteInput = page.getByPlaceholder('Type a command…');
    await paletteInput.fill('minify');
    await page.keyboard.press('Enter');
    await expect(page.locator('.cm-line')).toHaveCount(1);
    expect(await cmText(page)).toContain(WELCOME_MINIFIED);

    await editor.click();
    await page.keyboard.press('Control+z');
    await expect(page.locator('.cm-content')).toContainText('"welcome": "JSON Studio"');
    await expect(page.getByText('Undone: Minify document')).toBeVisible();
    expect(await page.locator('.cm-line').count()).toBeGreaterThan(5);
    await page.keyboard.press('Control+Shift+Z');
    await expect(page.getByText('Redone: Minify document')).toBeVisible();
    expect(await cmText(page)).toContain(WELCOME_MINIFIED);
  });

  test('lossless decimals and big integers survive editing and tree display', async ({ page }) => {
    await openApp(page);
    const editor = page.locator('.cm-content');
    await editor.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText('{"big":123456789012345678901234567890,"dec":0.1234567890123456789012345,"huge":1e400,"plain":12.5}');
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await switchView(page, 'Tree');
    const rows = page.locator('[role=treeitem]');
    await expect(rows.filter({ hasText: '123456789012345678901234567890' })).toBeVisible();
    await expect(rows.filter({ hasText: '0.1234567890123456789012345' })).toBeVisible();
    await expect(rows.filter({ hasText: '1e400' })).toBeVisible();
    await expect(rows.filter({ hasText: /plain\s*:\s*12\.5/ })).toBeVisible();
  });

  test('large-file analyzer reports duplicate key paths for a file', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Open document' }).click();
    const chooserPromise = page.waitForEvent('filechooser');
    await page.getByRole('menuitem', { name: /Analyze large JSON file/ }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles({
      name: 'dupes.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"a":1,"a":2,"b":{"x":1,"x":2},"list":[{"k":1,"k":2}]}'),
    });
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('3 duplicate object keys found');
    await expect(dialog).toContainText('$.a (byte 7), $.b.x (byte 24), $.list[0].k (byte 46)');
    await expect(dialog.getByRole('button', { name: 'Open in editor' })).toBeVisible();
    const downloadPromise = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download report' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('dupes.report.json');
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(dialog).toHaveCount(0);
  });

  test('undo/redo history survives a page reload', async ({ page }) => {
    await openApp(page);
    const editor = page.locator('.cm-content');
    // Two deterministic whole-document operations: Minify (palette) then Format (Ctrl+Enter).
    await editor.click();
    await page.keyboard.press('Control+k');
    await page.getByPlaceholder('Type a command…').fill('minify');
    await page.keyboard.press('Enter');
    await expect(page.locator('.cm-line')).toHaveCount(1);
    expect(await cmText(page)).toContain(WELCOME_MINIFIED);
    await editor.click();
    await page.keyboard.press('Control+Enter');
    await expect(page.locator('.cm-line').first()).toHaveText('{');
    await expect(page.locator('.cm-content')).toContainText('"welcome": "JSON Studio"');
    // Let the debounced IndexedDB session save include the document and its snapshot history.
    await page.waitForTimeout(1500);

    await page.reload();
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText('"welcome": "JSON Studio"');
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+z');
    await expect(page.getByText('Undone: Format document')).toBeVisible();
    expect(await cmText(page)).toContain(WELCOME_MINIFIED);
    await page.keyboard.press('Control+z');
    await expect(page.getByText('Undone: Minify document')).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText('"welcome": "JSON Studio"');
    await page.keyboard.press('Control+Shift+Z');
    await expect(page.getByText('Redone: Minify document')).toBeVisible();
    expect(await cmText(page)).toContain(WELCOME_MINIFIED);
    await page.keyboard.press('Control+Shift+Z');
    await expect(page.getByText('Redone: Format document')).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText('"welcome": "JSON Studio"');
  });

  test('schema validation supports draft 2020-12 in the worker', async ({ page }) => {
    await openApp(page);
    const editor = page.locator('.cm-content');
    await editor.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText('{"a":1,"b":2}');
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await page.getByRole('button', { name: 'Schema validation' }).click();
    const schemaBox = page.locator('textarea').filter({ hasText: '$schema' }).or(page.locator('textarea').first());
    await schemaBox.fill(
      JSON.stringify({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { a: { type: 'integer' } },
        required: ['a'],
        dependentRequired: { a: ['c'] },
      }),
    );
    await page.getByRole('button', { name: 'Validate', exact: true }).click();
    await expect(page.getByText('must have property c when property a is present')).toBeVisible();
    await expect(page.getByText('1 issue')).toBeVisible();
  });
});
