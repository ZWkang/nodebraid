import { expect, test } from 'bun:test';

import {
  CanvasDocumentError,
  commandPlugin,
  commandService,
  createCanvasKernel,
  createPluginHost,
  definePlugin,
  deserializeCanvasDocument,
  establishHistoryBaselineCommand,
  historyPlugin,
  historyService,
  kernelPlugin,
  kernelService,
  nodeId,
  serializeCanvasDocument,
  undoCommand,
  type CanvasDocumentCodecContext,
  type CanvasDocumentDataCodec,
  type CanvasDocumentMigration,
  type CommandService,
  type DeserializeCanvasDocumentOptions,
  type HistoryService,
  type KernelService,
} from '../src';

test('the public facade restores a file and records only subsequent editing', async () => {
  const source = createCanvasKernel();
  const restoredId = nodeId('saved');
  const codec: CanvasDocumentDataCodec = {
    format: 'test/note-v1',
    encode(data) {
      if (typeof data !== 'string') throw new TypeError('Expected a note.');
      return data;
    },
    decode: (text) => text,
  };
  source.transact((transaction) => {
    transaction.nodes.add({ id: restoredId, type: 'note', position: { x: 24, y: 36 }, data: 'Saved business note' });
  });
  const file = serializeCanvasDocument(source.read().snapshot, codec);
  const document = deserializeCanvasDocument(file, codec);
  let services!: { commands: CommandService; kernel: KernelService; history: HistoryService };
  const consumer = definePlugin({
    requires: { commands: commandService, kernel: kernelService, history: historyService },
    setup(context) {
      services = context.services;
    },
  });
  const host = createPluginHost();
  try {
    await Promise.all(
      [
        host.install(kernelPlugin),
        host.install(commandPlugin),
        host.install(historyPlugin),
        host.install(consumer),
      ].map((installation) => installation.whenActive()),
    );
    services.kernel.transact((transaction) => {
      transaction.nodes.add({ id: nodeId('old'), type: 'note', position: { x: 0, y: 0 }, data: 'Old note' });
    });
    await services.commands.execute(undoCommand, undefined);
    expect(services.history.getSnapshot()).toEqual({
      canUndo: false,
      canRedo: true,
      undoCount: 0,
      redoCount: 1,
      isDirty: false,
    });

    await services.commands.execute(establishHistoryBaselineCommand, (transaction) => {
      const previous = services.kernel.read().snapshot;
      for (const edge of previous.edges) transaction.edges.remove(edge.id);
      for (const node of previous.nodes) transaction.nodes.remove(node.id);
      for (const node of document.nodes) transaction.nodes.add(node);
      for (const edge of document.edges) transaction.edges.add(edge);
    });
    expect(services.kernel.read().snapshot.nodes).toEqual(source.read().snapshot.nodes);
    expect(services.history.getSnapshot()).toEqual({
      canUndo: false,
      canRedo: false,
      undoCount: 0,
      redoCount: 0,
      isDirty: false,
    });
    const restored = services.kernel.read().query.getNode(restoredId)!;
    services.kernel.transact((transaction) => {
      transaction.nodes.replace(restoredId, { ...restored, position: { x: 90, y: 80 } });
    });
    await services.commands.execute(undoCommand, undefined);
    expect(services.kernel.read().query.getNode(restoredId)).toEqual(restored);
    expect(services.history.getSnapshot()).toEqual({
      canUndo: false,
      canRedo: true,
      undoCount: 0,
      redoCount: 1,
      isDirty: false,
    });
  } finally {
    await host.dispose();
  }
});

test('the public facade exposes Document codec context, version migrations, and wrapped JSON errors', () => {
  const seenContexts: CanvasDocumentCodecContext[] = [];
  const codec: CanvasDocumentDataCodec = {
    format: 'core-test/v1',
    encode(data, context) {
      if (context) seenContexts.push(context);
      return String(data);
    },
    decode(text, context) {
      if (context) seenContexts.push(context);
      return text;
    },
  };
  const migrate0To1: CanvasDocumentMigration = (envelope) => ({
    ...envelope,
    version: 1,
    edges: [],
  });
  const options: DeserializeCanvasDocumentOptions = { migrations: { 0: migrate0To1 } };
  const legacy = JSON.stringify({
    type: 'nodebraid/document',
    version: 0,
    dataFormat: 'core-test/v1',
    nodes: [{ id: 'saved', type: 'note', position: { x: 1, y: 2 }, data: 'hello' }],
  });

  const restored = deserializeCanvasDocument(legacy, codec, options);
  expect(restored.nodes).toEqual([{ id: nodeId('saved'), type: 'note', position: { x: 1, y: 2 }, data: 'hello' }]);
  expect(seenContexts).toEqual([{ entity: 'node', id: nodeId('saved'), type: 'note' }]);

  let caught: unknown;
  try {
    deserializeCanvasDocument('{', codec);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(CanvasDocumentError);
  expect((caught as CanvasDocumentError).code).toBe('INVALID_DOCUMENT');
  expect((caught as CanvasDocumentError).cause).toBeInstanceOf(SyntaxError);
});
