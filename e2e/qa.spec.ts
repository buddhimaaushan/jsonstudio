import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function openApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByText('welcome.json').first()).toBeVisible();
  await expect(page.getByText('Valid JSON')).toBeVisible();
}

async function switchView(page: Page, name: 'Code' | 'Tree' | 'Form' | 'Table'): Promise<void> {
  await page.locator('[role=tab]').filter({ hasText: new RegExp(`^${name}$`) }).first().click();
}

async function command(page: Page, text: string): Promise<void> {
  await page.keyboard.press('Control+k');
  const input = page.getByPlaceholder('Type a command…');
  await input.fill(text);
  await page.keyboard.press('Enter');
}

async function newDocument(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'New document' }).first().click();
}

async function replaceDocument(page: Page, text: string): Promise<void> {
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(text);
  await expect(editor).toContainText(text.slice(0, Math.min(40, text.length)));
}

test.describe('QA: tools, panels and data operations', () => {
  test('converter exports YAML and imports CSV as a new valid document', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Save document' }).click();
    await page.getByRole('menuitem', { name: /Convert/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Convert a document' });
    await expect(dialog).toBeVisible();
    const output = dialog.locator('textarea');
    await expect(output).toHaveValue(/welcome: JSON Studio/);

    // Switch to import, choose CSV and create a new document from pasted CSV.
    await dialog.getByRole('button', { name: /^Import$/ }).click();
    await dialog.getByRole('button', { name: 'YAML' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'CSV' }).click();
    const importBox = dialog.locator('textarea');
    await importBox.fill('name,age\nAda,36\nAlan,41\n');
    await dialog.getByRole('button', { name: 'Import as new document' }).click();
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await expect(page.locator('[role=tab]').filter({ hasText: 'csv-import.json' })).toBeVisible();
    await switchView(page, 'Code');
    await expect(page.locator('.cm-content')).toContainText('"name": "Ada"');
    await expect(page.locator('.cm-content')).toContainText('"age": 36');
  });

  test('query panel runs JSONPath and stats panel reports document shape', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Query panel' }).click();
    const panel = page.locator('aside');
    await expect(panel).toBeVisible();
    const expression = panel.locator('textarea');
    await expression.fill('$.welcome');
    await panel.getByRole('button', { name: 'Run' }).click();
    await expect(panel.getByText('1 result')).toBeVisible();
    await expect(panel.locator('pre')).toContainText('JSON Studio');

    await page.getByRole('button', { name: 'Statistics' }).click();
    await expect(page.locator('aside')).toContainText('Nodes');
    await expect(page.locator('aside')).toContainText('Max depth');
    await expect(page.locator('aside')).toContainText('Unique keys');
  });

  test('repair fixes invalid JSON from the code view', async ({ page }) => {
    await openApp(page);
    await newDocument(page);
    const editor = page.locator('.cm-content');
    await editor.click();
    await page.keyboard.insertText('{"a": 1,}');
    await expect(editor).toContainText('{"a": 1,}');
    await page.getByRole('button', { name: 'Repair JSON' }).click();
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText('"a": 1');
    await expect(page.getByText('Document repaired')).toBeVisible();
  });

  test('structural compare reports moved, added and changed values', async ({ page }) => {
    await openApp(page);
    await newDocument(page);
    await replaceDocument(page, '{"normal":12.5,"price":10}');
    await page.getByRole('button', { name: 'Save document' }).click();
    await page.getByRole('menuitem', { name: /Compare documents/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Compare documents' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('tab', { name: 'Pasted text' }).click();
    await dialog.locator('textarea[placeholder="Paste the JSON to compare…"]').fill('{"extra":{"normal":12.5},"note":"hi","price":10}');
    await expect(dialog).toContainText('+1 added');
    await expect(dialog).toContainText('−0 removed');
    await expect(dialog).toContainText('⇄1 moved');
    await expect(dialog).toContainText('$.extra.normal');
    await expect(dialog).toContainText('moved from $.normal');
    await expect(dialog).toContainText('$.note: "hi"');
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  });

  test('table scan-all discovers columns that appear after 20,000 rows', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Open document' }).click();
    const chooserPromise = page.waitForEvent('filechooser');
    await page.getByRole('menuitem', { name: /Open file/ }).click();
    const chooser = await chooserPromise;
    const rows: string[] = [];
    for (let index = 0; index < 20005; index++) rows.push(index < 20000 ? '{"a":1}' : '{"a":1,"late":2}');
    await chooser.setFiles({ name: 'table.json', mimeType: 'application/json', buffer: Buffer.from(`[${rows.join(',')}]`) });
    await expect(page.getByText('Valid JSON')).toBeVisible({ timeout: 15_000 });
    await switchView(page, 'Table');
    await expect(page.getByRole('button', { name: /Scan all columns/ })).toBeVisible();
    await page.getByRole('button', { name: /Scan all columns/ }).click();
    await expect(page.locator('text=columns scanned from all 20,005 rows')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'late', exact: true })).toBeVisible();
  });

  test('tree search highlights matches, filter mode is read-only, and closing clears the filter', async ({ page }) => {
    await openApp(page);
    await switchView(page, 'Tree');
    await page.keyboard.press('Control+f');
    const search = page.getByPlaceholder('Search in document…');
    await expect(search).toBeVisible();
    await search.fill('private');
    await expect(page.getByText('1 / 1')).toBeVisible();
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await expect(page.getByText(/^Filtered view/)).toBeVisible();
    await expect(page.getByText(/Editing is disabled/).last()).toBeVisible();
    await page.getByRole('button', { name: 'Close search' }).click();
    await expect(page.getByText('Filtered view')).toHaveCount(0);
    await expect(page.getByText('Valid JSON')).toBeVisible();
  });

  test('form fields and table cells expose accessible names and keyboard editing', async ({ page }) => {
    await openApp(page);
    await switchView(page, 'Form');
    await expect(page.getByRole('textbox', { name: 'welcome' })).toHaveValue('JSON Studio');
    await expect(page.getByRole('switch', { name: 'private' })).toBeVisible();
    const welcomeLabel = page.getByRole('button', { name: 'welcome', exact: true });
    await welcomeLabel.focus();
    await page.keyboard.press('F2');
    await expect(page.getByRole('textbox', { name: 'Property name' })).toBeVisible();
    await page.keyboard.press('Escape');

    await switchView(page, 'Table');
    const valueCell = page.locator('[role=button][aria-label^="Edit value"]').first();
    await expect(valueCell).toBeVisible();
    await valueCell.focus();
    await page.keyboard.press('Enter');
    const cellInput = page.getByRole('textbox', { name: 'Cell value' });
    await expect(cellInput).toBeVisible();
    await cellInput.fill('QA value');
    await cellInput.press('Enter');
    await switchView(page, 'Code');
    await expect(page.locator('.cm-content')).toContainText('"QA value"');
  });

  test('compare explains what to do when no second document is selected', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Save document' }).click();
    await page.getByRole('menuitem', { name: /Compare documents/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Compare documents' });
    await expect(dialog).toContainText('Choose a document to compare');
    await expect(dialog).not.toContainText('No differences');
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  });

  test('share link embeds the document and opens it in a clean page', async ({ page, context }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Save document' }).click();
    await page.getByRole('menuitem', { name: /Share link/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Share this document' });
    const linkInput = dialog.locator('input');
    await expect(linkInput).toHaveValue(/#data=.+/);
    const link = await linkInput.inputValue();

    const shared = await context.newPage();
    await shared.goto(link);
    await expect(shared.getByText('Valid JSON')).toBeVisible();
    await expect(shared.locator('.cm-content')).toContainText('"welcome": "JSON Studio"');
    await shared.close();
    await page.keyboard.press('Escape');
  });

  test('downloads the current document from the Save menu', async ({ page }) => {
    await openApp(page);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save document' }).click();
    await page.getByRole('menuitem', { name: /Download/ }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('welcome.json');
    const path = await download.path();
    expect(path).not.toBeNull();
    const content = await readFile(path!, 'utf8');
    expect(content).toContain('"welcome": "JSON Studio"');
  });

  test('invalid JSON keeps the user in the code view with a clear error and repair path', async ({ page }) => {
    await openApp(page);
    await newDocument(page);
    const editor = page.locator('.cm-content');
    await editor.click();
    await page.keyboard.insertText('{"a": }');
    await switchView(page, 'Tree');
    await expect(page.getByText('The document is not valid JSON')).toBeVisible();
    await expect(page.locator('.cm-content')).toBeVisible();
    await expect(page.getByRole('tree')).toHaveCount(0);
    await page.getByRole('button', { name: 'Repair JSON' }).click();
    await expect(page.getByText('Valid JSON', { exact: true })).toBeVisible();
  });

  test('opens a second document in a tab and closes it cleanly', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Open document' }).click();
    await page.getByRole('menuitem', { name: 'employees.json' }).click();
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await expect(page.locator('[role=tab]').filter({ hasText: 'employees.json' })).toBeVisible();
    await page.getByRole('button', { name: 'Close employees.json' }).click();
    await expect(page.locator('[role=tab]').filter({ hasText: 'employees.json' })).toHaveCount(0);
    await expect(page.locator('[role=tab]').filter({ hasText: 'welcome.json' })).toBeVisible();
  });

  test('empty document offers templates and becomes editable', async ({ page }) => {
    await openApp(page);
    await newDocument(page);
    await switchView(page, 'Tree');
    await expect(page.getByText('This document is empty')).toBeVisible();
    await page.getByRole('button', { name: 'Start with an object' }).click();
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await switchView(page, 'Code');
    await expect(page.locator('.cm-content')).toContainText('{');
    await expect(page.locator('.cm-content')).not.toContainText('Loading');
  });

  test('table sorting is view-only, persists with Apply order, and undoes', async ({ page }) => {
    await openApp(page);
    await switchView(page, 'Table');
    const keyCells = page.locator('[role=button][aria-label^="Edit property name"]');
    await expect(keyCells.first()).toHaveText('welcome');
    await page.getByRole('button', { name: /\(key\)/ }).first().click();
    await expect(page.getByText('view sort')).toBeVisible();
    await expect(keyCells.first()).toHaveText('clientSide');
    await page.getByRole('button', { name: 'Apply order' }).click();
    await expect(page.getByText('Row order saved')).toBeVisible();
    await expect(keyCells.first()).toHaveText('clientSide');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(keyCells.first()).toHaveText('welcome');
  });

  test('code search panel stays beneath open dialogs', async ({ page }) => {
    await openApp(page);
    const editor = page.locator('.cm-content');
    await editor.click();
    await page.keyboard.press('Control+f');
    await expect(page.locator('.cm-panel.cm-search')).toBeVisible();
    await page.getByRole('button', { name: 'Settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog).toBeVisible();
    const layers = await page.evaluate(() => {
      const panel = document.querySelector('.cm-panels');
      const portalLayers = [...document.querySelectorAll('body > *')]
        .map((element) => getComputedStyle(element))
        .filter((style) => style.position === 'fixed')
        .map((style) => Number(style.zIndex))
        .filter(Number.isFinite);
      return {
        panelZ: panel ? Number(getComputedStyle(panel).zIndex) : 300,
        overlayZ: Math.max(0, ...portalLayers),
      };
    });
    expect(layers.overlayZ).toBeGreaterThanOrEqual(40);
    expect(layers.panelZ).toBeGreaterThanOrEqual(0);
    expect(layers.panelZ).toBeLessThan(layers.overlayZ);
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.cm-panel.cm-search')).toBeVisible();
  });

  test('settings switches theme and persists without layout breakage', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('tab', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await dialog.getByRole('tab', { name: 'Light' }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
