import { describe, expect, it } from 'bun:test';
import { edgeId, nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  establishHistoryBaselineCommand,
  historyGroupService,
  historyPlugin,
  historyService,
  redoCommand,
  undoCommand,
  type HistoryGroupService,
  type HistoryService,
} from '../src';

describe('plugin-history waypoint parity', () => {
  it('preserves waypoint-only edits when folding history groups and drops true net-zero waypoint round-trips', async () => {
    const host = createPluginHost();
    const deps = [host.install(kernelPlugin), host.install(commandPlugin), host.install(historyPlugin)];
    let services:
      | {
          kernel: KernelService;
          commands: CommandService;
          history: HistoryService;
          historyGroup: HistoryGroupService;
        }
      | undefined;
    const consumer = host.install(
      definePlugin({
        requires: {
          kernel: kernelService,
          commands: commandService,
          history: historyService,
          historyGroup: historyGroupService,
        },
        setup(context) {
          services = context.services;
        },
      }),
    );
    await Promise.all([...deps, consumer].map((installation) => installation.whenActive()));
    const { kernel, commands, history, historyGroup } = services!;

    await commands.execute(establishHistoryBaselineCommand, ({ nodes, edges }) => {
      nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
      nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 200, y: 0 }, data: null });
      edges.add({
        id: edgeId('e1'),
        type: 'flow',
        source: { nodeId: nodeId('n1') },
        target: { nodeId: nodeId('n2') },
        waypoints: [{ x: 100, y: 20 }],
        data: null,
      });
    });
    expect(history.getSnapshot().canUndo).toBeFalse();

    const group1 = historyGroup.begin();
    const e1 = kernel.read().query.getEdge(edgeId('e1'))!;
    kernel.transact(({ edges }) => {
      edges.replace(edgeId('e1'), { ...e1, waypoints: [{ x: 100, y: 50 }] });
    });
    const e2 = kernel.read().query.getEdge(edgeId('e1'))!;
    kernel.transact(({ edges }) => {
      edges.replace(edgeId('e1'), { ...e2, waypoints: [{ x: 100, y: 80 }] });
    });
    group1.close();

    expect(history.getSnapshot().canUndo).toBeTrue();
    expect(kernel.read().query.getEdge(edgeId('e1'))!.waypoints).toEqual([{ x: 100, y: 80 }]);
    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getEdge(edgeId('e1'))!.waypoints).toEqual([{ x: 100, y: 20 }]);
    expect(history.getSnapshot().canUndo).toBeFalse();
    await commands.execute(redoCommand, undefined);
    expect(kernel.read().query.getEdge(edgeId('e1'))!.waypoints).toEqual([{ x: 100, y: 80 }]);
    await commands.execute(undoCommand, undefined);
    expect(history.getSnapshot().canUndo).toBeFalse();

    // Fold a round-trip back to starting waypoints -> net-zero dropped cleanly.
    const group2 = historyGroup.begin();
    const e3 = kernel.read().query.getEdge(edgeId('e1'))!;
    kernel.transact(({ edges }) => {
      edges.replace(edgeId('e1'), { ...e3, waypoints: [{ x: 120, y: 90 }] });
    });
    const e4 = kernel.read().query.getEdge(edgeId('e1'))!;
    kernel.transact(({ edges }) => {
      edges.replace(edgeId('e1'), { ...e4, waypoints: [{ x: 100, y: 20 }] });
    });
    group2.close();
    expect(history.getSnapshot().canUndo).toBeFalse();

    await host.dispose();
  });
});
