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
assert.match(indexDeclaration, /InteractionProjection/);
assert.match(indexDeclaration, /AlignmentGuide/);
assert.match(indexDeclaration, /AlignmentGuideOrientation/);
assert.match(indexDeclaration, /NodeDragInteractionProjection/);
assert.match(indexDeclaration, /NodeResizeInteractionProjection/);
assert.match(indexDeclaration, /ViewportPanInteractionProjection/);
assert.match(indexDeclaration, /ConnectionPreviewInteractionProjection/);
assert.match(indexDeclaration, /EdgeReconnectionInteractionProjection/);
assert.match(indexDeclaration, /EdgeWaypointDragInteractionProjection/);
assert.match(indexDeclaration, /TransientOverlayPath/);
assert.match(indexDeclaration, /TransientPathOverlayProjection/);
assert.match(indexDeclaration, /ConnectionAnchorIdentity/);
assert.match(indexDeclaration, /createWorldRect/);
for (const declaration of await collectDeclarations(dist)) {
  assert.doesNotMatch(declaration.contents, forbiddenImport, declaration.path);
  assert.doesNotMatch(declaration.contents, forbiddenPlatformType, declaration.path);
}

const packageExports = await import('@nodebraid/interaction-api');
assert.deepEqual(Object.keys(packageExports), ['createWorldRect']);
assert.equal(typeof packageExports.createWorldRect, 'function');
