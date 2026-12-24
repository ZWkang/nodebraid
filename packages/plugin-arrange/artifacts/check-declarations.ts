import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectDeclarations } from '../../../scripts/collect-declarations';

const forbiddenImport = /(?:from\s+|import\()["'](?:@nodebraid\/(?:core|renderer-(?!api)[^"']+)|cordis|rxjs)["']/;
const forbiddenPlatformType = /\b(?:HTMLElement|SVGElement|PointerEvent|KeyboardEvent|ClipboardEvent)\b/;
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const indexDeclaration = await readFile(join(dist, 'index.d.ts'), 'utf8');
assert.match(indexDeclaration, /planNodeArrangement/);
assert.match(indexDeclaration, /arrangeNodesCommand/);
assert.match(indexDeclaration, /arrangePlugin/);
assert.match(indexDeclaration, /createArrowNudgePlugin/);
assert.match(indexDeclaration, /ArrangeError/);
assert.match(indexDeclaration, /NodeArrangeOperation/);
assert.match(indexDeclaration, /ArrowNudgeConfig/);
for (const declaration of await collectDeclarations(dist)) {
  assert.doesNotMatch(declaration.contents, forbiddenImport, declaration.path);
  assert.doesNotMatch(declaration.contents, forbiddenPlatformType, declaration.path);
}

const packageExports = await import('@nodebraid/plugin-arrange');
assert.equal(typeof packageExports.planNodeArrangement, 'function');
assert.equal(packageExports.arrangeNodesCommand.id, 'arrange.nodes');
assert.equal(typeof packageExports.arrangePlugin, 'object');
assert.equal(typeof packageExports.createArrowNudgePlugin, 'function');
assert.equal(typeof packageExports.ArrangeError, 'function');
