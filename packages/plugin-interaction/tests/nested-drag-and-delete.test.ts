import { expect, test } from 'bun:test';

import type { DiagnosticEvent, DiagnosticFault } from '@nodebraid/diagnostics';
import type { InteractionProjection, NodeDragInteractionProjection } from '@nodebraid/interaction-api';
import { edgeId, nodeId, type Point } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import {
  historyPlugin,
  historyService,
  redoCommand,
  undoCommand,
  type HistoryService,
} from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  RendererDocumentUpdate,
  RendererInput,
  RendererInputListener,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { deleteSelectionCommand, interactionPlugin, moveNodesCommand, type InteractionConfig } from '../src';

test('dragging a parent node moves all transitive descendants in lockstep, translates internal waypoints, and undoes in one step', async () => {
  const { commands, history, host, kernel, renderer, session } = await activateNestedRuntime();
  const groupZ = nodeId('group-z');
  const subM = nodeId('sub-m');
  const leafA = nodeId('leaf-a');
  const leafB = nodeId('leaf-b');
  const outsider = nodeId('outsider');
  const internalEdge = edgeId('edge-internal');
  const crossEdge = edgeId('edge-cross');

  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: groupZ,
      type: 'group',
      position: { x: 0, y: 0 },
      size: { width: 320, height: 240 },
      data: null,
    });
    transaction.nodes.add({
      id: subM,
      type: 'group',
      position: { x: 20, y: 20 },
      size: { width: 220, height: 160 },
      parentId: groupZ,
      data: null,
    });
    transaction.nodes.add({
      id: leafA,
      type: 'task',
      position: { x: 40, y: 50 },
      size: { width: 60, height: 40 },
      parentId: subM,
      data: null,
    });
    transaction.nodes.add({
      id: leafB,
      type: 'task',
      position: { x: 140, y: 50 },
      size: { width: 60, height: 40 },
      parentId: subM,
      data: null,
    });
    transaction.nodes.add({
      id: outsider,
      type: 'task',
      position: { x: 420, y: 50 },
      size: { width: 60, height: 40 },
      data: null,
    });
    transaction.edges.add({
      id: internalEdge,
      type: 'flow',
      source: { nodeId: leafA },
      target: { nodeId: leafB },
      waypoints: [{ x: 120, y: 70 }],
      data: null,
    });
    transaction.edges.add({
      id: crossEdge,
      type: 'flow',
      source: { nodeId: leafB },
      target: { nodeId: outsider },
      waypoints: [{ x: 300, y: 70 }],
      data: null,
    });
  });

  const before = kernel.read().snapshot;
  const historyBefore = history.getSnapshot();
  renderer.hit = { type: 'node', nodeId: groupZ, worldPoint: { x: 10, y: 10 } };
  renderer.emit(pointerInput('pointer.down', 10, 10));
  renderer.emit(pointerInput('pointer.move', 45, 35));

  const preview = renderer.interactions.at(-1) as NodeDragInteractionProjection | null;
  expect(preview?.type).toBe('node-drag');
  expect(preview?.nodes).toEqual([
    { nodeId: groupZ, basePosition: { x: 0, y: 0 }, position: { x: 35, y: 25 } },
    { nodeId: leafA, basePosition: { x: 40, y: 50 }, position: { x: 75, y: 75 } },
    { nodeId: leafB, basePosition: { x: 140, y: 50 }, position: { x: 175, y: 75 } },
    { nodeId: subM, basePosition: { x: 20, y: 20 }, position: { x: 55, y: 45 } },
  ]);

  renderer.emit(pointerInput('pointer.up', 45, 35));
  await nextTask();

  const after = kernel.read();
  expect(after.snapshot.revision).toBe(before.revision + 1);
  expect(after.query.getNode(groupZ)?.position).toEqual({ x: 35, y: 25 });
  expect(after.query.getNode(subM)?.position).toEqual({ x: 55, y: 45 });
  expect(after.query.getNode(leafA)?.position).toEqual({ x: 75, y: 75 });
  expect(after.query.getNode(leafB)?.position).toEqual({ x: 175, y: 75 });
  expect(after.query.getNode(outsider)?.position).toEqual({ x: 420, y: 50 });
  expect(after.query.getEdge(internalEdge)?.waypoints).toEqual([{ x: 155, y: 95 }]);
  expect(after.query.getEdge(crossEdge)?.waypoints).toEqual([{ x: 300, y: 70 }]);
  expect(session.getSnapshot().selection).toEqual({ nodeIds: [groupZ], edgeIds: [] });
  expect(history.getSnapshot().undoCount).toBe(historyBefore.undoCount + 1);

  await commands.execute(undoCommand, undefined);
  expect(kernel.read().snapshot.nodes).toEqual(before.nodes);
  expect(kernel.read().snapshot.edges).toEqual(before.edges);

  await commands.execute(redoCommand, undefined);
  expect(kernel.read().query.getNode(groupZ)?.position).toEqual({ x: 35, y: 25 });
  expect(kernel.read().query.getNode(leafA)?.position).toEqual({ x: 75, y: 75 });
  await host.dispose();
});

