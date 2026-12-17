import { expect, test, type Locator, type Page } from '@playwright/test';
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
  await expect(editor).not.toBeEmpty();
}

test.describe('QA: tools, panels and data operations', () => {
  test('converter exports YAML and imports CSV as a new valid document', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'File menu' }).click();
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
    await page.getByRole('button', { name: 'File menu' }).click();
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
    await page.getByRole('button', { name: 'File menu' }).click();
    await page.getByRole('menuitem', { name: /Compare documents/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Compare documents' });
    await expect(dialog).toContainText('Choose a document to compare');
    await expect(dialog).not.toContainText('No differences');
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  });

  test('compare shows differences immediately on open and after reopening', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Open document' }).click();
    await page.getByRole('menuitem', { name: 'employees.json' }).click();
    await expect(page.locator('[role=tab]').filter({ hasText: 'employees.json' })).toBeVisible();

    // Opening Compare must compute the active/other pair without clicking a mode button.
    await page.getByRole('button', { name: 'File menu' }).click();
    await page.getByRole('menuitem', { name: /Compare documents/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Compare documents' });
    await expect(dialog).toContainText('1 difference');
    await expect(dialog).toContainText('~1 changed');
    await expect(dialog).toContainText('$:');

    // Switching mode and reopening starts fresh from the active/other pair again.
    await dialog.getByRole('tab', { name: 'Text lines' }).click();
    await expect(dialog).toContainText('displayed rows');
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    await page.getByRole('button', { name: 'File menu' }).click();
    await page.getByRole('menuitem', { name: /Compare documents/ }).click();
    const reopened = page.getByRole('dialog', { name: 'Compare documents' });
    await expect(reopened).toContainText('1 difference');
    await expect(reopened).toContainText('~1 changed');
    await expect(reopened).toContainText('$:');
  });

  test('share link embeds the document and opens it in a clean page', async ({ page, context }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'File menu' }).click();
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

  test('downloads the current document from the File menu', async ({ page }) => {
    await openApp(page);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'File menu' }).click();
    const menu = page.getByRole('menu');
    await expect(menu).toContainText(/Save & export/i);
    await expect(menu).toContainText(/Share & copy/i);
    await expect(menu).toContainText(/Convert & compare/i);
    await expect(menu).toContainText('Compare documents…');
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

    // Font size affects the editor, line numbers can be hidden, and both persist; reset restores defaults.
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    const slider = settings.getByRole('slider', { name: 'Font size' });
    await slider.focus();
    for (let index = 0; index < 6; index++) await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('20');
    await settings.getByRole('switch', { name: 'Line numbers' }).click();
    await settings.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.locator('.cm-editor')).toHaveCSS('font-size', '20px');
    await expect(page.locator('.cm-lineNumbers')).toHaveCount(0);
    await page.reload();
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await expect(page.locator('.cm-editor')).toHaveCSS('font-size', '20px');
    await page.getByRole('button', { name: 'Settings' }).click();
    const resetDialog = page.getByRole('dialog', { name: 'Settings' });
    await resetDialog.getByRole('button', { name: 'Reset to defaults' }).click();
    await resetDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.locator('.cm-editor')).toHaveCSS('font-size', '14px');
    await expect(page.locator('.cm-lineNumbers')).toHaveCount(1);
  });

  test('keyboard focus reveals row actions and document tabs support keyboard navigation', async ({ page }) => {
    await openApp(page);
    await switchView(page, 'Table');
    const tableActions = page.locator('.table-row-actions').first();
    await tableActions.getByRole('button', { name: 'Remove' }).focus();
    await expect(tableActions).toHaveCSS('opacity', '1');

    await switchView(page, 'Form');
    const formActions = page.locator('.form-row-actions').first();
    await formActions.getByRole('button', { name: 'Duplicate' }).focus();
    await expect(formActions).toHaveCSS('opacity', '1');

    await page.getByRole('button', { name: 'Open document' }).click();
    await page.getByRole('menuitem', { name: 'employees.json' }).click();
    await expect(page.getByText('Valid JSON')).toBeVisible();
    const tabs = page.locator('div[role=tablist] > div[role=tab]');
    await tabs.filter({ hasText: 'employees.json' }).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(tabs.filter({ hasText: 'welcome.json' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('F2');
    await expect(tabs.locator('input')).toBeVisible();
    await tabs.locator('input').fill('renamed.json');
    await tabs.locator('input').press('Enter');
    await expect(tabs.filter({ hasText: 'renamed.json' })).toBeVisible();
  });

  test('schema issue markers clear after switching documents', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Schema validation' }).click();
    const aside = page.locator('aside');
    await aside.locator('textarea').fill(JSON.stringify({ type: 'object', properties: { welcome: { type: 'number' } }, required: ['missing'] }));
    await aside.getByRole('button', { name: 'Validate', exact: true }).click();
    await expect(aside.getByText('2 issues')).toBeVisible();
    await switchView(page, 'Tree');
    await expect(page.locator('[role=treeitem] [aria-label="Schema error"]').first()).toBeVisible();
    await newDocument(page);
    await expect(page.getByText('This document is empty')).toBeVisible();
    await page.locator('div[role=tablist] > div[role=tab]').filter({ hasText: 'welcome.json' }).click();
    await expect(page.locator('[role=tree]')).toBeVisible();
    await expect(page.locator('[role=treeitem] [aria-label="Schema error"]')).toHaveCount(0);
  });

  test('text compare ignores internal whitespace and letter case', async ({ page }) => {
    await openApp(page);
    await replaceDocument(page, '{"welcome":"JSON Studio"}');
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await page.getByRole('button', { name: 'File menu' }).click();
    await page.getByRole('menuitem', { name: /Compare documents/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Compare documents' });
    await dialog.getByRole('tab', { name: 'Pasted text' }).click();
    const box = dialog.locator('textarea');
    await box.fill('{"welcome":"json studio"}');
    await dialog.getByRole('tab', { name: 'Text lines' }).click();
    await expect(dialog).toContainText('−1');
    await dialog.getByRole('switch', { name: 'Ignore case' }).click();
    await expect(dialog).toContainText('−0');
    await expect(dialog).toContainText('identical');

    // Internal spacing differs (edge trimming alone would not match these lines).
    await box.fill('{ "welcome" : "JSON Studio" }');
    await expect(dialog).toContainText('−1');
    await dialog.getByRole('switch', { name: 'Ignore whitespace' }).click();
    await expect(dialog).toContainText('−0');
    await expect(dialog).toContainText('identical');
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  });

  test('converter reports invalid JSON and disables export actions', async ({ page }) => {
    await openApp(page);
    await newDocument(page);
    const editor = page.locator('.cm-content');
    await editor.click();
    await page.keyboard.insertText('{"a": }');
    await expect(page.locator('footer button.text-err')).toBeVisible();
    await page.getByRole('button', { name: 'File menu' }).click();
    await page.getByRole('menuitem', { name: /Convert/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Convert a document' });
    await expect(dialog.getByRole('alert')).toContainText('must be valid JSON');
    await expect(dialog.getByRole('button', { name: 'Copy', exact: true })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Download', exact: true })).toBeDisabled();
    await dialog.getByRole('button', { name: /^Import$/ }).click();
    await dialog.locator('textarea').fill('name: ok\n');
    const importButton = dialog.getByRole('button', { name: 'Import as new document' });
    await expect(importButton).toBeEnabled();
    await importButton.click();
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText('"name": "ok"');
  });

  test('duplicating a tab copies unsaved tree edits', async ({ page }) => {
    await openApp(page);
    await switchView(page, 'Tree');
    const row = page.locator('[role=treeitem]').filter({ hasText: /^welcome\s*:\s*JSON Studio$/ });
    await row.click();
    await page.keyboard.press('Enter');
    const input = page.locator('[role=tree] input').first();
    await input.fill('Duplicate QA');
    await input.press('Enter');
    await page.locator('div[role=tablist] > div[role=tab]').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Duplicate' }).click();
    await expect(page.locator('div[role=tablist] > div[role=tab]')).toHaveCount(2);
    await switchView(page, 'Code');
    await expect(page.locator('.cm-content')).toContainText('"welcome": "Duplicate QA"');
  });

  test('table exposes exact lossless numbers in accessible cell names and order', async ({ page }) => {
    await openApp(page);
    await replaceDocument(page, '[{"v":2},{"v":10},{"v":123456789012345678901234567890},{"v":0.1234567890123456789012345}]');
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await switchView(page, 'Table');
    await page.getByRole('button', { name: /^v/ }).first().click();
    const cells = page.locator('[role=button][aria-label^="Edit v:"]');
    await expect(cells).toHaveCount(4);
    await expect(cells.first()).toHaveAttribute('aria-label', /0\.1234567890123456789012345/);
    expect(await cells.evaluateAll((elements) => elements.map((element) => element.getAttribute('aria-label')))).toEqual([
      'Edit v: 0.1234567890123456789012345',
      'Edit v: 2',
      'Edit v: 10',
      'Edit v: 123456789012345678901234567890',
    ]);
  });

  test('empty workspace Open URL button opens the URL tab', async ({ page }) => {
    await openApp(page);
    await command(page, 'Close all documents');
    await expect(page.locator('div[role=tablist] > div[role=tab]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Open URL', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Open a document' });
    await expect(dialog.locator('input[placeholder="https://api.example.com/data.json"]')).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('narrow phone dialogs keep all tabs and footer actions on screen', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openApp(page);
    const within = async (locator: Locator) => {
      await expect(locator).toBeVisible();
      const box = await locator.boundingBox();
      expect(box).not.toBeNull();
      const viewport = page.viewportSize()!;
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
    };

    await page.getByRole('button', { name: 'Open document' }).click();
    await page.getByRole('menuitem', { name: /Open from URL/ }).click();
    let dialog = page.getByRole('dialog', { name: 'Open a document' });
    for (const label of ['File', 'URL', 'Paste', 'Samples']) {
      await within(dialog.getByRole('button', { name: label, exact: true }));
    }
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'File menu' }).click();
    await page.getByRole('menuitem', { name: /Share link…/ }).click();
    dialog = page.getByRole('dialog', { name: 'Share this document' });
    await expect(dialog.locator('input')).not.toHaveValue('');
    for (const label of ['Copy link', 'Share…', 'Preview']) {
      await within(dialog.getByRole('button', { name: label, exact: true }));
    }
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Open document' }).click();
    const chooserPromise = page.waitForEvent('filechooser');
    await page.getByRole('menuitem', { name: /Analyze large JSON file/ }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles({ name: 'small.json', mimeType: 'application/json', buffer: Buffer.from('[{"a":1},{"b":2}]') });
    dialog = page.getByRole('dialog', { name: 'Analyze large JSON' });
    await expect(dialog.getByText('valid', { exact: true })).toBeVisible();
    for (const label of ['Copy summary', 'Download report', 'Open in editor', 'Close']) {
      await within(dialog.getByRole('button', { name: label, exact: true }).last());
    }
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  });

  test('form view keeps deep nesting readable and scrolls horizontally without crashing', async ({ page }) => {
    test.setTimeout(120_000);
    await openApp(page);
    let deep = '{"leaf":true}';
    for (let index = 0; index < 44; index++) deep = `{"level${44 - index}":[${deep},{"note":"nested"}]}`;
    await replaceDocument(page, deep);
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await switchView(page, 'Form');
    await expect(page.locator('div.mx-auto.max-w-4xl')).toBeVisible();
    const expand = page.getByRole('button', { name: 'Expand', exact: true });
    let reachedScroll = false;
    for (let index = 0; index < 40; index++) {
      reachedScroll = await page.evaluate(() => {
        const scroller = document.querySelector('div.min-h-0.min-w-0.flex-1.overflow-auto');
        return Boolean(scroller && scroller.scrollWidth > scroller.clientWidth + 4);
      });
      if (reachedScroll) break;
      if ((await expand.count()) === 0) break;
      await expand.last().click();
      await page.waitForTimeout(35);
    }
    const layout = await page.evaluate(() => {
      const scroller = document.querySelector('div.min-h-0.min-w-0.flex-1.overflow-auto') as HTMLElement | null;
      let scrolled = 0;
      if (scroller) {
        scroller.scrollLeft = scroller.scrollWidth;
        scrolled = scroller.scrollLeft;
        scroller.scrollLeft = 0;
      }
      return {
        pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
        scrollable: Boolean(scroller && scroller.scrollWidth > scroller.clientWidth + 4),
        scrolled,
        inputs: document.querySelectorAll('input, textarea').length,
      };
    });
    expect(layout.pageOverflow).toBeLessThanOrEqual(1);
    expect(layout.scrollable).toBe(true);
    expect(layout.scrolled).toBeGreaterThan(0);
    expect(layout.inputs).toBeGreaterThan(0);
  });

  test('XML converter turns @_ keys into attributes and back', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'File menu' }).click();
    await page.getByRole('menuitem', { name: /Convert/ }).click();
    let dialog = page.getByRole('dialog', { name: 'Convert a document' });
    await dialog.getByRole('button', { name: /^Import$/ }).click();
    await dialog.getByRole('button', { name: 'YAML', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: 'XML', exact: true }).click();
    await dialog.locator('textarea').fill('<root id="7"><name>QA</name><item>1</item><item>2</item></root>');
    await dialog.getByRole('button', { name: 'Import as new document' }).click();
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText('"@_id": 7');

    await page.getByRole('button', { name: 'File menu' }).click();
    await page.getByRole('menuitem', { name: /Convert/ }).click();
    dialog = page.getByRole('dialog', { name: 'Convert a document' });
    await dialog.getByRole('button', { name: /^Export$/ }).click();
    await expect(dialog.locator('textarea')).toHaveValue(/<root id="7">/);
    await expect(dialog.locator('textarea')).not.toHaveValue(/<@_id>/);
    await expect(dialog.locator('textarea')).toHaveValue(/<item>1<\/item>\s*<item>2<\/item>/);
  });

  test('command palette traps keyboard focus and restores it on Escape', async ({ page }) => {
    await openApp(page);
    const editor = page.locator('.cm-content');
    await editor.click();
    await page.keyboard.press('Control+k');
    const input = page.getByPlaceholder('Type a command…');
    await expect(input).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    const inside = await page.evaluate(() => {
      const palette = document.querySelector('[role="dialog"][aria-label="Command palette"]');
      const active = document.activeElement as HTMLElement | null;
      return Boolean(active && palette && palette.contains(active) && active.tagName === 'BUTTON');
    });
    expect(inside).toBe(true);
    await page.keyboard.press('Tab');
    await expect(input).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Escape');
    await expect(input).toHaveCount(0);
    await expect(editor).toBeFocused();
  });

  test('format and minify shortcuts work outside Code view; Ctrl+F opens Tree search from Form/Table', async ({ page }) => {
    await openApp(page);
    // Table: Ctrl+F switches to Tree and opens document search
    await page.keyboard.press('Control+Alt+4');
    await expect(page.locator('[role=button][aria-label^="Edit value:"]').first()).toBeVisible();
    await page.locator('[role=button][aria-label^="Edit value:"]').first().focus();
    await page.keyboard.press('Control+f');
    await expect(page.getByPlaceholder('Search in document…')).toBeVisible();
    await expect(page.locator('[role=tree]')).toBeVisible();
    await page.getByRole('button', { name: 'Close search' }).click();

    // Form: Ctrl+F switches to Tree as well
    await page.keyboard.press('Control+Alt+3');
    await expect(page.getByRole('textbox', { name: 'welcome' })).toBeVisible();
    await page.evaluate(() => document.body.focus());
    await page.keyboard.press('Control+f');
    await expect(page.getByPlaceholder('Search in document…')).toBeVisible();
    await page.getByRole('button', { name: 'Close search' }).click();

    // Minify from Form view (document stays in Form; Code shows one line)
    await page.keyboard.press('Control+Alt+3');
    await expect(page.getByRole('textbox', { name: 'welcome' })).toBeVisible();
    await page.evaluate(() => document.body.focus());
    await page.keyboard.press('Shift+Alt+m');
    await expect(page.getByText('Document minified')).toBeVisible();
    await page.keyboard.press('Control+Alt+1');
    await expect(page.locator('.cm-line')).toHaveCount(1);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.locator('.cm-line')).toHaveCount(21);

    // Format from Tree view
    await page.keyboard.press('Control+Alt+2');
    await expect(page.locator('[role=tree]')).toBeVisible();
    await page.locator('[role=tree]').focus();
    await page.keyboard.press('Control+Enter');
    await expect(page.getByText('Document formatted')).toBeVisible();
    await page.keyboard.press('Control+Alt+1');
    const formattedLines = (await page.locator('.cm-content').innerText()).trim().split('\n').length;
    expect(formattedLines).toBeGreaterThan(10);
    await expect(page.locator('.cm-content')).toContainText('"welcome": "JSON Studio"');
  });

  test('opening a YAML URL converts it and names the tab .json', async ({ page }) => {
    await page.route(/qa-feed\.yaml/, (route) => route.fulfill({ status: 200, contentType: 'text/yaml', headers: { 'access-control-allow-origin': '*' }, body: 'name: Remote QA\nitems:\n  - one\n  - two\n' }));
    await openApp(page);
    await page.getByRole('button', { name: 'Open document' }).click();
    await page.getByRole('menuitem', { name: /Open from URL/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Open a document' });
    await dialog.locator('input[placeholder="https://api.example.com/data.json"]').fill(new URL('/qa-feed.yaml?token=1', page.url()).toString());
    await dialog.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.getByText('Valid JSON')).toBeVisible();
    const tabs = page.locator('div[role=tablist] > div[role=tab]');
    await expect(tabs.filter({ hasText: 'qa-feed.json' })).toBeVisible();
    await expect(tabs.filter({ hasText: 'qa-feed.yaml.json' })).toHaveCount(0);
    await expect(page.locator('.cm-content')).toContainText('"name": "Remote QA"');
  });

  test('code view uses horizontal scrolling for deeply nested JSON while normal JSON wraps', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.cm-content')).toHaveClass(/cm-lineWrapping/);
    let value: unknown = { leaf: 'deep value' };
    for (let depth = 90; depth >= 1; depth--) value = { [`level${depth}`]: value };
    await replaceDocument(page, JSON.stringify(value, null, 2));
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await expect(page.locator('.cm-content')).not.toHaveClass(/cm-lineWrapping/);
    await page.evaluate(() => {
      const scroller = document.querySelector('.cm-scroller');
      if (scroller) {
        scroller.scrollTop = 2050;
        scroller.dispatchEvent(new Event('scroll'));
      }
    });
    const scroller = page.locator('.cm-scroller');
    await expect.poll(async () => scroller.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeGreaterThan(10);
    const horizontal = await scroller.evaluate((element) => {
      element.scrollLeft = element.scrollWidth;
      return { scrollLeft: element.scrollLeft, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth };
    });
    expect(horizontal.scrollWidth).toBeGreaterThan(horizontal.clientWidth);
    expect(horizontal.scrollLeft).toBeGreaterThan(0);
  });

  test('tree view scrolls horizontally to reveal deeply nested keyboard-focused rows', async ({ page }) => {
    await openApp(page);
    let value: unknown = { leaf: 'deep value' };
    for (let depth = 70; depth >= 1; depth--) value = { [`level${depth}`]: value };
    await replaceDocument(page, JSON.stringify(value, null, 2));
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await switchView(page, 'Tree');
    await page.getByRole('button', { name: 'Expand all' }).click();
    await expect(page.locator('footer')).toContainText('72 rows');
    await page.locator('[role=tree]').focus();
    await page.keyboard.press('End');
    await expect.poll(async () => page.locator('[role=tree]').evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    const layout = await page.evaluate(() => {
      const tree = document.querySelector('[role="tree"]') as HTMLElement;
      const selected = document.querySelector('.tree-row.is-selected');
      const valueSpan = selected ? [...selected.querySelectorAll('span')].find((span) => span.textContent?.includes('deep value')) : null;
      const valueRect = valueSpan?.getBoundingClientRect();
      const actionsRect = selected?.querySelector('.row-actions')?.getBoundingClientRect();
      const treeRect = tree.getBoundingClientRect();
      return {
        scrollWidth: tree.scrollWidth,
        clientWidth: tree.clientWidth,
        scrollLeft: tree.scrollLeft,
        valueWidth: valueRect?.width ?? 0,
        valueVisible: Boolean(valueRect && valueRect.width > 10 && valueRect.right <= treeRect.right + 1 && valueRect.left >= treeRect.left - 1),
        actionsVisible: Boolean(actionsRect && actionsRect.width > 0 && actionsRect.right <= treeRect.right + 1 && actionsRect.left >= treeRect.left - 1),
      };
    });
    expect(layout.scrollWidth).toBeGreaterThan(layout.clientWidth);
    expect(layout.scrollLeft).toBeGreaterThan(0);
    expect(layout.valueWidth).toBeGreaterThan(10);
    expect(layout.valueVisible).toBe(true);
    expect(layout.actionsVisible).toBe(true);
  });

  test('table breadcrumb scrolls horizontally for deep drill paths and stays navigable', async ({ page }) => {
    await openApp(page);
    let value: unknown = { leaf: 'deep value' };
    for (let depth = 30; depth >= 1; depth--) value = { [`level${depth}`]: value };
    await replaceDocument(page, JSON.stringify(value, null, 2));
    await expect(page.getByText('Valid JSON')).toBeVisible();
    await switchView(page, 'Table');
    await page.setViewportSize({ width: 390, height: 844 });
    const drill = page.locator('button').filter({ hasText: /^\{\s*1\s*\}$/ }).first();
    for (let step = 0; step < 15; step++) {
      await expect(drill).toBeVisible();
      await drill.click();
      await page.waitForTimeout(40);
    }
    const trail = page.getByRole('navigation', { name: 'Table path' });
    const layout = await trail.evaluate((element) => {
      const buttons = [...element.querySelectorAll('button')];
      const last = buttons[buttons.length - 1]?.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      return {
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        scrollLeft: element.scrollLeft,
        buttons: buttons.length,
        overflowX: getComputedStyle(element).overflowX,
        lastVisible: Boolean(last && last.right <= rect.right + 1 && last.left >= rect.left - 1),
      };
    });
    expect(layout.buttons).toBeGreaterThan(10);
    expect(layout.overflowX).toBe('auto');
    expect(layout.scrollWidth).toBeGreaterThan(layout.clientWidth + 20);
    expect(layout.scrollLeft).toBeGreaterThan(0);
    expect(layout.lastVisible).toBe(true);
    await trail.evaluate((element) => {
      element.scrollLeft = 0;
    });
    await trail.getByRole('button', { name: 'welcome.json' }).click();
    await expect(page.locator('[role=button][aria-label^="Edit property name: level1"]')).toBeVisible();
  });
});
