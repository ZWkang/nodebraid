import { describe, expect, test } from 'bun:test';

import { describeError, NodeBraidError } from '@nodebraid/diagnostics';
import { edgeId, KernelError, nodeId, type CanvasEdge, type CanvasNode } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import {
  historyPlugin,
  historyService,
  redoCommand,
  undoCommand,
  type HistoryService,
} from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  computeGroupBounds,
  GroupingError,
  groupingPlugin,
  groupNodesCommand,
  reparentNodesCommand,
  ungroupNodeCommand,
} from '../src';

async function setup() {
  const host = createPluginHost();
  const dependencies = [host.install(kernelPlugin), host.install(commandPlugin), host.install(historyPlugin)];
  const grouping = host.install(groupingPlugin);
  let services: { kernel: KernelService; commands: CommandService; history: HistoryService } | undefined;
  const consumer = host.install(
    definePlugin({
      requires: { kernel: kernelService, commands: commandService, history: historyService },
      setup(context) {
        services = context.services;
      },
    }),
  );
  await Promise.all([...dependencies, grouping, consumer].map((installation) => installation.whenActive()));
  if (!services) throw new Error('Expected real Grouping services.');
  return { host, grouping, ...services };
}

function edge(name: string, source: string, target: string): CanvasEdge {
  return {
    id: edgeId(name),
    type: 'flow',
    source: { nodeId: nodeId(source) },
    target: { nodeId: nodeId(target) },
    data: { label: name },
  };
}

function node(name: string, overrides: Partial<Omit<CanvasNode, 'id'>> = {}): CanvasNode {
  return {
    id: nodeId(name),
    type: 'card',
    position: { x: 10, y: 20 },
    size: { width: 140, height: 60 },
    data: { label: name },
    ...overrides,
  };
}