test('selecting both parent and descendant moves each node once with zero double-offset, while dragging a child moves only the child', async () => {
  const { host, kernel, renderer, session } = await activateNestedRuntime();
  const groupZ = nodeId('group-z');
  const subM = nodeId('sub-m');
  const leafA = nodeId('leaf-a');

  kernel.transact((transaction) => {
    transaction.nodes.add({ id: groupZ, type: 'group', position: { x: 0, y: 0 }, data: null });
    transaction.nodes.add({ id: subM, type: 'group', position: { x: 20, y: 20 }, parentId: groupZ, data: null });
    transaction.nodes.add({ id: leafA, type: 'task', position: { x: 40, y: 40 }, parentId: subM, data: null });
  });

  // Parent + child + grandchild all selected together
  session.setSelection({ nodeIds: [groupZ, leafA, subM], edgeIds: [] });
  renderer.hit = { type: 'node', nodeId: leafA, worldPoint: { x: 45, y: 45 } };
  renderer.emit(pointerInput('pointer.down', 45, 45));
  renderer.emit(pointerInput('pointer.move', 95, 75));
  const preview = renderer.interactions.at(-1) as NodeDragInteractionProjection | null;
  expect(preview?.nodes).toEqual([
    { nodeId: groupZ, basePosition: { x: 0, y: 0 }, position: { x: 50, y: 30 } },
    { nodeId: leafA, basePosition: { x: 40, y: 40 }, position: { x: 90, y: 70 } },
    { nodeId: subM, basePosition: { x: 20, y: 20 }, position: { x: 70, y: 50 } },
  ]);
  renderer.emit(pointerInput('pointer.up', 95, 75));
  await nextTask();

  expect(kernel.read().query.getNode(groupZ)?.position).toEqual({ x: 50, y: 30 });
  expect(kernel.read().query.getNode(subM)?.position).toEqual({ x: 70, y: 50 });
  expect(kernel.read().query.getNode(leafA)?.position).toEqual({ x: 90, y: 70 });

  // Dragging leafA alone moves only leafA
  session.setSelection({ nodeIds: [leafA], edgeIds: [] });
  renderer.hit = { type: 'node', nodeId: leafA, worldPoint: { x: 95, y: 75 } };
  renderer.emit(pointerInput('pointer.down', 95, 75));
  renderer.emit(pointerInput('pointer.move', 115, 85));
  renderer.emit(pointerInput('pointer.up', 115, 85));
  await nextTask();

  expect(kernel.read().query.getNode(groupZ)?.position).toEqual({ x: 50, y: 30 });
  expect(kernel.read().query.getNode(subM)?.position).toEqual({ x: 70, y: 50 });
  expect(kernel.read().query.getNode(leafA)?.position).toEqual({ x: 110, y: 80 });

  // Dragging subM alone moves subM + leafA while groupZ stays fixed
  session.setSelection({ nodeIds: [subM], edgeIds: [] });
  renderer.hit = { type: 'node', nodeId: subM, worldPoint: { x: 75, y: 55 } };
  renderer.emit(pointerInput('pointer.down', 75, 55));
  renderer.emit(pointerInput('pointer.move', 85, 65));
  renderer.emit(pointerInput('pointer.up', 85, 65));
  await nextTask();

  expect(kernel.read().query.getNode(groupZ)?.position).toEqual({ x: 50, y: 30 });
  expect(kernel.read().query.getNode(subM)?.position).toEqual({ x: 80, y: 60 });
  expect(kernel.read().query.getNode(leafA)?.position).toEqual({ x: 120, y: 90 });

  await host.dispose();
});

