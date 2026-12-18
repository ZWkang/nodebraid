import { expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, KernelError, nodeId, type CanvasCommit } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  copySelectionToClipboardCommand,
  createClipboardPlugin,
  pasteClipboardCommand,
  type CreateClipboardPluginOptions,
} from '../src';

test('Clipboard external transport and codec failures keep stable identities and original causes', async () => {
  const encodeFailure = new Error('encode failed');
  const encodeHarness = await createHarness({
    transport: { readText: async () => '', writeText: async () => undefined },
    codec: {
      encode() {
        throw encodeFailure;
      },
      decode: () => undefined,
    },
    materializeIds: () => ({ nodes: [], edges: [] }),
  });
  await expect(encodeHarness.commands.execute(copySelectionToClipboardCommand, undefined)).rejects.toMatchObject({
    domain: 'plugin.clipboard',
    code: 'CODEC_ENCODE_FAILED',
    cause: encodeFailure,
  });
  await encodeHarness.host.dispose();

  const readFailure = new DOMException('denied', 'NotAllowedError');
  const readHarness = await createHarness({
    transport: {
      readText: async () => {
        throw readFailure;
      },
      writeText: async () => undefined,
    },
    codec: { encode: () => '', decode: () => undefined },
    materializeIds: () => ({ nodes: [], edges: [] }),
  });
  await expect(readHarness.commands.execute(pasteClipboardCommand, undefined)).rejects.toMatchObject({
    domain: 'plugin.clipboard',
    code: 'TRANSPORT_READ_FAILED',
    cause: readFailure,
  });
  await readHarness.host.dispose();

  const writeFailure = new DOMException('write denied', 'NotAllowedError');
  const writeHarness = await createHarness({
    transport: {
      readText: async () => '',
      writeText: async () => {
        throw writeFailure;
      },
    },
    codec: { encode: () => 'fragment', decode: () => undefined },
    materializeIds: () => ({ nodes: [], edges: [] }),
  });
  await expect(writeHarness.commands.execute(copySelectionToClipboardCommand, undefined)).rejects.toMatchObject({
    domain: 'plugin.clipboard',
    code: 'TRANSPORT_WRITE_FAILED',
    cause: writeFailure,
  });
  await writeHarness.host.dispose();

  const decodeFailure = new Error('decode failed');
  const decodeHarness = await createHarness({
    transport: { readText: async () => 'fragment', writeText: async () => undefined },
    codec: {
      encode: () => '',
      decode() {
        throw decodeFailure;
      },
    },
    materializeIds: () => ({ nodes: [], edges: [] }),
  });
  await expect(decodeHarness.commands.execute(pasteClipboardCommand, undefined)).rejects.toMatchObject({
    domain: 'plugin.clipboard',
    code: 'CODEC_DECODE_FAILED',
    cause: decodeFailure,
  });
  await decodeHarness.host.dispose();
});

test('Paste rejects foreign decoded values and incomplete mapping without a Commit', async () => {
  const emptyClipboardHarness = await createHarness({
    transport: { readText: async () => '', writeText: async () => undefined },
    codec: { encode: () => '', decode: (text) => JSON.parse(text) },
    materializeIds: () => ({ nodes: [], edges: [] }),
  });
  await expect(emptyClipboardHarness.commands.execute(pasteClipboardCommand, undefined)).rejects.toMatchObject({
    domain: 'plugin.clipboard',
    code: 'CODEC_DECODE_FAILED',
    cause: expect.objectContaining({ name: 'SyntaxError' }),
  });
  await emptyClipboardHarness.host.dispose();

  const emptyFragmentHarness = await createHarness({
    transport: { readText: async () => 'empty-fragment', writeText: async () => undefined },
    codec: {
      encode: () => '',
      decode: () => ({
        type: 'nodebraid.canvas-fragment',
        nodes: [],
        edges: [],
        selection: { nodeIds: [], edgeIds: [] },
      }),
    },
    materializeIds: () => ({ nodes: [], edges: [] }),
  });
  await expect(emptyFragmentHarness.commands.execute(pasteClipboardCommand, undefined)).rejects.toMatchObject({
    domain: 'plugin.clipboard',
    code: 'INVALID_FRAGMENT',
  });
  await emptyFragmentHarness.host.dispose();

  const invalidHarness = await createHarness({
    transport: { readText: async () => 'foreign', writeText: async () => undefined },
    codec: { encode: () => '', decode: () => ({ type: 'foreign' }) },
    materializeIds: () => ({ nodes: [], edges: [] }),
  });
  const revision = invalidHarness.kernel.read().snapshot.revision;
  await expect(invalidHarness.commands.execute(pasteClipboardCommand, undefined)).rejects.toMatchObject({
    domain: 'plugin.clipboard',
    code: 'INVALID_FRAGMENT',
  });
  expect(invalidHarness.kernel.read().snapshot.revision).toBe(revision);
  await invalidHarness.host.dispose();

  const source = nodeId('mapping-source');
  const fragment = {
    type: 'nodebraid.canvas-fragment' as const,
    nodes: [{ id: source, type: 'task', position: { x: 0, y: 0 }, data: null }],
    edges: [],
    selection: { nodeIds: [source], edgeIds: [] },
  };
  const mappingHarness = await createHarness({
    transport: { readText: async () => 'fragment', writeText: async () => undefined },
    codec: { encode: () => '', decode: () => fragment },
    materializeIds: () => ({ nodes: [], edges: [] }),
  });
  const mappingRevision = mappingHarness.kernel.read().snapshot.revision;
  await expect(mappingHarness.commands.execute(pasteClipboardCommand, undefined)).rejects.toMatchObject({
    domain: 'plugin.clipboard',
    code: 'INVALID_MATERIALIZATION',
  });
  expect(mappingHarness.kernel.read().snapshot.revision).toBe(mappingRevision);
  await mappingHarness.host.dispose();
});

