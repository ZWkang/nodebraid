import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectDeclarations } from '../../../scripts/collect-declarations';

const forbiddenImport =
  /(?:from\s+|import\()["'](?:@nodebraid\/[^"']*|cordis(?:\/[^"']*)?|rxjs(?:\/[^"']*)?|react(?:\/[^"']*)?)["']/;
const forbiddenPlatformType =
  /\b(?:HTMLElement|SVGElement|CanvasRenderingContext2D|PointerEvent|MouseEvent|Window|Document)\b/;

const distDir = fileURLToPath(new URL('../dist/', import.meta.url));
const indexDeclaration = await readFile(join(distDir, 'index.d.ts'), 'utf8');
assert.match(indexDeclaration, /EdgeRoutingStrategy/);
assert.match(indexDeclaration, /EdgeRouteInput/);
assert.match(indexDeclaration, /EdgeRouteResult/);
assert.match(indexDeclaration, /export \{ EdgeRoutingError/);
assert.match(indexDeclaration, /export \{ routeEdge \}/);
assert.match(indexDeclaration, /distanceToEdgeRoute/);
for (const declaration of await collectDeclarations(distDir)) {
  assert.doesNotMatch(declaration.contents, forbiddenImport, declaration.path);
  assert.doesNotMatch(declaration.contents, forbiddenPlatformType, declaration.path);
}

const packageName = '@nodebraid/edge-routing';
const packageExports = await import(packageName);
assert.equal(typeof packageExports.routeEdge, 'function');
assert.equal(typeof packageExports.distanceToEdgeRoute, 'function');
assert.equal(typeof packageExports.formatEdgeRouteSvgPath, 'function');
assert.equal(typeof packageExports.formatEdgeRouteArrowSvgPath, 'function');
assert.equal(typeof packageExports.EdgeRoutingError, 'function');