test('nested drag respects gridSnap relative to anchor and programmatic moveNodesCommand remains explicit', async () => {
  const { commands, host, kernel, renderer } = await activateNestedRuntime({
    interaction: { gridSnap: { enabled: true, step: 20 } },
  });
  const parentId = nodeId('snap-parent');
  const childId = nodeId('snap-child');

  kernel.transact((transaction) => {
    transaction.nodes.add({ id: parentId, type: 'group', position: { x: 5, y: 10 }, data: null });
    transaction.nodes.add({ id: childId, type: 'task', position: { x: 25, y: 30 }, parentId, data: null });
  });

  // Interactive drag snaps anchor from (5 + 12 = 17 -> 20, delta +15) and shifts child by +15
  renderer.hit = { type: 'node', nodeId: parentId, worldPoint: { x: 5, y: 10 } };
  renderer.emit(pointerInput('pointer.down', 5, 10));
  renderer.emit(pointerInput('pointer.move', 17, 26));
  renderer.emit(pointerInput('pointer.up', 17, 26));
  await nextTask();

  expect(kernel.read().query.getNode(parentId)?.position).toEqual({ x: 20, y: 20 });
  expect(kernel.read().query.getNode(childId)?.position).toEqual({ x: 40, y: 40 });

  // Programmatic moveNodesCommand only moves the explicitly specified parent node
  await commands.execute(moveNodesCommand, {
    moves: [{ nodeId: parentId, basePosition: { x: 20, y: 20 }, position: { x: 100, y: 100 } }],
  });
  expect(kernel.read().query.getNode(parentId)?.position).toEqual({ x: 100, y: 100 });
  expect(kernel.read().query.getNode(childId)?.position).toEqual({ x: 40, y: 40 });

  await host.dispose();
});

