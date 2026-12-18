import { expect, test } from 'bun:test';

import type { CanvasFragment } from '@nodebraid/canvas-fragment';
import { edgeId, nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { historyPlugin, redoCommand, undoCommand } from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  copySelectionToClipboardCommand,
  createClipboardPlugin,
  pasteClipboardCommand,
  type CanvasFragmentTextCodec,
  type ClipboardTextTransport,
} from '../src';

test('Clipboard Copy/Paste translates internal edge waypoints by paste offset in one undoable commit', async () => {
  let stored = '';
  const transport: ClipboardTextTransport = {
    async readText() {
      return stored;
    },
    async writeText(text) {
      stored = text;
    },
  };
  const codec: CanvasFragmentTextCodec = {
    encode(fragment: CanvasFragment) {
      return JSON.stringify(fragment);
    },
    decode(text: string) {
      return JSON.parse(text);
    },
  };

  let nextId = 1;
  const clipboardPlugin = createClipboardPlugin({
    transport,
    codec,
    offset: { x: 25, y: 35 },
    materializeIds({ nodeIds, edgeIds }) {
      return {
        nodes: nodeIds.map((sourceId) => ({ sourceId, materializedId: nodeId(`pasted-n-${nextId++}`) })),
        edges: edgeIds.map((sourceId) => ({ sourceId, materializedId: edgeId(`pasted-e-${nextId++}`) })),
      };
    },
  });

  let services: { kernel: KernelService; commands: CommandService; session: SessionService } | undefined;
  const consumer = definePlugin({
    requires: { kernel: kernelService, commands: commandService, session: sessionService },
    setup(context) {
      services = context.services;
    },
  });

  const host = createPluginHost();
  const installs = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(historyPlugin),
    host.install(clipboardPlugin),
    host.install(consumer),
  ];
  await Promise.all(installs.map((i) => i.whenActive()));
  const { kernel, commands, session } = services!;

  const n1 = nodeId('n1');
  const n2 = nodeId('n2');
  const e1 = edgeId('e1');
  kernel.transact(({ nodes, edges }) => {
    nodes.add({ id: n1, type: 'task', position: { x: 0, y: 0 }, data: 'a' });
    nodes.add({ id: n2, type: 'task', position: { x: 100, y: 0 }, data: 'b' });
    edges.add({
      id: e1,
      type: 'flow',
      source: { nodeId: n1 },
      target: { nodeId: n2 },
      waypoints: [{ x: 50, y: -30 }],
      data: 'edge',
    });
  });

  session.setSelection({ nodeIds: [n1, n2], edgeIds: [e1] });
  await commands.execute(copySelectionToClipboardCommand, undefined);

  const pasted = await commands.execute(pasteClipboardCommand, undefined);
  expect(pasted).not.toBeNull();
  const pastedEdgeId = session.getSnapshot().selection.edgeIds[0]!;
  expect(kernel.read().query.getEdge(pastedEdgeId)!.waypoints).toEqual([{ x: 75, y: 5 }]);

  await commands.execute(undoCommand, undefined);
  expect(kernel.read().query.getEdge(pastedEdgeId)).toBeUndefined();
  await commands.execute(redoCommand, undefined);
  expect(kernel.read().query.getEdge(pastedEdgeId)!.waypoints).toEqual([{ x: 75, y: 5 }]);

  await host.dispose();
});
