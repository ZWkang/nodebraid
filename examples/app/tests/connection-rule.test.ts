import { expect, test } from 'bun:test';
import { createCanvasKernel, nodeId, edgeId } from '@nodebraid/core';
import { exampleConnectionRule } from '../src/example-runtime/connection-rule';

test('an indirect path from the candidate target back to the source would close a cycle', () => {
  const kernel = createCanvasKernel(),
    a = nodeId('a'),
    b = nodeId('b'),
    c = nodeId('c');
  kernel.transact((tx) => {
    for (const id of [a, b, c]) tx.nodes.add({ id, type: 'step', position: { x: 0, y: 0 }, data: null });
    for (const [source, target] of [
      [a, b],
      [b, c],
    ] as const)
      tx.edges.add({
        id: edgeId(source + target),
        type: 'link',
        source: { nodeId: source },
        target: { nodeId: target },
        data: null,
      });
  });
  const view = kernel.read();
  expect(
    exampleConnectionRule({
      source: { nodeId: c },
      target: { nodeId: a },
      view,
      ports: { documentRevision: view.snapshot.revision, generation: 0, nodes: [] },
    }),
  ).toMatchObject({ type: 'deny', reason: { code: 'CYCLE' } });
});

test('reconnectingEdgeId excludes the moving edge from input capacity and cycle checks', () => {
  const kernel = createCanvasKernel(),
    a = nodeId('a'),
    b = nodeId('b'),
    c = nodeId('c'),
    d = nodeId('d'),
    edgeAC = edgeId('ac'),
    edgeBC = edgeId('bc');
  kernel.transact((tx) => {
    for (const id of [a, b, c, d]) tx.nodes.add({ id, type: 'step', position: { x: 0, y: 0 }, data: null });
    tx.edges.add({
      id: edgeAC,
      type: 'flow',
      source: { nodeId: a, portId: 'output' },
      target: { nodeId: c, portId: 'input' },
      data: null,
    });
    tx.edges.add({
      id: edgeBC,
      type: 'flow',
      source: { nodeId: b, portId: 'output' },
      target: { nodeId: c, portId: 'input' },
      data: null,
    });
  });
  const view = kernel.read();
  const ports = { documentRevision: view.snapshot.revision, generation: 0, nodes: [] };
  // Moving edgeAC's source from A to D keeps target C:input; excluding edgeAC leaves 1 < 2 -> allow.
  expect(
    exampleConnectionRule({
      source: { nodeId: d, portId: 'output' },
      target: { nodeId: c, portId: 'input' },
      view,
      ports,
      reconnectingEdgeId: edgeAC,
    }),
  ).toEqual({ type: 'allow' });
  // Without reconnectingEdgeId (new edge), C:input is full -> deny.
  expect(
    exampleConnectionRule({
      source: { nodeId: d, portId: 'output' },
      target: { nodeId: c, portId: 'input' },
      view,
      ports,
    }),
  ).toMatchObject({ type: 'deny', reason: { code: 'INPUT_FULL' } });

  // Cycle exclusion: reversing edgeAC (A -> C tested as C -> A) is allowed when edgeAC is excluded,
  // denied with CYCLE when not excluded, and a genuine cycle via another edge (C -> B -> A) is still denied.
  expect(
    exampleConnectionRule({
      source: { nodeId: c, portId: 'output' },
      target: { nodeId: a, portId: 'input' },
      view,
      ports,
      reconnectingEdgeId: edgeAC,
    }),
  ).toEqual({ type: 'allow' });
  expect(
    exampleConnectionRule({
      source: { nodeId: c, portId: 'output' },
      target: { nodeId: a, portId: 'input' },
      view,
      ports,
    }),
  ).toMatchObject({ type: 'deny', reason: { code: 'CYCLE' } });
  kernel.transact((tx) => {
    tx.edges.add({
      id: edgeId('cd'),
      type: 'flow',
      source: { nodeId: c, portId: 'output' },
      target: { nodeId: d, portId: 'input' },
      data: null,
    });
  });
  const updatedView = kernel.read();
  const updatedPorts = { documentRevision: updatedView.snapshot.revision, generation: 0, nodes: [] };
  expect(
    exampleConnectionRule({
      source: { nodeId: d, portId: 'output' },
      target: { nodeId: c, portId: 'input' },
      view: updatedView,
      ports: updatedPorts,
      reconnectingEdgeId: edgeAC,
    }),
  ).toMatchObject({ type: 'deny', reason: { code: 'CYCLE' } });
});
