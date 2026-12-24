import { describe, expect, test } from 'bun:test';

import type { InteractionProjection, NodeDragInteractionProjection } from '@nodebraid/interaction-api';
import { edgeId, nodeId, type Point } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { historyPlugin, redoCommand, undoCommand } from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { nodeEditingPlugin } from '@nodebraid/plugin-node-editing';
import { portPlugin, portService, type PortService } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import type { HitResult, RendererFactory, RendererInput, RendererInputListener } from '@nodebraid/renderer-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  interactionModeService,
  interactionPlugin,
  type ConnectionCanvasDropContext,
  type InteractionConfig,
  type InteractionModeService,
  type NodeEdgeDropContext,
} from '../src';

const noModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: false });

async function createWorkflowHarness(config: InteractionConfig) {
  let inputListener: RendererInputListener | undefined;
  let currentHit: HitResult = { type: 'canvas', worldPoint: { x: 0, y: 0 } };
  const projections: (InteractionProjection | null)[] = [];

  const rendererFactory: RendererFactory<undefined> = () => ({
    updateDocument() {},
    updateSession() {},
    updateInteraction(projection) {
      projections.push(projection);
    },
    updateDecorations() {},
    getProjectionSnapshot() {
      return {
        viewport: { x: 0, y: 0, zoom: 1 },
        targetSize: { width: 800, height: 600 },
        visibleWorldRect: { x: 0, y: 0, width: 800, height: 600 },
        documentRevision: 0,
        interactive: true,
      };
    },
    subscribeProjection() {
      return () => {};
    },
    resolveOverlayGeometry() {
      return null;
    },
    subscribeInput(listener) {
      inputListener = listener;
      return () => {
        inputListener = undefined;
      };
    },
    hitTest() {
      return currentHit;
    },
    capturePointer() {},
    releasePointer() {},
    focus() {},
    setCursor() {},
    async dispose() {},
  });

  const host = createPluginHost();
  await host.install(kernelPlugin).whenActive();
  await host.install(portPlugin).whenActive();
  await host.install(commandPlugin).whenActive();
  await host.install(nodeEditingPlugin).whenActive();
  await host.install(sessionPlugin).whenActive();
  await host.install(createRendererPlugin(rendererFactory)).whenActive();
  await host.install(interactionPlugin, config).whenActive();
  await host.install(historyPlugin).whenActive();

  let services!: {
    kernel: KernelService;
    session: SessionService;
    commands: CommandService;
    ports: PortService;
    mode: InteractionModeService;
  };
  await host
    .install(
      definePlugin({
        name: 'workflow-test-reader',
        requires: {
          kernel: kernelService,
          session: sessionService,
          commands: commandService,
          ports: portService,
          mode: interactionModeService,
        },
        setup(context) {
          services = context.services;
        },
      }),
    )
    .whenActive();

  const emit = (input: RendererInput) => {
    inputListener?.(input);
  };

  const pointer = (type: 'pointer.down' | 'pointer.move' | 'pointer.up', point: Point, hit: HitResult) => {
    currentHit = hit;
    emit({
      type,
      pointerId: 1,
      pointerType: 'mouse',
      screenPoint: point,
      worldPoint: point,
      button: type === 'pointer.move' ? null : 'primary',
      pressedButtons: type === 'pointer.up' ? [] : ['primary'],
      modifiers: noModifiers,
    });
  };

  return {
    host,
    ...services,
    projections,
    pointer,
    flush: () => new Promise((resolve) => setTimeout(resolve, 10)),
  };
}

