import { expect, test } from 'bun:test';

import { edgeId, nodeId, type CanvasCommit } from '@nodebraid/kernel';
import { defineLayoutEngine } from '@nodebraid/layout-api';
import { commandPlugin, commandService, defineCommand, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createLayoutPlugin, type LayoutCommandInput } from '../src';

test('full layout clears manual edge waypoints atomically with node moves and restores them on reverse replay', async () => {
  const n1 = nodeId('n1');
  const n2 = nodeId('n2');
  const e1 = edgeId('e1');
  const layout = defineCommand<LayoutCommandInput<{ shiftX: number }>, CanvasCommit | null>('layout.test.waypoints');
  const engine = defineLayoutEngine<{ shiftX: number }>({
    id: 'test-waypoints',
    capabilities: { incremental: true, fixedNodes: false, selfLoops: true },
    compute(input, config) {
      return {
        sourceRevision: input.revision,
        positions: input.nodes.map((node) => ({
          id: node.id,
          position: { x: node.position.x + config.shiftX, y: node.position.y },
        })),
      };
    },
  });

  const layoutPlugin = createLayoutPlugin({ engine, command: layout });
  let kernel: KernelService | undefined;
  let commands: CommandService | undefined;
  const consumer = definePlugin({
    requires: { kernel: kernelService, commands: commandService },
    setup(context) {
      kernel = context.services.kernel;
      commands = context.services.commands;
    },
  });

  const host = createPluginHost();
  const installs = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(layoutPlugin),
    host.install(consumer),
  ];
  await Promise.all(installs.map((i) => i.whenActive()));

  kernel!.transact(({ nodes, edges }) => {
    nodes.add({ id: n1, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 50 }, data: null });
    nodes.add({ id: n2, type: 'task', position: { x: 200, y: 0 }, size: { width: 100, height: 50 }, data: null });
    edges.add({
      id: e1,
      type: 'flow',
      source: { nodeId: n1 },
      target: { nodeId: n2 },
      waypoints: [
        { x: 80, y: -40 },
        { x: 140, y: 40 },
      ],
      data: null,
    });
  });

  // Incremental layout preserves manual waypoints.
  const incrementalCommit = await commands!.execute(layout, {
    mode: 'incremental',
    fixedNodeIds: [],
    config: { shiftX: 10 },
  });
  expect(incrementalCommit).not.toBeNull();
  expect(kernel!.read().query.getEdge(e1)!.waypoints).toEqual([
    { x: 80, y: -40 },
    { x: 140, y: 40 },
  ]);

  // Full layout moves nodes AND clears manual waypoints in one atomic commit.
  const fullCommit = await commands!.execute(layout, {
    mode: 'full',
    fixedNodeIds: [],
    config: { shiftX: 50 },
  });
  expect(fullCommit).not.toBeNull();
  expect(fullCommit!.changeSet.origin).toBe('layout');
  expect(kernel!.read().query.getNode(n1)!.position).toEqual({ x: 60, y: 0 });
  expect(kernel!.read().query.getEdge(e1)!.waypoints).toBeUndefined();
  expect('waypoints' in kernel!.read().query.getEdge(e1)!).toBeFalse();

  // Single reverse replay (single-step Undo) restores both old node positions AND original waypoints.
  kernel!.transact((tx) => tx.applyChangeSet(fullCommit!.changeSet, 'reverse'));
  expect(kernel!.read().query.getNode(n1)!.position).toEqual({ x: 10, y: 0 });
  expect(kernel!.read().query.getEdge(e1)!.waypoints).toEqual([
    { x: 80, y: -40 },
    { x: 140, y: 40 },
  ]);

  // Full layout with zero node position delta STILL clears stale manual waypoints in one commit.
  const clearOnly = await commands!.execute(layout, {
    mode: 'full',
    fixedNodeIds: [],
    config: { shiftX: 0 },
  });
  expect(clearOnly).not.toBeNull();
  expect(kernel!.read().query.getEdge(e1)!.waypoints).toBeUndefined();

  // Running again with zero position delta and no waypoints is net-zero (null).
  const noOp = await commands!.execute(layout, {
    mode: 'full',
    fixedNodeIds: [],
    config: { shiftX: 0 },
  });
  expect(noOp).toBeNull();

  await host.dispose();
});