test.each([
  'descendant-moved',
  'descendant-deleted',
  'descendant-reparented-out',
  'descendant-reparented-within',
  'parent-reparented',
  'new-child-added-under-parent',
  'new-child-added-under-descendant',
  'external-node-reparented-into-parent',
] as const)('active nested drag cancels as stale on concurrent %s commit', async (scenario) => {
  const events: DiagnosticEvent[] = [];
  const { host, kernel, renderer } = await activateNestedRuntime({ events });
  const outer = nodeId('outer');
  const parent = nodeId('parent');
  const child = nodeId('child');
  const grandchild = nodeId('grandchild');
  const external = nodeId('external');

  kernel.transact((transaction) => {
    transaction.nodes.add({ id: outer, type: 'group', position: { x: 0, y: 0 }, data: null });
    transaction.nodes.add({ id: parent, type: 'group', position: { x: 10, y: 10 }, data: null });
    transaction.nodes.add({ id: child, type: 'group', position: { x: 20, y: 20 }, parentId: parent, data: null });
    transaction.nodes.add({ id: grandchild, type: 'task', position: { x: 30, y: 30 }, parentId: child, data: null });
    transaction.nodes.add({ id: external, type: 'task', position: { x: 300, y: 300 }, data: null });
  });

  renderer.hit = { type: 'node', nodeId: parent, worldPoint: { x: 15, y: 15 } };
  renderer.emit(pointerInput('pointer.down', 15, 15));
  renderer.emit(pointerInput('pointer.move', 55, 45));
  expect(renderer.interactions.at(-1)?.type).toBe('node-drag');

  kernel.transact((transaction) => {
    switch (scenario) {
      case 'descendant-moved': {
        const target = transaction.query.getNode(grandchild)!;
        transaction.nodes.replace(grandchild, { ...target, position: { x: 31, y: 30 } });
        break;
      }
      case 'descendant-deleted':
        transaction.nodes.remove(grandchild);
        break;
      case 'descendant-reparented-out': {
        const target = transaction.query.getNode(grandchild)!;
        transaction.nodes.replace(grandchild, {
          id: target.id,
          type: target.type,
          position: target.position,
          data: target.data,
        });
        break;
      }
      case 'descendant-reparented-within': {
        const target = transaction.query.getNode(grandchild)!;
        transaction.nodes.replace(grandchild, { ...target, parentId: parent });
        break;
      }
      case 'parent-reparented': {
        const target = transaction.query.getNode(parent)!;
        transaction.nodes.replace(parent, { ...target, parentId: outer });
        break;
      }
      case 'new-child-added-under-parent':
        transaction.nodes.add({
          id: nodeId('late-child'),
          type: 'task',
          position: { x: 25, y: 25 },
          parentId: parent,
          data: null,
        });
        break;
      case 'new-child-added-under-descendant':
        transaction.nodes.add({
          id: nodeId('late-grandchild'),
          type: 'task',
          position: { x: 35, y: 35 },
          parentId: grandchild,
          data: null,
        });
        break;
      case 'external-node-reparented-into-parent': {
        const target = transaction.query.getNode(external)!;
        transaction.nodes.replace(external, { ...target, parentId: parent });
        break;
      }
    }
  });

  expect(renderer.interactions.at(-1)).toBeNull();
  expect(renderer.releasedPointers).toContain(1);
  expect(
    events.some(
      (event) =>
        event.name === 'nodebraid.plugin.interaction.gesture.cancelled' &&
        event.attributes?.gestureType === 'node-drag' &&
        event.attributes?.reason === 'stale',
    ),
  ).toBe(true);

  const revisionAfterCancel = kernel.read().snapshot.revision;
  renderer.emit(pointerInput('pointer.up', 55, 45));
  await nextTask();
  expect(kernel.read().snapshot.revision).toBe(revisionAfterCancel);
  expect(kernel.read().query.getNode(parent)?.position).toEqual({ x: 10, y: 10 });
  await host.dispose();
});

test('unrelated commits and non-position data edits on descendants do not cancel an active nested drag', async () => {
  const events: DiagnosticEvent[] = [];
  const { host, kernel, renderer } = await activateNestedRuntime({ events });
  const parent = nodeId('parent');
  const child = nodeId('child');
  const unrelated = nodeId('unrelated');

  kernel.transact((transaction) => {
    transaction.nodes.add({ id: parent, type: 'group', position: { x: 10, y: 10 }, data: null });
    transaction.nodes.add({ id: child, type: 'task', position: { x: 30, y: 30 }, parentId: parent, data: 'v1' });
    transaction.nodes.add({ id: unrelated, type: 'task', position: { x: 400, y: 400 }, data: null });
  });

  renderer.hit = { type: 'node', nodeId: parent, worldPoint: { x: 15, y: 15 } };
  renderer.emit(pointerInput('pointer.down', 15, 15));
  renderer.emit(pointerInput('pointer.move', 45, 35));

  // Unrelated node moves and child data changes without moving or changing parentId
  kernel.transact((transaction) => {
    const other = transaction.query.getNode(unrelated)!;
    transaction.nodes.replace(unrelated, { ...other, position: { x: 450, y: 450 } });
    const descendant = transaction.query.getNode(child)!;
    transaction.nodes.replace(child, { ...descendant, data: 'v2' });
  });

  expect(renderer.interactions.at(-1)?.type).toBe('node-drag');
  renderer.emit(pointerInput('pointer.up', 45, 35));
  await nextTask();

  expect(kernel.read().query.getNode(parent)?.position).toEqual({ x: 40, y: 30 });
  expect(kernel.read().query.getNode(child)?.position).toEqual({ x: 60, y: 50 });
  expect(kernel.read().query.getNode(child)?.data).toBe('v2');
  expect(events.filter((event) => event.name === 'nodebraid.plugin.interaction.gesture.cancelled')).toEqual([]);
  await host.dispose();
});