describe('@nodebraid/plugin-interaction workflow magnetic connect and node drop (ADR-0126)', () => {
  test('magneticRadius snaps to nearest valid port without being shadowed by a closer incompatible port', async () => {
    let edgeSeq = 0;
    const srcNode = nodeId('src');
    const tgtNode = nodeId('tgt');

    const harness = await createWorkflowHarness({
      connectionRule: ({ target }) =>
        target.portId === 'denied-in'
          ? { type: 'deny', reason: { code: 'DENIED', message: 'Denied port' } }
          : { type: 'allow' },
      connection: {
        magneticRadius: 40,
        materializeEdge: ({ source, target }) => ({
          id: edgeId(`e-${++edgeSeq}`),
          type: 'flow',
          source,
          target,
          data: null,
        }),
      },
    });

    harness.ports.register({
      id: 'test-ports',
      definePorts(node) {
        if (node.id === srcNode) return [{ id: 'out', role: 'source', side: 'right', offset: 0.5 }];
        if (node.id === tgtNode) {
          return [
            { id: 'denied-in', role: 'target', side: 'left', offset: 0.2 },
            { id: 'valid-in', role: 'target', side: 'left', offset: 0.8 },
          ];
        }
        return [];
      },
    });

    harness.kernel.transact((tx) => {
      tx.nodes.add({
        id: srcNode,
        type: 'task',
        position: { x: 0, y: 0 },
        size: { width: 100, height: 100 },
        data: null,
      });
      tx.nodes.add({
        id: tgtNode,
        type: 'task',
        position: { x: 200, y: 0 },
        size: { width: 100, height: 100 },
        data: null,
      });
    });

    // Start dragging from src:out at (100, 50)
    harness.pointer(
      'pointer.down',
      { x: 100, y: 50 },
      { type: 'port', nodeId: srcNode, portId: 'out', role: 'source', worldPoint: { x: 100, y: 50 } },
    );

    // Move directly over denied-in (200, 20) — wait: valid-in is at (200, 80), distance 60 > 40.
    // Move to (200, 50): closer to denied-in (dist 30) and valid-in (dist 30) — even if hitTest hits denied-in,
    // magneticRadius=40 finds valid-in and snaps to it!
    harness.pointer(
      'pointer.move',
      { x: 200, y: 45 },
      { type: 'port', nodeId: tgtNode, portId: 'denied-in', role: 'target', worldPoint: { x: 200, y: 45 } },
    );
    const latestPreview = harness.projections[harness.projections.length - 1];
    expect(latestPreview).toMatchObject({
      type: 'connection-preview',
      target: {
        type: 'valid',
        anchor: { nodeId: tgtNode, portId: 'valid-in', role: 'target' },
      },
    });

    // Release on canvas near valid-in (200, 95) -> distance 15 <= 40 -> creates edge to valid-in
    harness.pointer('pointer.up', { x: 200, y: 95 }, { type: 'canvas', worldPoint: { x: 200, y: 95 } });
    await harness.flush();

    expect(harness.kernel.read().snapshot.edges).toHaveLength(1);
    expect(harness.kernel.read().snapshot.edges[0]?.target).toEqual({ nodeId: tgtNode, portId: 'valid-in' });

    await harness.host.dispose();
  });

  test('onDropOnCanvas fires on blank canvas release in edit mode and is suppressed in read-only mode', async () => {
    const drops: ConnectionCanvasDropContext[] = [];
    const srcNode = nodeId('src');

    const harness = await createWorkflowHarness({
      connection: {
        materializeEdge: ({ source, target }) => ({
          id: edgeId('e-1'),
          type: 'flow',
          source,
          target,
          data: null,
        }),
        onDropOnCanvas: (ctx) => drops.push(ctx),
      },
    });

    harness.kernel.transact((tx) => {
      tx.nodes.add({
        id: srcNode,
        type: 'task',
        position: { x: 0, y: 0 },
        size: { width: 100, height: 60 },
        data: null,
      });
    });

    harness.pointer(
      'pointer.down',
      { x: 100, y: 30 },
      { type: 'connection-anchor', nodeId: srcNode, role: 'source', worldPoint: { x: 100, y: 30 } },
    );
    harness.pointer('pointer.move', { x: 320, y: 180 }, { type: 'canvas', worldPoint: { x: 320, y: 180 } });
    harness.pointer('pointer.up', { x: 320, y: 180 }, { type: 'canvas', worldPoint: { x: 320, y: 180 } });

    expect(drops).toHaveLength(1);
    expect(drops[0]).toEqual({
      source: { nodeId: srcNode, role: 'source' },
      worldPoint: { x: 320, y: 180 },
      screenPoint: { x: 320, y: 180 },
      modifiers: noModifiers,
    });

    // Switch to read-only: connection drag cannot start or fire onDropOnCanvas
    harness.mode.set('read-only');
    harness.pointer(
      'pointer.down',
      { x: 100, y: 30 },
      { type: 'connection-anchor', nodeId: srcNode, role: 'source', worldPoint: { x: 100, y: 30 } },
    );
    harness.pointer('pointer.up', { x: 350, y: 200 }, { type: 'canvas', worldPoint: { x: 350, y: 200 } });
    expect(drops).toHaveLength(1);

    await harness.host.dispose();
  });

  test('nodeDrop.reparentToGroup highlights deepest target group, atomically updates position + parentId with 1-step Undo/Redo, and detaches when dragged out', async () => {
    const outerGroup = nodeId('group-outer');
    const innerGroup = nodeId('group-inner');
    const task = nodeId('task-1');

    const harness = await createWorkflowHarness({
      nodeDrop: {
        reparentToGroup: { enabled: true },
      },
    });

    harness.kernel.transact((tx) => {
      tx.nodes.add({
        id: outerGroup,
        type: 'group',
        position: { x: 200, y: 0 },
        size: { width: 300, height: 300 },
        data: null,
      });
      tx.nodes.add({
        id: innerGroup,
        type: 'group',
        parentId: outerGroup,
        position: { x: 240, y: 40 },
        size: { width: 160, height: 160 },
        data: null,
      });
      tx.nodes.add({ id: task, type: 'task', position: { x: 20, y: 20 }, size: { width: 80, height: 40 }, data: null });
    });

    // Drag task into innerGroup
    harness.pointer('pointer.down', { x: 50, y: 40 }, { type: 'node', nodeId: task, worldPoint: { x: 50, y: 40 } });
    harness.pointer('pointer.move', { x: 300, y: 100 }, { type: 'canvas', worldPoint: { x: 300, y: 100 } });

    const dragProjection = harness.projections[harness.projections.length - 1] as NodeDragInteractionProjection;
    expect(dragProjection.type).toBe('node-drag');
    expect(dragProjection.dropTarget).toEqual({ type: 'group', nodeId: innerGroup });

    harness.pointer('pointer.up', { x: 300, y: 100 }, { type: 'canvas', worldPoint: { x: 300, y: 100 } });
    await harness.flush();

    const afterDrop = harness.kernel.read().query.getNode(task)!;
    expect(afterDrop.parentId).toBe(innerGroup);
    expect(afterDrop.position).toEqual({ x: 270, y: 80 });

    // Single-step Undo restores BOTH position and parentId
    await harness.commands.execute(undoCommand, undefined);
    const afterUndo = harness.kernel.read().query.getNode(task)!;
    expect(afterUndo.parentId).toBeUndefined();
    expect(afterUndo.position).toEqual({ x: 20, y: 20 });

    // Single-step Redo reapplies BOTH position and parentId
    await harness.commands.execute(redoCommand, undefined);
    const afterRedo = harness.kernel.read().query.getNode(task)!;
    expect(afterRedo.parentId).toBe(innerGroup);
    expect(afterRedo.position).toEqual({ x: 270, y: 80 });

    // Drag task back out of both groups to blank canvas -> detaches parentId to root
    harness.pointer('pointer.down', { x: 300, y: 100 }, { type: 'node', nodeId: task, worldPoint: { x: 300, y: 100 } });
    harness.pointer('pointer.move', { x: 50, y: 40 }, { type: 'canvas', worldPoint: { x: 50, y: 40 } });
    const detachProjection = harness.projections[harness.projections.length - 1] as NodeDragInteractionProjection;
    expect(detachProjection.dropTarget).toBeUndefined();
    harness.pointer('pointer.up', { x: 50, y: 40 }, { type: 'canvas', worldPoint: { x: 50, y: 40 } });
    await harness.flush();

    expect(harness.kernel.read().query.getNode(task)?.parentId).toBeUndefined();

    await harness.host.dispose();
  });

  test('nodeDrop.onDropOnEdge highlights target edge and invokes callback on single-node drop', async () => {
    const edgeDrops: NodeEdgeDropContext[] = [];
    const a = nodeId('a');
    const b = nodeId('b');
    const insertNode = nodeId('insert');
    const abEdge = edgeId('edge-ab');

    const harness = await createWorkflowHarness({
      nodeDrop: {
        onDropOnEdge: (ctx) => edgeDrops.push(ctx),
      },
    });

    harness.kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 100 }, size: { width: 100, height: 40 }, data: null });
      tx.nodes.add({ id: b, type: 'task', position: { x: 300, y: 100 }, size: { width: 100, height: 40 }, data: null });
      tx.nodes.add({
        id: insertNode,
        type: 'task',
        position: { x: 150, y: 0 },
        size: { width: 80, height: 40 },
        data: null,
      });
      tx.edges.add({ id: abEdge, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    });

    // Edge runs from (100, 120) to (300, 120). Drag insertNode onto (200, 122).
    harness.pointer(
      'pointer.down',
      { x: 180, y: 20 },
      { type: 'node', nodeId: insertNode, worldPoint: { x: 180, y: 20 } },
    );
    harness.pointer('pointer.move', { x: 200, y: 122 }, { type: 'canvas', worldPoint: { x: 200, y: 122 } });

    const dragProjection = harness.projections[harness.projections.length - 1] as NodeDragInteractionProjection;
    expect(dragProjection.dropTarget).toEqual({ type: 'edge', edgeId: abEdge });

    harness.pointer('pointer.up', { x: 200, y: 122 }, { type: 'canvas', worldPoint: { x: 200, y: 122 } });
    await harness.flush();

    expect(edgeDrops).toHaveLength(1);
    expect(edgeDrops[0]).toEqual({
      nodeId: insertNode,
      edgeId: abEdge,
      worldPoint: { x: 200, y: 122 },
      screenPoint: { x: 200, y: 122 },
      modifiers: noModifiers,
    });

    await harness.host.dispose();
  });
});