test('Paste rejects a decoded Fragment whose normalized Node collection is empty', async () => {
  const nodes = new Proxy([], {
    get(target, key, receiver) {
      return key === 'length' ? 0.5 : Reflect.get(target, key, receiver);
    },
  });
  const harness = await createHarness({
    transport: { readText: async () => 'empty-fragment', writeText: async () => undefined },
    codec: {
      encode: () => '',
      decode: () => ({
        type: 'nodebraid.canvas-fragment',
        nodes,
        edges: [],
        selection: { nodeIds: [], edgeIds: [] },
      }),
    },
    materializeIds: () => ({ nodes: [], edges: [] }),
  });
  const before = harness.kernel.read().snapshot;

  try {
    await expect(harness.commands.execute(pasteClipboardCommand, undefined)).rejects.toMatchObject({
      domain: 'plugin.clipboard',
      code: 'INVALID_FRAGMENT',
      cause: expect.objectContaining({ domain: 'canvas-fragment', code: 'INVALID_FRAGMENT' }),
    });
    expect(harness.kernel.read().snapshot).toBe(before);
  } finally {
    await harness.host.dispose();
  }
});

test('Paste rejects coordinate overflow as INVALID_MATERIALIZATION without partial state', async () => {
  const source = nodeId('overflow-source');
  const pasted = nodeId('overflow-pasted');
  const fragment = {
    type: 'nodebraid.canvas-fragment' as const,
    nodes: [{ id: source, type: 'task', position: { x: Number.MAX_VALUE, y: 0 }, data: null }],
    edges: [],
    selection: { nodeIds: [source], edgeIds: [] },
  };
  const harness = await createHarness({
    transport: { readText: async () => 'fragment', writeText: async () => undefined },
    codec: { encode: () => '', decode: () => fragment },
    materializeIds: () => ({ nodes: [{ sourceId: source, materializedId: pasted }], edges: [] }),
    offset: { x: Number.MAX_VALUE, y: 0 },
  });
  const revision = harness.kernel.read().snapshot.revision;

  try {
    await expect(harness.commands.execute(pasteClipboardCommand, undefined)).rejects.toMatchObject({
      domain: 'plugin.clipboard',
      code: 'INVALID_MATERIALIZATION',
      cause: expect.objectContaining({ domain: 'canvas-fragment', code: 'INVALID_MATERIALIZATION' }),
    });
    expect(harness.kernel.read().snapshot.revision).toBe(revision);
    expect(harness.kernel.read().query.getNode(pasted)).toBeUndefined();
  } finally {
    await harness.host.dispose();
  }
});