test('deleteSelectionCommand cascade-deletes multi-level subtrees, overlapping selections, and all incident edges with single-step Undo/Redo', async () => {
  const { commands, history, host, kernel, session } = await activateNestedRuntime();
  const rootGroup = nodeId('group-root');
  const subGroup = nodeId('group-sub');
  const leafA = nodeId('leaf-a');
  const leafB = nodeId('leaf-b');
  const survivor = nodeId('survivor');
  const edgeParent = edgeId('edge-parent');
  const edgeInternal = edgeId('edge-internal');
  const edgeCross = edgeId('edge-cross');
  const edgeSelfLoop = edgeId('edge-self');
  const survivorEdge = edgeId('edge-survivor');
  const opaqueData = new Map([['key', 'value']]);

  kernel.transact((transaction) => {
    transaction.nodes.add({ id: rootGroup, type: 'group', position: { x: 0, y: 0 }, data: null });
    transaction.nodes.add({ id: subGroup, type: 'group', position: { x: 10, y: 10 }, parentId: rootGroup, data: null });
    transaction.nodes.add({
      id: leafA,
      type: 'task',
      position: { x: 20, y: 20 },
      parentId: subGroup,
      data: opaqueData,
    });
    transaction.nodes.add({ id: leafB, type: 'task', position: { x: 100, y: 20 }, parentId: rootGroup, data: null });
    transaction.nodes.add({ id: survivor, type: 'task', position: { x: 300, y: 0 }, data: null });
    transaction.edges.add({
      id: edgeParent,
      type: 'flow',
      source: { nodeId: rootGroup },
      target: { nodeId: survivor },
      data: null,
    });
    transaction.edges.add({
      id: edgeInternal,
      type: 'flow',
      source: { nodeId: leafA },
      target: { nodeId: leafB },
      data: null,
    });
    transaction.edges.add({
      id: edgeCross,
      type: 'flow',
      source: { nodeId: leafA },
      target: { nodeId: survivor },
      data: null,
    });
    transaction.edges.add({
      id: edgeSelfLoop,
      type: 'flow',
      source: { nodeId: leafA },
      target: { nodeId: leafA },
      data: null,
    });
    transaction.edges.add({
      id: survivorEdge,
      type: 'flow',
      source: { nodeId: survivor },
      target: { nodeId: survivor },
      data: null,
    });
  });

  // Select both rootGroup and descendant leafA plus an internal edge to verify deduplication
  session.setSelection({ nodeIds: [rootGroup, leafA], edgeIds: [edgeInternal] });
  const evidence = kernel.read().snapshot;
  const historyBefore = history.getSnapshot();

  // Unrelated mutation on survivor must NOT block cascade deletion
  kernel.transact((transaction) => {
    const node = transaction.query.getNode(survivor)!;
    transaction.nodes.replace(survivor, { ...node, position: { x: 350, y: 0 } });
  });
  const afterUnrelated = kernel.read().snapshot;

  const commit = await commands.execute(deleteSelectionCommand, {
    selection: session.getSnapshot().selection,
    evidence,
  });

  expect(commit?.changeSet).toMatchObject({
    origin: 'interaction',
    commandId: deleteSelectionCommand.id,
  });
  expect(kernel.read().snapshot.nodes.map((node) => node.id)).toEqual([survivor]);
  expect(kernel.read().snapshot.edges.map((edge) => edge.id)).toEqual([survivorEdge]);
  expect(session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
  expect(history.getSnapshot().undoCount).toBe(historyBefore.undoCount + 2);

  await commands.execute(undoCommand, undefined);
  expect(kernel.read().snapshot.nodes).toEqual(afterUnrelated.nodes);
  expect(kernel.read().snapshot.edges).toEqual(afterUnrelated.edges);
  expect(kernel.read().query.getNode(leafA)?.data).toBe(opaqueData);
  expect(kernel.read().query.getNode(leafA)?.parentId).toBe(subGroup);
  expect(kernel.read().query.getNode(subGroup)?.parentId).toBe(rootGroup);

  await commands.execute(redoCommand, undefined);
  expect(kernel.read().snapshot.nodes.map((node) => node.id)).toEqual([survivor]);
  expect(kernel.read().snapshot.edges.map((edge) => edge.id)).toEqual([survivorEdge]);
  await host.dispose();
});

test.each([
  'descendant-replaced',
  'descendant-aba',
  'descendant-deleted',
  'descendant-reparented-out',
  'new-child-under-parent',
  'new-child-under-descendant',
  'external-reparented-into-descendant',
  'new-edge-on-descendant',
  'descendant-edge-replaced',
] as const)('deleteSelectionCommand rejects with STALE_SELECTION on concurrent %s', async (scenario) => {
  const { commands, history, host, kernel, session } = await activateNestedRuntime();
  const parent = nodeId('parent');
  const child = nodeId('child');
  const external = nodeId('external');
  const childEdge = edgeId('edge-child');

  kernel.transact((transaction) => {
    transaction.nodes.add({ id: parent, type: 'group', position: { x: 0, y: 0 }, data: null });
    transaction.nodes.add({ id: child, type: 'task', position: { x: 10, y: 10 }, parentId: parent, data: null });
    transaction.nodes.add({ id: external, type: 'task', position: { x: 200, y: 0 }, data: null });
    transaction.edges.add({
      id: childEdge,
      type: 'flow',
      source: { nodeId: child },
      target: { nodeId: external },
      data: null,
    });
  });

  session.setSelection({ nodeIds: [parent], edgeIds: [] });
  const evidence = kernel.read().snapshot;

  switch (scenario) {
    case 'descendant-replaced':
      kernel.transact((transaction) => {
        const target = transaction.query.getNode(child)!;
        transaction.nodes.replace(child, { ...target, position: { x: 15, y: 10 } });
      });
      break;
    case 'descendant-aba': {
      const snapshotChild = kernel.read().query.getNode(child)!;
      const snapshotEdge = kernel.read().query.getEdge(childEdge)!;
      kernel.transact((transaction) => {
        transaction.edges.remove(childEdge);
        transaction.nodes.remove(child);
      });
      kernel.transact((transaction) => {
        transaction.nodes.add(snapshotChild);
        transaction.edges.add(snapshotEdge);
      });
      break;
    }
    case 'descendant-deleted':
      kernel.transact((transaction) => {
        transaction.edges.remove(childEdge);
        transaction.nodes.remove(child);
      });
      break;
    case 'descendant-reparented-out':
      kernel.transact((transaction) => {
        const target = transaction.query.getNode(child)!;
        transaction.nodes.replace(child, {
          id: target.id,
          type: target.type,
          position: target.position,
          data: target.data,
        });
      });
      break;
    case 'new-child-under-parent':
      kernel.transact((transaction) => {
        transaction.nodes.add({
          id: nodeId('late-child'),
          type: 'task',
          position: { x: 30, y: 30 },
          parentId: parent,
          data: null,
        });
      });
      break;
    case 'new-child-under-descendant':
      kernel.transact((transaction) => {
        transaction.nodes.add({
          id: nodeId('late-grandchild'),
          type: 'task',
          position: { x: 30, y: 30 },
          parentId: child,
          data: null,
        });
      });
      break;
    case 'external-reparented-into-descendant':
      kernel.transact((transaction) => {
        const target = transaction.query.getNode(external)!;
        transaction.nodes.replace(external, { ...target, parentId: child });
      });
      break;
    case 'new-edge-on-descendant':
      kernel.transact((transaction) => {
        transaction.edges.add({
          id: edgeId('edge-new'),
          type: 'flow',
          source: { nodeId: external },
          target: { nodeId: child },
          data: null,
        });
      });
      break;
    case 'descendant-edge-replaced':
      kernel.transact((transaction) => {
        const target = transaction.query.getEdge(childEdge)!;
        transaction.edges.replace(childEdge, { ...target, data: 'mutated' });
      });
      break;
  }

  const beforeDelete = kernel.read();
  const historyBefore = history.getSnapshot();
  const selectionBefore = session.getSnapshot().selection;

  await expect(
    commands.execute(deleteSelectionCommand, {
      selection: selectionBefore,
      evidence,
    }),
  ).rejects.toMatchObject({ domain: 'interaction', code: 'STALE_SELECTION' });

  expect(kernel.read()).toBe(beforeDelete);
  expect(history.getSnapshot()).toBe(historyBefore);
  expect(session.getSnapshot().selection).toEqual(selectionBefore);
  await host.dispose();
});

async function activateNestedRuntime(
  options: Readonly<{ events?: DiagnosticEvent[]; faults?: DiagnosticFault[]; interaction?: InteractionConfig }> = {},
): Promise<{
  readonly commands: CommandService;
  readonly history: HistoryService;
  readonly host: ReturnType<typeof createPluginHost>;
  readonly kernel: KernelService;
  readonly renderer: TestRenderer;
  readonly session: SessionService;
}> {
  let commands: CommandService | undefined;
  let history: HistoryService | undefined;
  let kernel: KernelService | undefined;
  let session: SessionService | undefined;
  const renderer = new TestRenderer();
  const consumer = definePlugin({
    requires: {
      commands: commandService,
      history: historyService,
      kernel: kernelService,
      session: sessionService,
    },
    setup(context) {
      commands = context.services.commands;
      history = context.services.history;
      kernel = context.services.kernel;
      session = context.services.session;
    },
  });
  const host = createPluginHost({
    diagnostics: {
      ...(options.events ? { sink: (event) => options.events!.push(event) } : {}),
      ...(options.faults ? { faultReporter: (fault) => options.faults!.push(fault) } : {}),
    },
  });
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(historyPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => renderer)),
    host.install(interactionPlugin, options.interaction),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!commands || !history || !kernel || !session) throw new Error('Expected Runtime services.');
  return { commands, history, host, kernel, renderer, session };
}

