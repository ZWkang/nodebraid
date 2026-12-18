import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectDeclarations } from '../../../scripts/collect-declarations';

const forbiddenImport =
  /(?:from\s+|import\()["'](?:@nodebraid\/(?:core|runtime-cordis|renderer-[^"']+)|cordis|rxjs)["']/;
const forbiddenPlatformType = /\b(?:HTMLElement|SVGElement|CanvasRenderingContext2D|PointerEvent|MouseEvent)\b/;

const kernelDist = fileURLToPath(new URL('../dist/', import.meta.url));
const indexDeclaration = await readFile(join(kernelDist, 'index.d.ts'), 'utf8');
for (const symbol of [
  'createCanvasKernel',
  'findDirectedCycles',
  'getConnectedComponents',
  'getEdgesBetween',
  'getEdgesByPort',
  'getNodeAncestors',
  'getNodeDescendants',
  'getNodeParent',
  'getPredecessors',
  'getRootNodes',
  'getSuccessors',
  'topologicalSort',
]) {
  assert.match(indexDeclaration, new RegExp(`\\b${symbol}\\b`));
}
for (const declaration of await collectDeclarations(kernelDist)) {
  assert.doesNotMatch(declaration.contents, forbiddenImport, declaration.path);
  assert.doesNotMatch(declaration.contents, forbiddenPlatformType, declaration.path);
}

const kernelPackage = await import('@nodebraid/kernel');
const kernel = kernelPackage.createCanvasKernel();
const a = kernelPackage.nodeId('a');
const b = kernelPackage.nodeId('b');
kernel.transact((tx) => {
  tx.nodes.add({ id: a, type: 'group', position: { x: 0, y: 0 }, data: null });
  tx.nodes.add({ id: b, type: 'task', position: { x: 1, y: 0 }, parentId: a, data: null });
  tx.edges.add({
    id: kernelPackage.edgeId('ab'),
    type: 'flow',
    source: { nodeId: a, portId: 'out' },
    target: { nodeId: b, portId: 'in' },
    data: null,
  });
});
const view = kernel.read();
assert.equal(kernelPackage.getNodeParent(view, b)?.id, a);
assert.deepEqual(kernelPackage.topologicalSort(view), { order: [a, b], hasCycle: false, remaining: [] });
assert.deepEqual(kernelPackage.findDirectedCycles(view), []);
assert.deepEqual(kernelPackage.getConnectedComponents(view), [[a, b]]);
