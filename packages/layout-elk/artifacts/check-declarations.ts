import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectDeclarations } from '../../../scripts/collect-declarations';

const forbiddenImport =
  /(?:from\s+|import\()["'](?:@nodebraid\/(?:core|runtime-cordis|plugin-[^"']+|layout-dagre)|elkjs(?:\/[^"']+)?|cordis|rxjs)["']/;
const forbiddenPlatformType =
  /\b(?:Worker|HTMLElement|SVGElement|CanvasRenderingContext2D|PointerEvent|MouseEvent|MessageEvent|EventTarget)\b/;
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const indexDeclaration = await readFile(join(dist, 'index.d.ts'), 'utf8');
assert.match(indexDeclaration, /\bElkLayoutAlgorithm\b/);
assert.match(indexDeclaration, /\bElkLayoutConfig\b/);
assert.match(indexDeclaration, /\bElkLayoutDirection\b/);
assert.match(indexDeclaration, /\bElkLayoutEngineOptions\b/);
assert.match(indexDeclaration, /export \{ createElkLayoutEngine, elkLayoutEngine \}/);
for (const declaration of await collectDeclarations(dist)) {
  assert.doesNotMatch(declaration.contents, forbiddenImport, declaration.path);
  assert.doesNotMatch(declaration.contents, forbiddenPlatformType, declaration.path);
}
const packageName = '@nodebraid/layout-elk';
const packageExports = await import(packageName);
assert.equal(packageExports.elkLayoutEngine.id, 'elk');
assert.equal(typeof packageExports.createElkLayoutEngine, 'function');
assert.equal(typeof packageExports.elkLayoutEngine.resolveCapabilities, 'function');