class TestRenderer implements CanvasRenderer {
  readonly listeners = new Set<RendererInputListener>();
  readonly interactions: (InteractionProjection | null)[] = [];
  readonly releasedPointers: number[] = [];
  hit: HitResult | null = { type: 'canvas', worldPoint: { x: 0, y: 0 } };

  updateDocument(_update: RendererDocumentUpdate): void {}
  updateSession(_snapshot: SessionSnapshot): void {}
  updateInteraction(projection: InteractionProjection | null): void {
    this.interactions.push(projection);
  }
  getProjectionSnapshot() {
    return Object.freeze({
      viewport: Object.freeze({ x: 0, y: 0, zoom: 1 }),
      targetSize: Object.freeze({ width: 800, height: 600 }),
      visibleWorldRect: Object.freeze({ x: 0, y: 0, width: 800, height: 600 }),
      documentRevision: 0,
      interactive: false,
    });
  }
  subscribeProjection(): () => void {
    return () => {};
  }
  resolveOverlayGeometry() {
    return null;
  }
  subscribeInput(listener: RendererInputListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  hitTest(_point: ScreenPoint): HitResult | null {
    return this.hit;
  }
  capturePointer(_pointerId: number): void {}
  releasePointer(pointerId: number): void {
    this.releasedPointers.push(pointerId);
  }
  focus(): void {}
  setCursor(): void {}
  async dispose(): Promise<void> {}

  emit(input: RendererInput): void {
    for (const listener of Array.from(this.listeners)) listener(input);
  }
}

function pointerInput(type: 'pointer.down' | 'pointer.move' | 'pointer.up', x: number, y: number): RendererInput {
  const point: Point = { x, y };
  return {
    type,
    pointerId: 1,
    pointerType: 'mouse',
    screenPoint: point,
    worldPoint: point,
    button: 'primary',
    pressedButtons: type === 'pointer.up' ? [] : ['primary'],
    modifiers: { alt: false, control: false, meta: false, shift: false },
  };
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
