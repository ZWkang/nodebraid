import { describe, expect, it } from 'bun:test';

import { edgeId, nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { establishHistoryBaselineCommand, historyPlugin, redoCommand, undoCommand } from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin } from '@nodebraid/plugin-session';
import type { CanvasRenderer } from '@nodebraid/renderer-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createEdgeCommand, interactionPlugin, moveNodesCommand, reconnectEdgeCommand } from '../src';

function createStubRenderer(): CanvasRenderer {
  return {
    focus() {},
    async dispose() {},
    updateDocument() {},
    updateSession() {},
    updateInteraction() {},
    getProjectionSnapshot() {
      return {
        viewport: { x: 0, y: 0, zoom: 1 },
        targetSize: { width: 800, height: 600 },
        visibleWorldRect: { x: 0, y: 0, width: 800, height: 600 },
        documentRevision: 0,
        interactive: false,
      };
    },
    subscribeProjection() {
      return () => {};
    },
    resolveOverlayGeometry() {
      return null;
    },
    hitTest() {
      return null;
    },
    subscribeInput() {
      return () => {};
    },
    capturePointer() {
      return true;
    },
    releasePointer() {},
  };
}

async function setup() {
  const host = createPluginHost();
  const installs = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(portPlugin),
    host.install(createRendererPlugin(() => createStubRenderer())),
    host.install(historyPlugin),
    host.install(interactionPlugin),
  ];
  let services: { kernel: KernelService; commands: CommandService } | undefined;
  const consumer = host.install(
    definePlugin({
      requires: { kernel: kernelService, commands: commandService },
      setup(context) {
        services = context.services;
      },
    }),
  );
  await Promise.all([...installs, consumer].map((i) => i.whenActive()));
  return { host, ...services! };
}