describe('@nodebraid/plugin-grouping', () => {
  describe('computeGroupBounds', () => {
    test('computes frozen world bounds with default, uniform, and per-side padding', () => {
      const a = node('a', { position: { x: -40, y: 30 }, size: { width: 100, height: 50 } });
      const b = node('b', { position: { x: 120, y: -10 }, size: { width: 80, height: 40 } });

      const tight = computeGroupBounds([a, b]);
      expect(tight).toEqual({
        position: { x: -40, y: -10 },
        size: { width: 240, height: 90 },
      });
      expect(Object.isFrozen(tight)).toBe(true);
      expect(Object.isFrozen(tight.position)).toBe(true);
      expect(Object.isFrozen(tight.size)).toBe(true);

      expect(computeGroupBounds([a, b], 16)).toEqual({
        position: { x: -56, y: -26 },
        size: { width: 272, height: 122 },
      });

      expect(computeGroupBounds([a, b], { top: 40, right: 12, bottom: 20, left: 8 })).toEqual({
        position: { x: -48, y: -50 },
        size: { width: 260, height: 150 },
      });

      expect(computeGroupBounds([a], { top: 24 })).toEqual({
        position: { x: -40, y: 6 },
        size: { width: 100, height: 74 },
      });
    });

    test('rejects empty, unsized, or invalid geometry and padding with GroupingError INVALID_INPUT', () => {
      const valid = node('a');
      const unsized: CanvasNode = {
        id: nodeId('unsized'),
        type: 'card',
        position: { x: 0, y: 0 },
        data: null,
      };
      const badPosition = node('bad-pos', { position: { x: Number.NaN, y: 0 } });
      const badSize = node('bad-size', { size: { width: -1, height: 20 } });
      const overflow = node('overflow', {
        position: { x: Number.MAX_VALUE, y: 0 },
        size: { width: Number.MAX_VALUE, height: 10 },
      });

      for (const call of [
        () => computeGroupBounds([]),
        () => computeGroupBounds(null as never),
        () => computeGroupBounds([valid, unsized]),
        () => computeGroupBounds([badPosition]),
        () => computeGroupBounds([badSize]),
        () => computeGroupBounds([overflow]),
        () => computeGroupBounds([valid], -1),
        () => computeGroupBounds([valid], Number.POSITIVE_INFINITY),
        () => computeGroupBounds([valid], { top: -4 }),
        () => computeGroupBounds([valid], null as never),
        () => computeGroupBounds([valid], [] as never),
      ]) {
        let caught: unknown;
        try {
          call();
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(GroupingError);
        expect(caught).toBeInstanceOf(NodeBraidError);
        expect(describeError(caught)).toMatchObject({
          kind: 'nodebraid',
          domain: 'plugin.grouping',
          code: 'INVALID_INPUT',
        });
      }
    });

    test('reads member geometry and padding once and propagates accessor failures', () => {
      let reads = 0;
      const member = {
        id: nodeId('m'),
        type: 'card',
        get position() {
          reads++;
          return { x: 10, y: 20 };
        },
        get size() {
          reads++;
          return { width: 30, height: 40 };
        },
        data: null,
      } as CanvasNode;
      let padReads = 0;
      const padding = {
        get top() {
          padReads++;
          return 10;
        },
        get left() {
          padReads++;
          return 5;
        },
      };
      expect(computeGroupBounds([member], padding)).toEqual({
        position: { x: 5, y: 10 },
        size: { width: 35, height: 50 },
      });
      expect([reads, padReads]).toEqual([2, 2]);

      const failure = new Error('padding getter failed');
      expect(() =>
        computeGroupBounds([node('ok')], {
          get top(): number {
            throw failure;
          },
        }),
      ).toThrow(failure);
    });
  });

  describe('groupNodesCommand', () => {
    test('creates container and reparents only top-level member roots in one atomic Transaction with single-step Undo/Redo', async () => {
      const { host, kernel, commands, history } = await setup();
      try {
        const sub = node('sub', { type: 'group', position: { x: 100, y: 100 }, size: { width: 220, height: 140 } });
        const mid = node('mid', {
          type: 'group',
          position: { x: 120, y: 120 },
          size: { width: 160, height: 100 },
          parentId: sub.id,
        });
        const leaf = node('leaf', { position: { x: 140, y: 140 }, size: { width: 80, height: 40 }, parentId: mid.id });
        const sibling = node('sibling', { position: { x: 360, y: 110 }, size: { width: 100, height: 60 } });
        kernel.transact((tx) => {
          tx.nodes.add(sub);
          tx.nodes.add(mid);
          tx.nodes.add(leaf);
          tx.nodes.add(sibling);
        });

        const snapshot = kernel.read().snapshot;
        const selected = [sub, leaf, sibling];
        const bounds = computeGroupBounds(selected, 20);
        const groupData = { title: 'Outer Subflow' };
        const groupNode: CanvasNode = {
          id: nodeId('outer'),
          type: 'group',
          ...bounds,
          data: groupData,
        };

        const commit = await commands.execute(groupNodesCommand, {
          groupNode,
          nodeIds: [sibling.id, leaf.id, sub.id, sub.id],
          evidence: snapshot,
        });

        expect(commit.after).toBe(kernel.read());
        expect(commit.changeSet.commandId).toBe('grouping.group');
        // Only outer (added), sub (reparented), and sibling (reparented) changed; mid and leaf stayed untouched!
        expect(commit.changeSet.changes.map((change) => change.id)).toEqual([groupNode.id, sibling.id, sub.id]);
        const query = kernel.read().query;
        expect(query.getNode(groupNode.id)).toEqual(groupNode);
        expect(query.getNode(groupNode.id)?.data).toBe(groupData);
        expect(query.getNode(sub.id)?.parentId).toBe(groupNode.id);
        expect(query.getNode(sibling.id)?.parentId).toBe(groupNode.id);
        expect(query.getNode(mid.id)?.parentId).toBe(sub.id);
        expect(query.getNode(leaf.id)?.parentId).toBe(mid.id);
        expect(query.getNode(sub.id)?.position).toEqual(sub.position);
        expect(query.getNode(sibling.id)?.position).toEqual(sibling.position);
        expect(query.getNode(leaf.id)?.position).toEqual(leaf.position);
        expect(history.getSnapshot().canUndo).toBe(true);

        await commands.execute(undoCommand, undefined);
        expect(kernel.read().query.getNode(groupNode.id)).toBeUndefined();
        expect(kernel.read().query.getNode(sub.id)?.parentId).toBeUndefined();
        expect(kernel.read().query.getNode(sibling.id)?.parentId).toBeUndefined();
        expect(kernel.read().query.getNode(leaf.id)?.parentId).toBe(mid.id);

        await commands.execute(redoCommand, undefined);
        expect(kernel.read().query.getNode(groupNode.id)).toEqual(groupNode);
        expect(kernel.read().query.getNode(sub.id)?.parentId).toBe(groupNode.id);
        expect(kernel.read().query.getNode(sibling.id)?.parentId).toBe(groupNode.id);
        expect(kernel.read().query.getNode(leaf.id)?.parentId).toBe(mid.id);
      } finally {
        await host.dispose();
      }
    });

    test('places new container under groupNode.parentId and tolerates unrelated commits', async () => {
      const { host, kernel, commands } = await setup();
      try {
        const outer = node('outer', { type: 'group', position: { x: 0, y: 0 }, size: { width: 400, height: 300 } });
        const a = node('a', { position: { x: 20, y: 20 }, parentId: outer.id });
        const b = node('b', { position: { x: 200, y: 20 }, parentId: outer.id });
        kernel.transact((tx) => {
          tx.nodes.add(outer);
          tx.nodes.add(a);
          tx.nodes.add(b);
        });
        const snapshot = kernel.read().snapshot;

        // Unrelated commit adds another node before grouping executes.
        kernel.transact((tx) => tx.nodes.add(node('unrelated', { position: { x: 900, y: 900 } })));

        const inner: CanvasNode = {
          id: nodeId('inner'),
          type: 'group',
          ...computeGroupBounds([a, b], 10),
          parentId: outer.id,
          data: null,
        };
        await commands.execute(groupNodesCommand, {
          groupNode: inner,
          nodeIds: [a.id, b.id],
          evidence: snapshot,
        });

        expect(kernel.read().query.getNode(inner.id)?.parentId).toBe(outer.id);
        expect(kernel.read().query.getNode(a.id)?.parentId).toBe(inner.id);
        expect(kernel.read().query.getNode(b.id)?.parentId).toBe(inner.id);
      } finally {
        await host.dispose();
      }
    });

    test('rejects TARGET_CONFLICT, CYCLE_DETECTED, and STALE_TARGET without changing Document or History', async () => {
      const { host, kernel, commands, history } = await setup();
      try {
        const a = node('a');
        const mid = node('mid', { parentId: a.id });
        const leaf = node('leaf', { parentId: mid.id });
        const b = node('b');
        kernel.transact((tx) => {
          tx.nodes.add(a);
          tx.nodes.add(mid);
          tx.nodes.add(leaf);
          tx.nodes.add(b);
        });
        const baseSnapshot = kernel.read().snapshot;

        // TARGET_CONFLICT: groupNode.id already exists.
        const viewBeforeConflict = kernel.read();
        const historyBeforeConflict = history.getSnapshot();
        await expect(
          commands.execute(groupNodesCommand, {
            groupNode: { ...node('b'), type: 'group' },
            nodeIds: [a.id],
            evidence: baseSnapshot,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'TARGET_CONFLICT' });
        expect(kernel.read()).toBe(viewBeforeConflict);
        expect(history.getSnapshot()).toBe(historyBeforeConflict);

        // CYCLE_DETECTED: groupNode.parentId is self or descendant of a member.
        await expect(
          commands.execute(groupNodesCommand, {
            groupNode: { ...node('self-group'), parentId: nodeId('self-group') },
            nodeIds: [a.id],
            evidence: baseSnapshot,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'CYCLE_DETECTED' });
        await expect(
          commands.execute(groupNodesCommand, {
            groupNode: { ...node('cyclic-group'), parentId: leaf.id },
            nodeIds: [a.id],
            evidence: baseSnapshot,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'CYCLE_DETECTED' });

        // STALE_TARGET: relied-upon intermediate ancestor changed concurrently.
        kernel.transact((tx) => {
          const currentMid = tx.query.getNode(mid.id)!;
          const { parentId: _removed, ...liftedMid } = currentMid;
          tx.nodes.replace(mid.id, liftedMid);
        });
        const viewAfterMid = kernel.read();
        const historyAfterMid = history.getSnapshot();
        await expect(
          commands.execute(groupNodesCommand, {
            groupNode: node('g1', { type: 'group' }),
            nodeIds: [a.id, leaf.id],
            evidence: baseSnapshot,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'STALE_TARGET' });
        expect(kernel.read()).toBe(viewAfterMid);
        expect(history.getSnapshot()).toBe(historyAfterMid);

        // STALE_TARGET: member changed concurrently.
        const snap2 = kernel.read().snapshot;
        kernel.transact((tx) => {
          const currentA = tx.query.getNode(a.id)!;
          tx.nodes.replace(a.id, { ...currentA, position: { x: 99, y: 99 } });
        });
        await expect(
          commands.execute(groupNodesCommand, {
            groupNode: node('g2', { type: 'group' }),
            nodeIds: [a.id],
            evidence: snap2,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'STALE_TARGET' });

        // STALE_TARGET: groupNode.parentId changed concurrently.
        const snapParent = kernel.read().snapshot;
        kernel.transact((tx) => {
          const currentB = tx.query.getNode(b.id)!;
          tx.nodes.replace(b.id, { ...currentB, position: { x: 44, y: 55 } });
        });
        const viewBeforeStaleParent = kernel.read();
        const historyBeforeStaleParent = history.getSnapshot();
        await expect(
          commands.execute(groupNodesCommand, {
            groupNode: node('g-stale-parent', { type: 'group', parentId: b.id }),
            nodeIds: [a.id],
            evidence: snapParent,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'STALE_TARGET' });
        expect(kernel.read()).toBe(viewBeforeStaleParent);
        expect(history.getSnapshot()).toBe(historyBeforeStaleParent);

        // STALE_TARGET: concurrent ancestor reparenting nests a former top-level member under another member.
        // In evidence: `r1` and `x` are roots, `r2.parentId === x`. Concurrent commit moves `x` under `r1`
        // (`r1 -> x -> r2`), leaving `r1` and `r2` with identical object references.
        const r1 = node('r1', { type: 'group' });
        const x = node('x', { type: 'group' });
        const r2 = node('r2', { parentId: x.id });
        kernel.transact((tx) => {
          tx.nodes.add(r1);
          tx.nodes.add(x);
          tx.nodes.add(r2);
        });
        const raceSnap = kernel.read().snapshot;
        kernel.transact((tx) => tx.nodes.replace(x.id, { ...tx.query.getNode(x.id)!, parentId: r1.id }));
        const viewBeforeRace = kernel.read();
        const historyBeforeRace = history.getSnapshot();
        await expect(
          commands.execute(groupNodesCommand, {
            groupNode: node('g-race', { type: 'group' }),
            nodeIds: [r1.id, r2.id],
            evidence: raceSnap,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'STALE_TARGET' });
        expect(kernel.read()).toBe(viewBeforeRace);
        expect(history.getSnapshot()).toBe(historyBeforeRace);
        expect(kernel.read().query.getNode(r2.id)?.parentId).toBe(x.id);
      } finally {
        await host.dispose();
      }
    });

    test('validates inputs, preserves Kernel errors, cancellation, accessor failures, and command lifecycle', async () => {
      const { host, grouping, kernel, commands } = await setup();
      try {
        const a = node('a');
        kernel.transact((tx) => tx.nodes.add(a));
        const snapshot = kernel.read().snapshot;

        await expect(
          commands.execute(groupNodesCommand, {
            groupNode: node('g1'),
            nodeIds: [],
            evidence: snapshot,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });

        await expect(
          commands.execute(groupNodesCommand, {
            groupNode: node('g1'),
            nodeIds: [nodeId('missing')],
            evidence: snapshot,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });

        // Kernel graph validation error preserved for non-finite position.
        await expect(
          commands.execute(groupNodesCommand, {
            groupNode: { ...node('bad-pos'), position: { x: Number.NaN, y: 0 } },
            nodeIds: [a.id],
            evidence: snapshot,
          }),
        ).rejects.toBeInstanceOf(KernelError);

        // Cancellation reason preserved.
        const reason = new Error('cancelled');
        await expect(
          commands.execute(
            groupNodesCommand,
            { groupNode: node('cancelled'), nodeIds: [a.id], evidence: snapshot },
            { signal: AbortSignal.abort(reason) },
          ),
        ).rejects.toBe(reason);

        // Accessor failure preserved.
        const readFailure = new Error('getter exploded');
        await expect(
          commands.execute(groupNodesCommand, {
            get groupNode(): CanvasNode {
              throw readFailure;
            },
            nodeIds: [a.id],
            evidence: snapshot,
          }),
        ).rejects.toBe(readFailure);

        await grouping.dispose();
        await expect(
          commands.execute(groupNodesCommand, {
            groupNode: node('after-dispose'),
            nodeIds: [a.id],
            evidence: snapshot,
          }),
        ).rejects.toMatchObject({ code: 'COMMAND_NOT_FOUND' });
      } finally {
        await host.dispose();
      }
    });
  });

  describe('ungroupNodeCommand', () => {
    test('lifts direct children to root or enclosing parent while preserving world coordinates and grandchildren, with single-step Undo/Redo', async () => {
      const { host, kernel, commands } = await setup();
      try {
        const outer = node('outer', { type: 'group', position: { x: 0, y: 0 }, size: { width: 500, height: 400 } });
        const inner = node('inner', {
          type: 'group',
          position: { x: 40, y: 50 },
          size: { width: 300, height: 200 },
          parentId: outer.id,
        });
        const sub = node('sub', {
          type: 'group',
          position: { x: 60, y: 70 },
          size: { width: 120, height: 100 },
          parentId: inner.id,
        });
        const grandChild = node('grand', { position: { x: 80, y: 90 }, parentId: sub.id });
        const leafData = { label: 'leaf-opaque' };
        const leaf = node('leaf', { position: { x: 220, y: 110 }, parentId: inner.id, data: leafData });
        kernel.transact((tx) => {
          tx.nodes.add(outer);
          tx.nodes.add(inner);
          tx.nodes.add(sub);
          tx.nodes.add(grandChild);
          tx.nodes.add(leaf);
        });

        // Ungroup nested `inner` -> lifts `sub` and `leaf` to `outer`, keeps `grand` under `sub`.
        const snapInner = kernel.read().snapshot;
        // Unrelated changes to enclosing `outer` and `grand` do not block ungrouping `inner`.
        kernel.transact((tx) => {
          const currentOuter = tx.query.getNode(outer.id)!;
          tx.nodes.replace(outer.id, { ...currentOuter, position: { x: -10, y: -10 } });
          const currentGrand = tx.query.getNode(grandChild.id)!;
          tx.nodes.replace(grandChild.id, { ...currentGrand, position: { x: 85, y: 95 } });
        });

        const commit1 = await commands.execute(ungroupNodeCommand, {
          groupNodeId: inner.id,
          evidence: snapInner,
        });
        expect(commit1.changeSet.commandId).toBe('grouping.ungroup');
        expect(kernel.read().query.getNode(inner.id)).toBeUndefined();
        expect(kernel.read().query.getNode(sub.id)?.parentId).toBe(outer.id);
        expect(kernel.read().query.getNode(sub.id)?.position).toEqual(sub.position);
        expect(kernel.read().query.getNode(leaf.id)?.parentId).toBe(outer.id);
        expect(kernel.read().query.getNode(leaf.id)?.position).toEqual(leaf.position);
        expect(kernel.read().query.getNode(leaf.id)?.data).toBe(leafData);
        expect(kernel.read().query.getNode(grandChild.id)?.parentId).toBe(sub.id);

        await commands.execute(undoCommand, undefined);
        expect(kernel.read().query.getNode(inner.id)).toEqual(inner);
        expect(kernel.read().query.getNode(sub.id)?.parentId).toBe(inner.id);
        expect(kernel.read().query.getNode(leaf.id)?.parentId).toBe(inner.id);

        await commands.execute(redoCommand, undefined);
        expect(kernel.read().query.getNode(inner.id)).toBeUndefined();
        expect(kernel.read().query.getNode(sub.id)?.parentId).toBe(outer.id);

        // Ungroup root-level `outer` -> lifts `sub` and `leaf` to root (`parentId === undefined`).
        const snapOuter = kernel.read().snapshot;
        await commands.execute(ungroupNodeCommand, {
          groupNodeId: outer.id,
          evidence: snapOuter,
        });
        expect(kernel.read().query.getNode(outer.id)).toBeUndefined();
        expect(kernel.read().query.getNode(sub.id)?.parentId).toBeUndefined();
        expect(kernel.read().query.getNode(leaf.id)?.parentId).toBeUndefined();
        expect(kernel.read().query.getNode(sub.id)?.position).toEqual(sub.position);
        expect(kernel.read().query.getNode(leaf.id)?.position).toEqual(leaf.position);
        expect(kernel.read().query.getNode(grandChild.id)?.parentId).toBe(sub.id);

        // Empty container can also be ungrouped cleanly.
        const emptyGroup = node('empty', { type: 'group' });
        kernel.transact((tx) => tx.nodes.add(emptyGroup));
        await commands.execute(ungroupNodeCommand, {
          groupNodeId: emptyGroup.id,
          evidence: kernel.read().snapshot,
        });
        expect(kernel.read().query.getNode(emptyGroup.id)).toBeUndefined();
      } finally {
        await host.dispose();
      }
    });

    test('handles container incident Edges according to removeIncidentEdges and supports single-step Undo/Redo', async () => {
      const { host, kernel, commands, history } = await setup();
      try {
        const group = node('group', { type: 'group' });
        const child = node('child', { position: { x: 40, y: 60 }, parentId: group.id });
        const ext = node('ext', { position: { x: 400, y: 60 } });
        const inEdge = edge('e-in', 'ext', 'group');
        const outEdge = edge('e-out', 'group', 'ext');
        const loopEdge = edge('e-loop', 'group', 'group');
        const childEdge = edge('e-child', 'child', 'ext');
        kernel.transact((tx) => {
          tx.nodes.add(group);
          tx.nodes.add(child);
          tx.nodes.add(ext);
          tx.edges.add(inEdge);
          tx.edges.add(outEdge);
          tx.edges.add(loopEdge);
          tx.edges.add(childEdge);
        });

        const snapshot = kernel.read().snapshot;
        const viewBefore = kernel.read();
        const historyBefore = history.getSnapshot();

        // Default and explicit false reject with TARGET_CONFLICT.
        await expect(
          commands.execute(ungroupNodeCommand, { groupNodeId: group.id, evidence: snapshot }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'TARGET_CONFLICT' });
        await expect(
          commands.execute(ungroupNodeCommand, {
            groupNodeId: group.id,
            removeIncidentEdges: false,
            evidence: snapshot,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'TARGET_CONFLICT' });
        expect(kernel.read()).toBe(viewBefore);
        expect(history.getSnapshot()).toBe(historyBefore);

        // removeIncidentEdges: true removes container incident edges, preserves child edge, lifts child, removes container.
        const commit = await commands.execute(ungroupNodeCommand, {
          groupNodeId: group.id,
          removeIncidentEdges: true,
          evidence: snapshot,
        });
        expect(commit.after).toBe(kernel.read());
        expect(kernel.read().query.getNode(group.id)).toBeUndefined();
        expect(kernel.read().query.getNode(child.id)?.parentId).toBeUndefined();
        expect(kernel.read().query.getNode(child.id)?.position).toEqual(child.position);
        expect(kernel.read().query.getEdge(inEdge.id)).toBeUndefined();
        expect(kernel.read().query.getEdge(outEdge.id)).toBeUndefined();
        expect(kernel.read().query.getEdge(loopEdge.id)).toBeUndefined();
        expect(kernel.read().query.getEdge(childEdge.id)).toEqual(childEdge);

        await commands.execute(undoCommand, undefined);
        expect(kernel.read().query.getNode(group.id)).toEqual(group);
        expect(kernel.read().query.getNode(child.id)?.parentId).toBe(group.id);
        expect(kernel.read().query.getEdge(inEdge.id)).toEqual(inEdge);
        expect(kernel.read().query.getEdge(outEdge.id)).toEqual(outEdge);
        expect(kernel.read().query.getEdge(loopEdge.id)).toEqual(loopEdge);

        await commands.execute(redoCommand, undefined);
        expect(kernel.read().query.getNode(group.id)).toBeUndefined();
        expect(kernel.read().query.getEdge(inEdge.id)).toBeUndefined();
      } finally {
        await host.dispose();
      }
    });

    test.each([
      'container-changed',
      'child-changed',
      'child-added',
      'edge-added',
      'edge-changed',
      'undo-redo',
    ] as const)('rejects STALE_TARGET when %s concurrently without modifying Document or History', async (kind) => {
      const { host, kernel, commands, history } = await setup();
      try {
        const group = node('group', { type: 'group' });
        const child = node('child', { parentId: group.id });
        const ext = node('ext');
        const incident = edge('e1', 'ext', 'group');
        kernel.transact((tx) => {
          tx.nodes.add(group);
          tx.nodes.add(child);
          tx.nodes.add(ext);
          if (kind === 'edge-changed') tx.edges.add(incident);
        });
        const snapshot = kernel.read().snapshot;

        if (kind === 'container-changed') {
          kernel.transact((tx) =>
            tx.nodes.replace(group.id, { ...tx.query.getNode(group.id)!, data: { changed: true } }),
          );
        } else if (kind === 'child-changed') {
          kernel.transact((tx) =>
            tx.nodes.replace(child.id, { ...tx.query.getNode(child.id)!, position: { x: 99, y: 99 } }),
          );
        } else if (kind === 'child-added') {
          kernel.transact((tx) => tx.nodes.add(node('child2', { parentId: group.id })));
        } else if (kind === 'edge-added') {
          kernel.transact((tx) => tx.edges.add(incident));
        } else if (kind === 'edge-changed') {
          kernel.transact((tx) => tx.edges.replace(incident.id, { ...tx.query.getEdge(incident.id)!, data: { v: 2 } }));
        } else if (kind === 'undo-redo') {
          await commands.execute(undoCommand, undefined);
          await commands.execute(redoCommand, undefined);
        }

        const viewBefore = kernel.read();
        const historyBefore = history.getSnapshot();
        await expect(
          commands.execute(ungroupNodeCommand, {
            groupNodeId: group.id,
            removeIncidentEdges: kind === 'edge-changed',
            evidence: snapshot,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'STALE_TARGET' });
        expect(kernel.read()).toBe(viewBefore);
        expect(history.getSnapshot()).toBe(historyBefore);
      } finally {
        await host.dispose();
      }
    });

    test('rejects invalid ungroup inputs and preserves cancellation', async () => {
      const { host, kernel, commands } = await setup();
      try {
        const group = node('group', { type: 'group' });
        kernel.transact((tx) => tx.nodes.add(group));
        const snapshot = kernel.read().snapshot;

        await expect(
          commands.execute(ungroupNodeCommand, { groupNodeId: nodeId('missing'), evidence: snapshot }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });

        await expect(
          commands.execute(ungroupNodeCommand, {
            groupNodeId: group.id,
            removeIncidentEdges: 'yes' as never,
            evidence: snapshot,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });

        const reason = new Error('ungroup cancelled');
        await expect(
          commands.execute(
            ungroupNodeCommand,
            { groupNodeId: group.id, evidence: snapshot },
            { signal: AbortSignal.abort(reason) },
          ),
        ).rejects.toBe(reason);
      } finally {
        await host.dispose();
      }
    });
  });

  describe('reparentNodesCommand', () => {
    test('atomically reparents into container, across containers, and to root preserving world coordinates, identity of unchanged nodes, and single-step Undo/Redo', async () => {
      const { host, kernel, commands, history } = await setup();
      try {
        const g1 = node('g1', { type: 'group', position: { x: 0, y: 0 }, size: { width: 300, height: 200 } });
        const g2 = node('g2', { type: 'group', position: { x: 400, y: 0 }, size: { width: 300, height: 200 } });
        const aData = { label: 'a' };
        const a = node('a', { position: { x: 50, y: 60 }, parentId: g1.id, data: aData });
        const b = node('b', { position: { x: 180, y: 70 } });
        kernel.transact((tx) => {
          tx.nodes.add(g1);
          tx.nodes.add(g2);
          tx.nodes.add(a);
          tx.nodes.add(b);
        });

        // Reparent [a, b] into g1: a already has parentId === g1, so only b changes and a keeps exact reference.
        const aRefBefore = kernel.read().query.getNode(a.id)!;
        const snap1 = kernel.read().snapshot;
        // Unrelated node added before reparent does not block.
        kernel.transact((tx) => tx.nodes.add(node('unrelated', { position: { x: 999, y: 999 } })));

        const commit1 = await commands.execute(reparentNodesCommand, {
          nodeIds: [b.id, a.id, b.id],
          parentId: g1.id,
          evidence: snap1,
        });
        expect(commit1).not.toBeNull();
        expect(commit1?.changeSet.commandId).toBe('grouping.reparent');
        expect(commit1?.changeSet.changes.map((c) => c.id)).toEqual([b.id]);
        expect(kernel.read().query.getNode(a.id)).toBe(aRefBefore);
        expect(kernel.read().query.getNode(b.id)?.parentId).toBe(g1.id);
        expect(kernel.read().query.getNode(b.id)?.position).toEqual(b.position);

        // Net-zero reparent (already under g1) returns null without advancing revision or History.
        const viewBeforeNoop = kernel.read();
        const historyBeforeNoop = history.getSnapshot();
        expect(
          await commands.execute(reparentNodesCommand, {
            nodeIds: [a.id, b.id],
            parentId: g1.id,
            evidence: viewBeforeNoop.snapshot,
          }),
        ).toBeNull();
        expect(kernel.read()).toBe(viewBeforeNoop);
        expect(history.getSnapshot()).toBe(historyBeforeNoop);

        // Move [a, b] across containers g1 -> g2 in one atomic Transaction.
        const commit2 = await commands.execute(reparentNodesCommand, {
          nodeIds: [a.id, b.id],
          parentId: g2.id,
          evidence: kernel.read().snapshot,
        });
        expect(commit2?.changeSet.changes.map((c) => c.id)).toEqual([a.id, b.id]);
        expect(kernel.read().query.getNode(a.id)?.parentId).toBe(g2.id);
        expect(kernel.read().query.getNode(a.id)?.position).toEqual(a.position);
        expect(kernel.read().query.getNode(a.id)?.data).toBe(aData);
        expect(kernel.read().query.getNode(b.id)?.parentId).toBe(g2.id);

        // Lift [a, b] to root level (`parentId: undefined`).
        const commit3 = await commands.execute(reparentNodesCommand, {
          nodeIds: [a.id, b.id],
          parentId: undefined,
          evidence: kernel.read().snapshot,
        });
        expect(commit3).not.toBeNull();
        expect(kernel.read().query.getNode(a.id)?.parentId).toBeUndefined();
        expect(kernel.read().query.getNode(b.id)?.parentId).toBeUndefined();
        expect(kernel.read().query.getNode(a.id)?.position).toEqual(a.position);
        expect(kernel.read().query.getNode(b.id)?.position).toEqual(b.position);

        // Net-zero lift at root returns null.
        expect(
          await commands.execute(reparentNodesCommand, {
            nodeIds: [a.id],
            parentId: undefined,
            evidence: kernel.read().snapshot,
          }),
        ).toBeNull();

        // Single-step Undo/Redo restores previous parentId atomically.
        await commands.execute(undoCommand, undefined);
        expect(kernel.read().query.getNode(a.id)?.parentId).toBe(g2.id);
        expect(kernel.read().query.getNode(b.id)?.parentId).toBe(g2.id);
        await commands.execute(redoCommand, undefined);
        expect(kernel.read().query.getNode(a.id)?.parentId).toBeUndefined();
        expect(kernel.read().query.getNode(b.id)?.parentId).toBeUndefined();
      } finally {
        await host.dispose();
      }
    });

    test('atomically rejects self-reference, direct, multi-hop, and concurrent-ancestry cycles with CYCLE_DETECTED', async () => {
      const { host, kernel, commands, history } = await setup();
      try {
        const a = node('a', { type: 'group' });
        const mid = node('mid', { type: 'group', parentId: a.id });
        const leaf = node('leaf', { parentId: mid.id });
        const other = node('other');
        kernel.transact((tx) => {
          tx.nodes.add(a);
          tx.nodes.add(mid);
          tx.nodes.add(leaf);
          tx.nodes.add(other);
        });
        const snap = kernel.read().snapshot;
        const viewBefore = kernel.read();
        const historyBefore = history.getSnapshot();

        // Self-reference.
        await expect(
          commands.execute(reparentNodesCommand, { nodeIds: [a.id], parentId: a.id, evidence: snap }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'CYCLE_DETECTED' });

        // Direct cycle.
        await expect(
          commands.execute(reparentNodesCommand, { nodeIds: [a.id], parentId: mid.id, evidence: snap }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'CYCLE_DETECTED' });

        // Multi-hop cycle alongside a valid sibling (atomically rejects whole command).
        await expect(
          commands.execute(reparentNodesCommand, { nodeIds: [other.id, a.id], parentId: leaf.id, evidence: snap }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'CYCLE_DETECTED' });

        expect(kernel.read()).toBe(viewBefore);
        expect(history.getSnapshot()).toBe(historyBefore);

        // Concurrent-ancestry cycle: `x` is root, `y` is root, `z` has parent `y`.
        // Capture snapshot, then move `y` under `x` (`x` and `z` keep their exact references!).
        // Now reparenting `x` into `z` must still detect the live cycle x <- y <- z <- x!
        const x = node('x', { type: 'group' });
        const y = node('y', { type: 'group' });
        const z = node('z', { parentId: y.id });
        kernel.transact((tx) => {
          tx.nodes.add(x);
          tx.nodes.add(y);
          tx.nodes.add(z);
        });
        const raceSnap = kernel.read().snapshot;
        kernel.transact((tx) => tx.nodes.replace(y.id, { ...tx.query.getNode(y.id)!, parentId: x.id }));
        const viewBeforeRace = kernel.read();
        const historyBeforeRace = history.getSnapshot();

        await expect(
          commands.execute(reparentNodesCommand, { nodeIds: [x.id], parentId: z.id, evidence: raceSnap }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'CYCLE_DETECTED' });
        expect(kernel.read()).toBe(viewBeforeRace);
        expect(history.getSnapshot()).toBe(historyBeforeRace);
      } finally {
        await host.dispose();
      }
    });

    test('rejects stale targets and stale parents (including net-zero), validates inputs, and preserves cancellation', async () => {
      const { host, grouping, kernel, commands, history } = await setup();
      try {
        const parent = node('parent', { type: 'group' });
        const child = node('child', { parentId: parent.id });
        const loose = node('loose');
        kernel.transact((tx) => {
          tx.nodes.add(parent);
          tx.nodes.add(child);
          tx.nodes.add(loose);
        });
        const snap1 = kernel.read().snapshot;

        // Modify child concurrently -> even a net-zero reparent to same parent must reject with STALE_TARGET!
        kernel.transact((tx) =>
          tx.nodes.replace(child.id, { ...tx.query.getNode(child.id)!, position: { x: 77, y: 88 } }),
        );
        const viewBefore1 = kernel.read();
        const historyBefore1 = history.getSnapshot();
        await expect(
          commands.execute(reparentNodesCommand, { nodeIds: [child.id], parentId: parent.id, evidence: snap1 }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'STALE_TARGET' });
        expect(kernel.read()).toBe(viewBefore1);
        expect(history.getSnapshot()).toBe(historyBefore1);

        // Modify target parent concurrently -> rejects with STALE_TARGET!
        const snap2 = kernel.read().snapshot;
        kernel.transact((tx) =>
          tx.nodes.replace(parent.id, { ...tx.query.getNode(parent.id)!, position: { x: 12, y: 34 } }),
        );
        await expect(
          commands.execute(reparentNodesCommand, { nodeIds: [loose.id], parentId: parent.id, evidence: snap2 }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'STALE_TARGET' });

        // Invalid inputs.
        const currentSnap = kernel.read().snapshot;
        await expect(
          commands.execute(reparentNodesCommand, { nodeIds: [], parentId: undefined, evidence: currentSnap }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });
        await expect(
          commands.execute(reparentNodesCommand, { nodeIds: [loose.id], evidence: currentSnap } as never),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });
        await expect(
          commands.execute(reparentNodesCommand, {
            nodeIds: [loose.id],
            parentId: null as never,
            evidence: currentSnap,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });
        await expect(
          commands.execute(reparentNodesCommand, {
            nodeIds: [loose.id],
            parentId: nodeId('missing-parent'),
            evidence: currentSnap,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });

        // Cancellation & disposal.
        const reason = new Error('reparent cancelled');
        await expect(
          commands.execute(
            reparentNodesCommand,
            { nodeIds: [loose.id], parentId: parent.id, evidence: currentSnap },
            { signal: AbortSignal.abort(reason) },
          ),
        ).rejects.toBe(reason);

        await grouping.dispose();
        await expect(
          commands.execute(reparentNodesCommand, { nodeIds: [loose.id], parentId: parent.id, evidence: currentSnap }),
        ).rejects.toMatchObject({ code: 'COMMAND_NOT_FOUND' });
      } finally {
        await host.dispose();
      }
    });
  });

  describe('strict array boundary and overflow hardening', () => {
    test('rejects invalid or coercible Proxy .length values and sparse arrays across all array boundaries without committing', async () => {
      const { host, kernel, commands } = await setup();
      try {
        const a = node('a', { position: { x: 0, y: 0 } });
        const b = node('b', { position: { x: 200, y: 0 } });
        const container = node('g', {
          type: 'group',
          position: { x: -10, y: -10 },
          size: { width: 320, height: 100 },
        });
        const containerEdge = edge('e1', 'g', 'b');
        kernel.transact((tx) => {
          tx.nodes.add(a);
          tx.nodes.add(b);
          tx.nodes.add(container);
          tx.edges.add(containerEdge);
        });
        const snapshot = kernel.read().snapshot;
        const revisionBefore = snapshot.revision;

        let valueOfCalls = 0;
        const badLengths: unknown[] = [
          -1,
          -0.5,
          0.5,
          Number.NaN,
          Number.POSITIVE_INFINITY,
          0x1_0000_0000,
          '1',
          '0',
          '',
          null,
          false,
          1n,
          Symbol('len'),
          {
            valueOf() {
              valueOfCalls += 1;
              return 1;
            },
          },
        ];

        const makeBadLengthProxy = <T>(items: readonly T[], badLength: unknown): readonly T[] =>
          new Proxy([...items], {
            get(target, property, receiver) {
              if (property === 'length') return badLength;
              return Reflect.get(target, property, receiver);
            },
          });

        for (const badLength of badLengths) {
          expect(() => computeGroupBounds(makeBadLengthProxy([a], badLength))).toThrow(
            expect.objectContaining({ domain: 'plugin.grouping', code: 'INVALID_INPUT' }),
          );

          await expect(
            commands.execute(groupNodesCommand, {
              groupNode: node('g-new', { type: 'group', position: { x: 0, y: 0 } }),
              nodeIds: makeBadLengthProxy([a.id], badLength),
              evidence: snapshot,
            }),
          ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });

          await expect(
            commands.execute(reparentNodesCommand, {
              nodeIds: makeBadLengthProxy([a.id], badLength),
              parentId: container.id,
              evidence: snapshot,
            }),
          ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });

          await expect(
            commands.execute(groupNodesCommand, {
              groupNode: node('g-ev-nodes', { type: 'group', position: { x: 0, y: 0 } }),
              nodeIds: [a.id],
              evidence: {
                ...snapshot,
                nodes: makeBadLengthProxy(snapshot.nodes, badLength),
              },
            }),
          ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });

          await expect(
            commands.execute(ungroupNodeCommand, {
              groupNodeId: container.id,
              removeIncidentEdges: false,
              evidence: {
                ...snapshot,
                edges: makeBadLengthProxy(snapshot.edges, badLength),
              },
            }),
          ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });
        }

        expect(valueOfCalls).toBe(0);

        const makeSparseWithProto = <T>(protoElement: T): readonly T[] => {
          const sparse = new Array<T>(1);
          Object.setPrototypeOf(sparse, Object.assign(Object.create(Array.prototype), { 0: protoElement }));
          return sparse;
        };

        expect(() => computeGroupBounds(makeSparseWithProto(a))).toThrow(
          expect.objectContaining({ domain: 'plugin.grouping', code: 'INVALID_INPUT' }),
        );
        await expect(
          commands.execute(groupNodesCommand, {
            groupNode: node('g-sparse', { type: 'group', position: { x: 0, y: 0 } }),
            nodeIds: makeSparseWithProto(a.id),
            evidence: snapshot,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });
        await expect(
          commands.execute(reparentNodesCommand, {
            nodeIds: makeSparseWithProto(a.id),
            parentId: container.id,
            evidence: snapshot,
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });
        await expect(
          commands.execute(groupNodesCommand, {
            groupNode: node('g-sparse-ev-nodes', { type: 'group', position: { x: 0, y: 0 } }),
            nodeIds: [a.id],
            evidence: {
              ...snapshot,
              nodes: makeSparseWithProto(a),
            },
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });
        await expect(
          commands.execute(ungroupNodeCommand, {
            groupNodeId: container.id,
            removeIncidentEdges: true,
            evidence: {
              ...snapshot,
              edges: makeSparseWithProto(containerEdge),
            },
          }),
        ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });

        expect(kernel.read().snapshot.revision).toBe(revisionBefore);
        expect(kernel.read().query.getNode(nodeId('g-new'))).toBeUndefined();
      } finally {
        await host.dispose();
      }
    });

    test('computeGroupBounds rejects padded output whose right or bottom edge overflows finite range', () => {
      const rightEdgeNode = node('huge-x', { position: { x: 1e308, y: 0 }, size: { width: 0, height: 10 } });
      expect(() => computeGroupBounds([rightEdgeNode], { right: 1e308 })).toThrow(
        expect.objectContaining({ domain: 'plugin.grouping', code: 'INVALID_INPUT' }),
      );

      const bottomEdgeNode = node('huge-y', { position: { x: 0, y: 1e308 }, size: { width: 10, height: 0 } });
      expect(() => computeGroupBounds([bottomEdgeNode], { bottom: 1e308 })).toThrow(
        expect.objectContaining({ domain: 'plugin.grouping', code: 'INVALID_INPUT' }),
      );
    });

    test('computeGroupBounds avoids float64 absorption and rounds outward without losing exact representable results', () => {
      // Float64 absorption: 1e20 + 140 === 1e20 in IEEE-754 float64.
      const huge = node('huge', {
        position: { x: 1e20, y: 1e20 },
        size: { width: 140, height: 60 },
      });
      expect(computeGroupBounds([huge])).toEqual({
        position: { x: 1e20, y: 1e20 },
        size: { width: 140, height: 60 },
      });

      // Downward width rounding: 1 - (-(2**53)) = 2**53 + 1 must round up to 2**53 + 2 so x + width >= 1.
      const farNegX = node('far-neg-x', { position: { x: -(2 ** 53), y: 0 }, size: { width: 0, height: 0 } });
      const posOneX = node('pos-one-x', { position: { x: 1, y: 0 }, size: { width: 0, height: 0 } });
      expect(computeGroupBounds([farNegX, posOneX])).toEqual({
        position: { x: -(2 ** 53), y: 0 },
        size: { width: 2 ** 53 + 2, height: 0 },
      });

      const farNegY = node('far-neg-y', { position: { x: 0, y: -(2 ** 53) }, size: { width: 0, height: 0 } });
      const posOneY = node('pos-one-y', { position: { x: 0, y: 1 }, size: { width: 0, height: 0 } });
      expect(computeGroupBounds([farNegY, posOneY])).toEqual({
        position: { x: 0, y: -(2 ** 53) },
        size: { width: 0, height: 2 ** 53 + 2 },
      });

      // Upward start rounding: (2**53 + 2) - 1 = 2**53 + 1 must round down to 2**53, and width must cover to 2**53 + 2.
      const highX = node('high-x', { position: { x: 2 ** 53 + 2, y: 2 ** 53 + 2 }, size: { width: 0, height: 0 } });
      expect(computeGroupBounds([highX], { left: 1, top: 1 })).toEqual({
        position: { x: 2 ** 53, y: 2 ** 53 },
        size: { width: 2, height: 2 },
      });

      // Negative outward rounding and 53-bit significand carry.
      const negLarge = node('neg-large', {
        position: { x: -(2 ** 53), y: -(2 ** 53 - 1) },
        size: { width: 0, height: 0 },
      });
      expect(computeGroupBounds([negLarge], { left: 1, top: 0.5 })).toEqual({
        position: { x: -(2 ** 53) - 2, y: -(2 ** 53) },
        size: { width: 2, height: 1 },
      });

      // Exact representable large & subnormal values stay exact.
      const exactLarge = node('exact-large', { position: { x: 2 ** 53, y: 0 }, size: { width: 2, height: 4 } });
      expect(computeGroupBounds([exactLarge])).toEqual({
        position: { x: 2 ** 53, y: 0 },
        size: { width: 2, height: 4 },
      });

      const fullNegToZero = node('neg-max', {
        position: { x: -Number.MAX_VALUE, y: 0 },
        size: { width: Number.MAX_VALUE, height: 0 },
      });
      expect(computeGroupBounds([fullNegToZero])).toEqual({
        position: { x: -Number.MAX_VALUE, y: 0 },
        size: { width: Number.MAX_VALUE, height: 0 },
      });

      const subnormal = node('subnormal', {
        position: { x: Number.MIN_VALUE, y: Number.MIN_VALUE },
        size: { width: Number.MIN_VALUE, height: Number.MIN_VALUE },
      });
      expect(computeGroupBounds([subnormal], Number.MIN_VALUE)).toEqual({
        position: { x: 0, y: 0 },
        size: { width: 3 * Number.MIN_VALUE, height: 3 * Number.MIN_VALUE },
      });

      // True finite-range overflows (including cases where float64 addition absorbs the increment).
      for (const call of [
        () =>
          computeGroupBounds([
            node('member-x-overflow', { position: { x: Number.MAX_VALUE, y: 0 }, size: { width: 1, height: 0 } }),
          ]),
        () =>
          computeGroupBounds([
            node('member-y-overflow', { position: { x: 0, y: Number.MAX_VALUE }, size: { width: 0, height: 1 } }),
          ]),
        () =>
          computeGroupBounds(
            [node('pad-right-overflow', { position: { x: Number.MAX_VALUE, y: 0 }, size: { width: 0, height: 0 } })],
            { right: 1 },
          ),
        () =>
          computeGroupBounds(
            [node('pad-left-overflow', { position: { x: -Number.MAX_VALUE, y: 0 }, size: { width: 0, height: 0 } })],
            { left: 1 },
          ),
        () =>
          computeGroupBounds(
            [node('pad-bottom-overflow', { position: { x: 0, y: Number.MAX_VALUE }, size: { width: 0, height: 0 } })],
            { bottom: 1 },
          ),
        () =>
          computeGroupBounds(
            [node('pad-top-overflow', { position: { x: 0, y: -Number.MAX_VALUE }, size: { width: 0, height: 0 } })],
            { top: 1 },
          ),
        () =>
          computeGroupBounds([
            node('span-neg-one', { position: { x: -1, y: 0 }, size: { width: 0, height: 0 } }),
            node('span-max', { position: { x: Number.MAX_VALUE, y: 0 }, size: { width: 0, height: 0 } }),
          ]),
        () =>
          computeGroupBounds([
            node('rounded-right-overflow-a', { position: { x: 1, y: 0 }, size: { width: 0, height: 0 } }),
            node('rounded-right-overflow-b', {
              position: { x: Number.MAX_VALUE, y: 0 },
              size: { width: 0, height: 0 },
            }),
          ]),
        () =>
          computeGroupBounds([
            node('rounded-bottom-overflow-a', { position: { x: 0, y: 1 }, size: { width: 0, height: 0 } }),
            node('rounded-bottom-overflow-b', {
              position: { x: 0, y: Number.MAX_VALUE },
              size: { width: 0, height: 0 },
            }),
          ]),
      ]) {
        expect(call).toThrow(expect.objectContaining({ domain: 'plugin.grouping', code: 'INVALID_INPUT' }));
      }
    });

    test('rejects forged evidence.nodes with non-finite position or negative/non-finite size while keeping groupNode KernelError deferral', async () => {
      const { host, kernel, commands } = await setup();
      try {
        const member = node('member', { position: { x: 10, y: 20 }, size: { width: 100, height: 50 } });
        const container = node('existing-group', {
          type: 'group',
          position: { x: 0, y: 0 },
          size: { width: 200, height: 100 },
        });
        kernel.transact((tx) => {
          tx.nodes.add(member);
          tx.nodes.add(container);
        });
        const snapshot = kernel.read().snapshot;
        const revisionBefore = snapshot.revision;

        const forgedNodes: readonly CanvasNode[] = [
          node('forged-nan-pos', { position: { x: Number.NaN, y: 0 } }),
          node('forged-inf-pos', { position: { x: 0, y: Number.POSITIVE_INFINITY } }),
          node('forged-neg-width', { size: { width: -5, height: 10 } }),
          node('forged-neg-height', { size: { width: 10, height: -1 } }),
          node('forged-nan-size', { size: { width: 10, height: Number.NaN } }),
          node('forged-inf-size', { size: { width: Number.POSITIVE_INFINITY, height: 10 } }),
        ];

        for (const forged of forgedNodes) {
          // Extra unrelated forged node in evidence.nodes must fail eagerly with INVALID_INPUT.
          const extraEvidence = { ...snapshot, nodes: [...snapshot.nodes, forged] };

          await expect(
            commands.execute(groupNodesCommand, {
              groupNode: node('g-new', { type: 'group' }),
              nodeIds: [member.id],
              evidence: extraEvidence,
            }),
          ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });

          await expect(
            commands.execute(reparentNodesCommand, {
              nodeIds: [member.id],
              parentId: container.id,
              evidence: extraEvidence,
            }),
          ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });

          await expect(
            commands.execute(ungroupNodeCommand, {
              groupNodeId: container.id,
              removeIncidentEdges: false,
              evidence: extraEvidence,
            }),
          ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });

          // Malformed target node in evidence.nodes must fail eagerly with INVALID_INPUT (not STALE_TARGET).
          const forgedTarget: CanvasNode = { ...forged, id: member.id };
          const targetEvidence = {
            ...snapshot,
            nodes: snapshot.nodes.map((entry) => (entry.id === member.id ? forgedTarget : entry)),
          };
          await expect(
            commands.execute(groupNodesCommand, {
              groupNode: node('g-target', { type: 'group' }),
              nodeIds: [member.id],
              evidence: targetEvidence,
            }),
          ).rejects.toMatchObject({ domain: 'plugin.grouping', code: 'INVALID_INPUT' });
        }

        // ADR-0093: invalid geometry on groupNode itself still defers to KernelError.
        await expect(
          commands.execute(groupNodesCommand, {
            groupNode: node('g-bad-pos', { type: 'group', position: { x: Number.NaN, y: 0 } }),
            nodeIds: [member.id],
            evidence: snapshot,
          }),
        ).rejects.toBeInstanceOf(KernelError);
        await expect(
          commands.execute(groupNodesCommand, {
            groupNode: node('g-bad-size', { type: 'group', size: { width: -10, height: 20 } }),
            nodeIds: [member.id],
            evidence: snapshot,
          }),
        ).rejects.toBeInstanceOf(KernelError);

        expect(kernel.read().snapshot.revision).toBe(revisionBefore);
      } finally {
        await host.dispose();
      }
    });
  });
});
