import { expect, test } from 'bun:test';

import { edgeId, nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import {
  historyPlugin,
  historyService,
  redoCommand,
  undoCommand,
  type HistoryService,
} from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createDuplicateSelectionPlugin, duplicateSelectionCommand } from '../src';

test('Duplicate Selection translates internal edge waypoints by offset in one undoable commit', async () => {
  const n1 = nodeId('n1');
  const n2 = nodeId('n2');
  const n3 = nodeId('n3');
  const eInternal = edgeId('e-internal');
  const eExternal = edgeId('e-external');
  const n1Copy = nodeId('n1-copy');
  const n2Copy = nodeId('n2-copy');
  const eCopy = edgeId('e-copy');

  const host = createPluginHost();
  const duplicatePlugin = createDuplicateSelectionPlugin({
    offset: { x: 40, y: 25 },
    materializeIds({ nodeIds, edgeIds }) {
      expect(nodeIds).toEqual([n1, n2]);
      expect(edgeIds).toEqual([eInternal]);
      return {
        nodes: [
          { sourceId: n1, duplicateId: n1Copy },
          { sourceId: n2, duplicateId: n2Copy },
        ],
        edges: [{ sourceId: eInternal, duplicateId: eCopy }],
      };
    },
  });

  let services:
    | {
        kernel: KernelService;
        commands: CommandService;
        session: SessionService;
        history: HistoryService;
      }
    | undefined;
  const consumer = definePlugin({
    requires: {
      kernel: kernelService,
      commands: commandService,
      session: sessionService,
      history: historyService,
    },
    setup(context) {
      services = context.services;
    },
  });

  const installs = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(historyPlugin),
    host.install(duplicatePlugin),
    host.install(consumer),
  ];
  await Promise.all(installs.map((i) => i.whenActive()));
  const { kernel, commands, session } = services!;

  kernel.transact(({ nodes, edges }) => {
    nodes.add({ id: n1, type: 'task', position: { x: 10, y: 10 }, data: 'a' });
    nodes.add({ id: n2, type: 'task', position: { x: 110, y: 10 }, data: 'b' });
    nodes.add({ id: n3, type: 'task', position: { x: 210, y: 10 }, data: 'c' });
    edges.add({
      id: eInternal,
      type: 'flow',
      source: { nodeId: n1 },
      target: { nodeId: n2 },
      waypoints: [
        { x: 50, y: -20 },
        { x: 80, y: 40 },
      ],
      data: 'in',
    });
    edges.add({
      id: eExternal,
      type: 'flow',
      source: { nodeId: n2 },
      target: { nodeId: n3 },
      waypoints: [{ x: 160, y: 0 }],
      data: 'out',
    });
  });

  session.setSelection({ nodeIds: [n1, n2], edgeIds: [eInternal, eExternal] });

  const result = await commands.execute(duplicateSelectionCommand, undefined);
  expect(result).not.toBeNull();
  const duplicatedEdge = kernel.read().query.getEdge(eCopy)!;
  expect(duplicatedEdge.waypoints).toEqual([
    { x: 90, y: 5 },
    { x: 120, y: 65 },
  ]);
  // Original edges untouched.
  expect(kernel.read().query.getEdge(eInternal)!.waypoints).toEqual([
    { x: 50, y: -20 },
    { x: 80, y: 40 },
  ]);
  expect(kernel.read().query.getEdge(eExternal)!.waypoints).toEqual([{ x: 160, y: 0 }]);

  // Single-step Undo removes duplicated nodes and edge; Redo restores them with translated waypoints.
  await commands.execute(undoCommand, undefined);
  expect(kernel.read().query.getEdge(eCopy)).toBeUndefined();
  await commands.execute(redoCommand, undefined);
  expect(kernel.read().query.getEdge(eCopy)!.waypoints).toEqual([
    { x: 90, y: 5 },
    { x: 120, y: 65 },
  ]);

  await host.dispose();
});