describe('plugin-interaction edge waypoints', () => {
  it('translates waypoints on dual-endpoint move in one undoable commit and preserves waypoints on single-endpoint move', async () => {
    const { host, kernel, commands } = await setup();
    const n1 = nodeId('n1');
    const n2 = nodeId('n2');
    const n3 = nodeId('n3');
    const e12 = edgeId('e12');
    const e23 = edgeId('e23');
    const eLoop = edgeId('e-loop');

    await commands.execute(establishHistoryBaselineCommand, ({ nodes, edges }) => {
      nodes.add({ id: n1, type: 'task', position: { x: 0, y: 0 }, data: null });
      nodes.add({ id: n2, type: 'task', position: { x: 200, y: 0 }, data: null });
      nodes.add({ id: n3, type: 'task', position: { x: 400, y: 0 }, data: null });
      edges.add({
        id: e12,
        type: 'flow',
        source: { nodeId: n1 },
        target: { nodeId: n2 },
        waypoints: [
          { x: 60, y: -40 },
          { x: 140, y: 40 },
        ],
        data: null,
      });
      edges.add({
        id: e23,
        type: 'flow',
        source: { nodeId: n2 },
        target: { nodeId: n3 },
        waypoints: [{ x: 300, y: -30 }],
        data: null,
      });
      edges.add({
        id: eLoop,
        type: 'flow',
        source: { nodeId: n1 },
        target: { nodeId: n1 },
        waypoints: [{ x: 20, y: -80 }],
        data: null,
      });
    });

    // Move n1 and n2 together by (+30, +20):
    // - e12 has BOTH endpoints moved -> waypoints translate by (+30, +20)
    // - eLoop is a self-loop on n1 (both endpoints on n1) -> waypoints translate by (+30, +20)
    // - e23 has ONLY source moved -> waypoints stay untouched
    const commit = await commands.execute(moveNodesCommand, {
      moves: [
        { nodeId: n1, basePosition: { x: 0, y: 0 }, position: { x: 30, y: 20 } },
        { nodeId: n2, basePosition: { x: 200, y: 0 }, position: { x: 230, y: 20 } },
      ],
    });
    expect(commit).not.toBeNull();
    expect(kernel.read().query.getEdge(e12)!.waypoints).toEqual([
      { x: 90, y: -20 },
      { x: 170, y: 60 },
    ]);
    expect(kernel.read().query.getEdge(eLoop)!.waypoints).toEqual([{ x: 50, y: -60 }]);
    expect(kernel.read().query.getEdge(e23)!.waypoints).toEqual([{ x: 300, y: -30 }]);

    // Single-step Undo restores both node positions AND original waypoints.
    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getNode(n1)!.position).toEqual({ x: 0, y: 0 });
    expect(kernel.read().query.getNode(n2)!.position).toEqual({ x: 200, y: 0 });
    expect(kernel.read().query.getEdge(e12)!.waypoints).toEqual([
      { x: 60, y: -40 },
      { x: 140, y: 40 },
    ]);
    expect(kernel.read().query.getEdge(eLoop)!.waypoints).toEqual([{ x: 20, y: -80 }]);
    expect(kernel.read().query.getEdge(e23)!.waypoints).toEqual([{ x: 300, y: -30 }]);

    // Redo re-applies atomically.
    await commands.execute(redoCommand, undefined);
    expect(kernel.read().query.getEdge(e12)!.waypoints).toEqual([
      { x: 90, y: -20 },
      { x: 170, y: 60 },
    ]);

    // Zero-delta move remains a net-zero no-op.
    const noOp = await commands.execute(moveNodesCommand, {
      moves: [
        { nodeId: n1, basePosition: { x: 30, y: 20 }, position: { x: 30, y: 20 } },
        { nodeId: n2, basePosition: { x: 230, y: 20 }, position: { x: 230, y: 20 } },
      ],
    });
    expect(noOp).toBeNull();

    await host.dispose();
  });

  it('clears manual waypoints atomically on reconnectEdgeCommand and restores them on single-step Undo', async () => {
    const { host, kernel, commands } = await setup();
    const n1 = nodeId('n1');
    const n2 = nodeId('n2');
    const n3 = nodeId('n3');
    const e1 = edgeId('e1');

    await commands.execute(establishHistoryBaselineCommand, ({ nodes, edges }) => {
      nodes.add({ id: n1, type: 'task', position: { x: 0, y: 0 }, data: null });
      nodes.add({ id: n2, type: 'task', position: { x: 200, y: 0 }, data: null });
      nodes.add({ id: n3, type: 'task', position: { x: 400, y: 0 }, data: null });
      edges.add({
        id: e1,
        type: 'flow',
        source: { nodeId: n1 },
        target: { nodeId: n2 },
        waypoints: [{ x: 100, y: -50 }],
        data: 'keep-me',
      });
    });

    // Reconnecting to the same endpoints is a no-op and preserves waypoints.
    const same = await commands.execute(reconnectEdgeCommand, {
      edgeId: e1,
      baseSource: { nodeId: n1 },
      baseTarget: { nodeId: n2 },
      source: { nodeId: n1, role: 'source' },
      target: { nodeId: n2, role: 'target' },
    });
    expect(same).toBeNull();
    expect(kernel.read().query.getEdge(e1)!.waypoints).toEqual([{ x: 100, y: -50 }]);

    // Reconnecting target to n3 clears waypoints atomically while keeping opaque data.
    const reconnected = await commands.execute(reconnectEdgeCommand, {
      edgeId: e1,
      baseSource: { nodeId: n1 },
      baseTarget: { nodeId: n2 },
      source: { nodeId: n1, role: 'source' },
      target: { nodeId: n3, role: 'target' },
    });
    expect(reconnected).not.toBeNull();
    const updated = kernel.read().query.getEdge(e1)!;
    expect(updated.target).toEqual({ nodeId: n3 });
    expect(updated.data).toBe('keep-me');
    expect(updated.waypoints).toBeUndefined();
    expect('waypoints' in updated).toBeFalse();

    // Single-step Undo restores both original target AND original waypoints.
    await commands.execute(undoCommand, undefined);
    const undone = kernel.read().query.getEdge(e1)!;
    expect(undone.target).toEqual({ nodeId: n2 });
    expect(undone.waypoints).toEqual([{ x: 100, y: -50 }]);

    // createEdgeCommand preserves optional waypoints.
    const e2 = edgeId('e2');
    await commands.execute(createEdgeCommand, {
      edge: {
        id: e2,
        type: 'flow',
        source: { nodeId: n2 },
        target: { nodeId: n3 },
        waypoints: [{ x: 300, y: 20 }],
        data: null,
      },
      source: { nodeId: n2, role: 'source' },
      target: { nodeId: n3, role: 'target' },
    });
    expect(kernel.read().query.getEdge(e2)!.waypoints).toEqual([{ x: 300, y: 20 }]);

    // createEdgeCommand rejects sparse or exotic-length waypoint arrays.
    const sparse = [{ x: 1, y: 2 }];
    delete sparse[0];
    await expect(
      commands.execute(createEdgeCommand, {
        edge: {
          id: edgeId('e-sparse'),
          type: 'flow',
          source: { nodeId: n2 },
          target: { nodeId: n3 },
          waypoints: sparse,
          data: null,
        },
        source: { nodeId: n2, role: 'source' },
        target: { nodeId: n3, role: 'target' },
      }),
    ).rejects.toThrow('Create Edge Command input is invalid.');

    const negativeLength = new Proxy([] as Array<{ x: number; y: number }>, {
      get(target, prop, receiver) {
        if (prop === 'length') return -1;
        return Reflect.get(target, prop, receiver);
      },
    });
    await expect(
      commands.execute(createEdgeCommand, {
        edge: {
          id: edgeId('e-neg-len'),
          type: 'flow',
          source: { nodeId: n2 },
          target: { nodeId: n3 },
          waypoints: negativeLength,
          data: null,
        },
        source: { nodeId: n2, role: 'source' },
        target: { nodeId: n3, role: 'target' },
      }),
    ).rejects.toThrow('Create Edge Command input is invalid.');

    await host.dispose();
  });
});