test('Paste wraps a Kernel validation rejection as COMMIT_FAILED without partial state', async () => {
  const source = nodeId('rejected-source');
  const pasted = nodeId('rejected-pasted');
  const fragment = {
    type: 'nodebraid.canvas-fragment' as const,
    nodes: [{ id: source, type: 'task', position: { x: 10, y: 20 }, data: null }],
    edges: [],
    selection: { nodeIds: [source], edgeIds: [] },
  };
  const innerKernel = createCanvasKernel();
  const observers = new Set<(commit: CanvasCommit) => void>();
  const kernelFailure = new KernelError('INVALID_GRAPH', 'Rejected by Kernel validation.');
  const rejectingKernelPlugin = definePlugin({
    provides: { kernel: kernelService },
    setup() {
      const service: KernelService = {
        read: () => innerKernel.read(),
        transact(callback, metadata) {
          if (metadata?.origin === 'clipboard-paste') throw kernelFailure;
          const commit = innerKernel.transact(callback, metadata);
          if (commit) {
            for (const observer of observers) observer(commit);
          }
          return commit;
        },
        observeCommits(observer) {
          observers.add(observer);
          return () => {
            observers.delete(observer);
          };
        },
      };
      return { kernel: Object.freeze(service) };
    },
  });
  const harness = await createHarness(
    {
      transport: { readText: async () => 'fragment', writeText: async () => undefined },
      codec: { encode: () => '', decode: () => fragment },
      materializeIds: () => ({ nodes: [{ sourceId: source, materializedId: pasted }], edges: [] }),
    },
    rejectingKernelPlugin,
  );
  const revision = harness.kernel.read().snapshot.revision;

  try {
    await expect(harness.commands.execute(pasteClipboardCommand, undefined)).rejects.toMatchObject({
      domain: 'plugin.clipboard',
      code: 'COMMIT_FAILED',
      cause: kernelFailure,
    });
    expect(harness.kernel.read().snapshot.revision).toBe(revision);
    expect(harness.kernel.read().query.getNode(pasted)).toBeUndefined();
  } finally {
    await harness.host.dispose();
  }
});

test('Paste rejects occupied materialized Node and Edge IDs atomically', async () => {
  const fragmentNode = nodeId('conflict-fragment-node');
  const occupiedNode = nodeId('selected');
  const nodeFragment = {
    type: 'nodebraid.canvas-fragment' as const,
    nodes: [{ id: fragmentNode, type: 'task', position: { x: 10, y: 10 }, data: null }],
    edges: [],
    selection: { nodeIds: [fragmentNode], edgeIds: [] },
  };
  const nodeConflictHarness = await createHarness({
    transport: { readText: async () => 'node-conflict', writeText: async () => undefined },
    codec: { encode: () => '', decode: () => nodeFragment },
    materializeIds: () => ({
      nodes: [{ sourceId: fragmentNode, materializedId: occupiedNode }],
      edges: [],
    }),
  });
  const nodeRevision = nodeConflictHarness.kernel.read().snapshot.revision;

  await expect(nodeConflictHarness.commands.execute(pasteClipboardCommand, undefined)).rejects.toMatchObject({
    domain: 'plugin.clipboard',
    code: 'TARGET_CONFLICT',
  });
  expect(nodeConflictHarness.kernel.read().snapshot.revision).toBe(nodeRevision);
  expect(nodeConflictHarness.kernel.read().snapshot.nodes).toHaveLength(1);
  await nodeConflictHarness.host.dispose();

  const occupiedTarget = nodeId('conflict-occupied-target');
  const occupiedEdge = edgeId('conflict-occupied-edge');
  const fragmentA = nodeId('conflict-fragment-a');
  const fragmentB = nodeId('conflict-fragment-b');
  const fragmentEdge = edgeId('conflict-fragment-edge');
  const materializedA = nodeId('conflict-materialized-a');
  const materializedB = nodeId('conflict-materialized-b');
  const edgeFragment = {
    type: 'nodebraid.canvas-fragment' as const,
    nodes: [
      { id: fragmentA, type: 'task', position: { x: 0, y: 0 }, data: null },
      { id: fragmentB, type: 'task', position: { x: 20, y: 20 }, data: null },
    ],
    edges: [
      {
        id: fragmentEdge,
        type: 'flow',
        source: { nodeId: fragmentA },
        target: { nodeId: fragmentB },
        data: null,
      },
    ],
    selection: { nodeIds: [fragmentA, fragmentB], edgeIds: [fragmentEdge] },
  };
  const edgeConflictHarness = await createHarness({
    transport: { readText: async () => 'edge-conflict', writeText: async () => undefined },
    codec: { encode: () => '', decode: () => edgeFragment },
    materializeIds: () => ({
      nodes: [
        { sourceId: fragmentA, materializedId: materializedA },
        { sourceId: fragmentB, materializedId: materializedB },
      ],
      edges: [{ sourceId: fragmentEdge, materializedId: occupiedEdge }],
    }),
  });
  edgeConflictHarness.kernel.transact((transaction) => {
    transaction.nodes.add({ id: occupiedTarget, type: 'task', position: { x: 50, y: 50 }, data: null });
    transaction.edges.add({
      id: occupiedEdge,
      type: 'flow',
      source: { nodeId: occupiedNode },
      target: { nodeId: occupiedTarget },
      data: null,
    });
  });
  const edgeRevision = edgeConflictHarness.kernel.read().snapshot.revision;

  await expect(edgeConflictHarness.commands.execute(pasteClipboardCommand, undefined)).rejects.toMatchObject({
    domain: 'plugin.clipboard',
    code: 'TARGET_CONFLICT',
  });
  expect(edgeConflictHarness.kernel.read().snapshot.revision).toBe(edgeRevision);
  expect(edgeConflictHarness.kernel.read().query.getNode(materializedA)).toBeUndefined();
  expect(edgeConflictHarness.kernel.read().query.getNode(materializedB)).toBeUndefined();
  expect(edgeConflictHarness.kernel.read().query.getEdge(occupiedEdge)).toBeDefined();
  await edgeConflictHarness.host.dispose();
});

