import { expect, test } from 'bun:test';

test('package-name import exposes the Basic Canvas Composition and History Shortcut factories', async () => {
  const packageExports = await import('@nodebraid/preset-basic');

  expect(packageExports.createBasicCanvasPlugin).toBeFunction();
  expect(packageExports.createHistoryShortcutPlugin).toBeFunction();
  expect(Object.keys(packageExports).sort()).toEqual(['createBasicCanvasPlugin', 'createHistoryShortcutPlugin']);
});
