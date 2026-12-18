import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectDeclarations } from '../../../scripts/collect-declarations';

const forbiddenImport =
  /(?:from\s+|import\()["'](?:@nodebraid\/(?:core|runtime-cordis|plugin-[^"']+|renderer-[^"']+)|cordis|rxjs)["']/;
const forbiddenPlatformType = /\b(?:HTMLElement|SVGElement|CanvasRenderingContext2D|PointerEvent|KeyboardEvent)\b/;
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const indexDeclaration = await readFile(join(dist, 'index.d.ts'), 'utf8');
for (const expectedType of [
  'FitViewportOptions',
  'ScreenPoint',
  'SelectionSnapshot',
  'SessionSnapshot',
  'Viewport',
  'ViewportConstraints',
  'ViewportTranslateExtent',
  'WorldRect',
  'ZoomLimits',
]) {
  assert.match(indexDeclaration, new RegExp(`\\b${expectedType}\\b`));
}
for (const declaration of await collectDeclarations(dist)) {
  assert.doesNotMatch(declaration.contents, forbiddenImport, declaration.path);
  assert.doesNotMatch(declaration.contents, forbiddenPlatformType, declaration.path);
}

const expectedExports = [
  'centerViewportOnPoint',
  'clampViewport',
  'createWorldRect',
  'fitViewport',
  'fitViewportToRect',
  'getNodesBounds',
  'getVisibleWorldRect',
  'screenToWorld',
  'worldToScreen',
  'zoomViewportAtCenter',
  'zoomViewportAtPoint',
];
const packageName = '@nodebraid/session-api';
const packageExports = await import(packageName);
assert.deepEqual(Object.keys(packageExports).sort(), expectedExports);
for (const exportName of expectedExports) {
  assert.equal(typeof packageExports[exportName], 'function', exportName);
}