test('Paste rejects a materialized Node ID that collides with an external parent ID without committing', async () => {
  const child = nodeId('ext-child');
  const sibling = nodeId('ext-sibling');
  const missingExternalParent = nodeId('missing-external-parent');
  const childCopy = nodeId('ext-child-copy');
  const fragment = {
    type: 'nodebraid.canvas-fragment' as const,
    nodes: [
      { id: child, type: 'task', position: { x: 0, y: 0 }, parentId: missingExternalParent, data: null },
      { id: sibling, type: 'task', position: { x: 20, y: 20 }, data: null },
    ],
    edges: [],
    selection: { nodeIds: [child, sibling], edgeIds: [] },
  };
  const harness = await createHarness({
    transport: { readText: async () => 'external-parent-collision', writeText: async () => undefined },
    codec: { encode: () => '', decode: () => fragment },
    materializeIds: () => ({
      nodes: [
        { sourceId: child, materializedId: childCopy },
        { sourceId: sibling, materializedId: missingExternalParent },
      ],
      edges: [],
    }),
  });
  const revision = harness.kernel.read().snapshot.revision;

  try {
    await expect(harness.commands.execute(pasteClipboardCommand, undefined)).rejects.toMatchObject({
      domain: 'plugin.clipboard',
      code: 'INVALID_MATERIALIZATION',
      cause: expect.objectContaining({ domain: 'canvas-fragment', code: 'INVALID_MATERIALIZATION' }),
    });
    expect(harness.kernel.read().snapshot.revision).toBe(revision);
    expect(harness.kernel.read().query.getNode(childCopy)).toBeUndefined();
    expect(harness.kernel.read().query.getNode(missingExternalParent)).toBeUndefined();
  } finally {
    await harness.host.dispose();
  }
});

test('Copy and Paste preserve NaN abort reasons instead of wrapping them as transport failures', async () => {
  const harness = await createHarness({
    transport: {
      readText: (signal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
      writeText: (_text, signal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
    },
    codec: { encode: () => 'encoded', decode: () => undefined },
    materializeIds: () => ({ nodes: [], edges: [] }),
  });

  try {
    const readController = new AbortController();
    const pasteRun = harness.commands.execute(pasteClipboardCommand, undefined, { signal: readController.signal });
    readController.abort(Number.NaN);
    let readRejection: unknown;
    try {
      await pasteRun;
    } catch (error) {
      readRejection = error;
    }
    expect(Object.is(readRejection, Number.NaN)).toBeTrue();

    const writeController = new AbortController();
    const copyRun = harness.commands.execute(copySelectionToClipboardCommand, undefined, {
      signal: writeController.signal,
    });
    writeController.abort(Number.NaN);
    let writeRejection: unknown;
    try {
      await copyRun;
    } catch (error) {
      writeRejection = error;
    }
    expect(Object.is(writeRejection, Number.NaN)).toBeTrue();
  } finally {
    await harness.host.dispose();
  }
});

async function createHarness(
  options: CreateClipboardPluginOptions,
  customKernelPlugin: typeof kernelPlugin = kernelPlugin,
): Promise<{
  readonly host: ReturnType<typeof createPluginHost>;
  readonly commands: CommandService;
  readonly kernel: KernelService;
}> {
  let commands: CommandService | undefined;
  let kernel: KernelService | undefined;
  let session: SessionService | undefined;
  const consumer = definePlugin({
    requires: { commands: commandService, kernel: kernelService, session: sessionService },
    setup(context) {
      commands = context.services.commands;
      kernel = context.services.kernel;
      session = context.services.session;
    },
  });
  const host = createPluginHost();
  const installations = [
    host.install(customKernelPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createClipboardPlugin(options)),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!commands || !kernel || !session) throw new Error('Expected Clipboard failure Runtime Services.');
  const selected = nodeId('selected');
  kernel.transact((transaction) => {
    transaction.nodes.add({ id: selected, type: 'task', position: { x: 0, y: 0 }, data: null });
  });
  session.setSelection({ nodeIds: [selected], edgeIds: [] });
  return { host, commands, kernel };
}
