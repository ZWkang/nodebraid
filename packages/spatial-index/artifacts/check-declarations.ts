import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectDeclarations } from '../../../scripts/collect-declarations';

const forbiddenImport = /(?:from\s+|import\()["'](?:@nodebraid\/|cordis|rxjs)["']/;
const forbiddenPlatformType = /\b(?:HTMLElement|SVGElement|CanvasRenderingContext2D|PointerEvent|MouseEvent)\b/;

const spatialIndexDist = fileURLToPath(new URL('../dist/', import.meta.url));
const indexDeclaration = await readFile(join(spatialIndexDist, 'index.d.ts'), 'utf8');
assert.match(indexDeclaration, /WorldBounds/);
assert.match(indexDeclaration, /SpatialEntry/);
assert.match(indexDeclaration, /SpatialIndex/);
assert.match(indexDeclaration, /createSpatialIndex/);
for (const declaration of await collectDeclarations(spatialIndexDist)) {
  assert.doesNotMatch(declaration.contents, forbiddenImport, declaration.path);
  assert.doesNotMatch(declaration.contents, forbiddenPlatformType, declaration.path);
}

const packageName = '@nodebraid/spatial-index';
const packageExports = await import(packageName);
assert.equal(typeof packageExports.createSpatialIndex, 'function');
assert.equal('default' in packageExports, false);
const index = packageExports.createSpatialIndex();
index.insert({ id: 'b', bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 } });
index.insert({ id: 'a', bounds: { minX: 5, minY: 5, maxX: 15, maxY: 15 } });
assert.deepEqual(index.queryRect({ minX: 5, minY: 5, maxX: 10, maxY: 10 }), ['a', 'b']);
assert.deepEqual(index.queryPoint({ x: 12, y: 12 }), ['a']);
