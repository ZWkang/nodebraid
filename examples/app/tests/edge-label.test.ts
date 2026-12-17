import { expect, test } from 'bun:test';
import {
  commandPlugin,
  commandService,
  createPluginHost,
  definePlugin,
  edgeId,
  historyPlugin,
  historyService,
  kernelPlugin,
  kernelService,
  nodeEditingPlugin,
  nodeId,
  NodeEditingError,
  redoCommand,
  undoCommand,
  type CommandService,
  type HistoryService,
  type KernelService,
} from '@nodebraid/core';
import { applyEdgeLabel } from '../src/example-runtime/edge-label';

async function setup() {
  const host = createPluginHost();
  const installations = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(historyPlugin),
    host.install(nodeEditingPlugin),
  ];
  let services: { kernel: KernelService; commands: CommandService; history: HistoryService } | undefined;
  installations.push(
    host.install(
      definePlugin({
        requires: { kernel: kernelService, commands: commandService, history: historyService },
        setup(context) {
          services = context.services;
        },
      }),
    ),
  );
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!services) throw new Error('Expected real Edge editing services.');
  return { host, ...services };
}

test('label changes commit via updateEdgeDataCommand, preserve endpoints/tags/other edges, support Undo/Redo, and reject stale edges', async () => {
  const { host, kernel, commands, history } = await setup();
  try {
    const a = nodeId('a'),
      b = nodeId('b'),
      id = edgeId('ab'),
      other = edgeId('other');
    kernel.transact((tx) => {
      for (const n of [a, b]) tx.nodes.add({ id: n, type: 'task', data: null, position: { x: 0, y: 0 } });
      for (const n of [id, other])
        tx.edges.add({
          id: n,
          type: 'flow',
          source: { nodeId: a, portId: 'out' },
          target: { nodeId: b, portId: 'in' },
          data: { label: 'Yes', tags: ['branch'] },
        });
    });
    const original = kernel.read().query.getEdge(id)!,
      untouched = kernel.read().query.getEdge(other);
    const beforeView = kernel.read(),
      beforeHistory = history.getSnapshot();
    expect(await applyEdgeLabel(commands, original, 'Yes')).toBeNull();
    expect(kernel.read()).toBe(beforeView);
    expect(history.getSnapshot()).toBe(beforeHistory);

    const commit = await applyEdgeLabel(commands, original, 'No');
    expect(commit?.changeSet.commandId).toBe('edge.data.update');
    expect(kernel.read().query.getEdge(id)).toEqual({ ...original, data: { label: 'No', tags: ['branch'] } });
    expect(kernel.read().query.getEdge(other)).toBe(untouched);

    const viewAfterEdit = kernel.read(),
      historyAfterEdit = history.getSnapshot();
    const stale = applyEdgeLabel(commands, original, 'Older');
    await expect(stale).rejects.toBeInstanceOf(NodeEditingError);
    await expect(stale).rejects.toMatchObject({ code: 'STALE_EDGE', details: { edgeId: id } });
    await expect(applyEdgeLabel(commands, original, 'Yes')).rejects.toMatchObject({
      code: 'STALE_EDGE',
      details: { edgeId: id },
    });
    expect(kernel.read()).toBe(viewAfterEdit);
    expect(history.getSnapshot()).toBe(historyAfterEdit);

    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getEdge(id)?.data).toBe(original.data);
    await commands.execute(redoCommand, undefined);
    expect(kernel.read().query.getEdge(id)?.data).toEqual({ label: 'No', tags: ['branch'] });

    await applyEdgeLabel(commands, kernel.read().query.getEdge(id)!, '');
    expect(kernel.read().query.getEdge(id)?.data).toEqual({ label: '', tags: ['branch'] });

    await expect(applyEdgeLabel(commands, { ...original, data: { label: 123 } }, 'Bad')).rejects.toBeInstanceOf(
      TypeError,
    );
  } finally {
    await host.dispose();
  }
});
