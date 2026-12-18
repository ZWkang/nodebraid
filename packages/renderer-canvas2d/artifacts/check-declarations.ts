import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectDeclarations } from '../../../scripts/collect-declarations';

const forbiddenImport =
  /(?:from\s+|import\()["'](?:@nodebraid\/(?:core|runtime-cordis|plugin-[^"']+|renderer-(?!api|canvas2d)[^"']+)|cordis|rxjs|react|vue|svelte|konva)["']/;
const forbiddenLeakedPlatformType =
  /\b(?:SVGSVGElement|SVGElement|PointerEvent|MouseEvent|WheelEvent|KeyboardEvent|Konva|Pixi)\b/;
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const indexDeclaration = await readFile(join(dist, 'index.d.ts'), 'utf8');
assert.match(indexDeclaration, /createCanvas2dRenderer/);
assert.match(indexDeclaration, /Canvas2dRendererConfig/);
assert.match(indexDeclaration, /Canvas2dDomEventPolicy/);
assert.match(indexDeclaration, /Canvas2dInputPolicies/);
assert.match(indexDeclaration, /Canvas2dNodeRenderContext/);
assert.match(indexDeclaration, /Canvas2dNodeRenderer/);
assert.match(indexDeclaration, /Canvas2dEdgeConfig/);
assert.match(indexDeclaration, /Canvas2dEdgePath/);
assert.match(indexDeclaration, /Canvas2dEdgePresentation/);
assert.match(indexDeclaration, /Canvas2dContextRecoveryEvent/);
assert.match(indexDeclaration, /Canvas2dRendererError/);
assert.match(indexDeclaration, /Canvas2dRendererErrorCode/);
const declarations = await collectDeclarations(dist);
assert.ok(declarations.some((declaration) => /HTMLElement/.test(declaration.contents)));
assert.ok(declarations.some((declaration) => /CanvasRenderingContext2D/.test(declaration.contents)));
for (const declaration of declarations) {
  assert.doesNotMatch(declaration.contents, forbiddenImport, declaration.path);
  assert.doesNotMatch(declaration.contents, forbiddenLeakedPlatformType, declaration.path);
}

const packageName = '@nodebraid/renderer-canvas2d';
const packageExports = await import(packageName);
assert.equal(typeof packageExports.createCanvas2dRenderer, 'function');
assert.equal(typeof packageExports.Canvas2dRendererError, 'function');
assert.equal('default' in packageExports, false);
assert.equal('createRendererPlugin' in packageExports, false);
