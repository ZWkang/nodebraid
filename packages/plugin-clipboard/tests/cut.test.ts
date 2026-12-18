import { expect, test } from 'bun:test';

import type { CanvasFragment } from '@nodebraid/canvas-fragment';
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
import { createPluginHost, definePlugin, type PluginHost } from '@nodebraid/runtime-cordis';

import {
  createClipboardPlugin,
  cutSelectionCommand,
  pasteClipboardCommand,
  type CanvasFragmentTextCodec,
  type ClipboardIdMaterializer,
  type ClipboardTextTransport,
} from '../src';

test('Cut keeps empty and edge-only Selection as no-ops without codec, transport, or Kernel mutations', async () => {
  let encoded = 0;
  let writes = 0;
  const harness = await createHarness({
    transport: {
      readText: async () => '',
      writeText: async () => {
        writes += 1;
      },
    },
    codec: {
      encode() {
        encoded += 1;
        return 'never';
      },
      decode: () => undefined,
    },
  });
  try {
    const a = nodeId('cut-empty-a');
    const b = nodeId('cut-empty-b');
    const ab = edgeId('cut-empty-edge');
    harness.kernel.transact((transaction) => {
      transaction.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null });
      transaction.nodes.add({ id: b, type: 'task', position: { x: 40, y: 0 }, data: null });
      transaction.edges.add({ id: ab, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    });

    await expect(harness.commands.execute(cutSelectionCommand, undefined)).resolves.toBeNull();
    harness.session.setSelection({ nodeIds: [], edgeIds: [ab] });
    await expect(harness.commands.execute(cutSelectionCommand, undefined)).resolves.toBeNull();

    expect(encoded).toBe(0);
    expect(writes).toBe(0);
    expect(harness.kernel.read().snapshot.revision).toBe(1);
    expect(harness.kernel.read().query.getEdge(ab)).toBeDefined();
    expect(harness.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [ab] });
  } finally {
    await harness.host.dispose();
  }
});

test('Cut writes fragment first, atomically deletes selected Nodes and incident Edges in one History Entry, clears Selection, and supports Paste + single Undo/Redo', async () => {
  const clipboard = createTokenClipboard();
  const a = nodeId('cut-a');
  const b = nodeId('cut-b');
  const outside = nodeId('cut-outside');
  const unrelated = nodeId('cut-unrelated');
  const internalEdge = edgeId('cut-internal');
  const boundaryEdge = edgeId('cut-boundary');
  const externalEdge = edgeId('cut-external');
  const pastedA = nodeId('cut-pasted-a');
  const pastedB = nodeId('cut-pasted-b');
  const pastedInternal = edgeId('cut-pasted-internal');

  const harness = await createHarness({
    transport: clipboard.transport,
    codec: clipboard.codec,
    materializeIds: ({ nodeIds, edgeIds }) => ({
      nodes: nodeIds.map((sourceId) => ({
        sourceId,
        materializedId: sourceId === a ? pastedA : pastedB,
      })),
      edges: edgeIds.map((sourceId) => ({ sourceId, materializedId: pastedInternal })),
    }),
  });
  try {
    harness.kernel.transact((transaction) => {
      transaction.nodes.add({ id: a, type: 'task', position: { x: 10, y: 20 }, data: { label: 'A' } });
      transaction.nodes.add({ id: b, type: 'task', position: { x: 110, y: 20 }, data: { label: 'B' } });
      transaction.nodes.add({ id: outside, type: 'task', position: { x: 210, y: 20 }, data: null });
      transaction.nodes.add({ id: unrelated, type: 'task', position: { x: 310, y: 20 }, data: null });
      transaction.edges.add({
        id: internalEdge,
        type: 'flow',
        source: { nodeId: a, portId: 'out' },
        target: { nodeId: b, portId: 'in' },
        data: null,
      });
      transaction.edges.add({
        id: boundaryEdge,
        type: 'flow',
        source: { nodeId: b },
        target: { nodeId: outside },
        data: null,
      });
      transaction.edges.add({
        id: externalEdge,
        type: 'flow',
        source: { nodeId: outside },
        target: { nodeId: unrelated },
        data: null,
      });
    });
    // Select A, B, internalEdge, and an unrelated external edge not copied into the fragment.
    harness.session.setSelection({ nodeIds: [a, b], edgeIds: [internalEdge, externalEdge] });

    const commit = await harness.commands.execute(cutSelectionCommand, undefined);
    expect(commit).not.toBeNull();
    expect(commit?.changeSet).toMatchObject({
      beforeRevision: 1,
      revision: 2,
      origin: 'clipboard-cut',
      commandId: 'clipboard.cut',
    });
    expect(harness.kernel.read().query.getNode(a)).toBeUndefined();
    expect(harness.kernel.read().query.getNode(b)).toBeUndefined();
    expect(harness.kernel.read().query.getEdge(internalEdge)).toBeUndefined();
    expect(harness.kernel.read().query.getEdge(boundaryEdge)).toBeUndefined();
    // Unselected nodes and un-copied unrelated edge remain intact.
    expect(harness.kernel.read().query.getNode(outside)).toBeDefined();
    expect(harness.kernel.read().query.getEdge(externalEdge)).toBeDefined();
    expect(harness.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
    expect(harness.history.getSnapshot()).toEqual({
      canUndo: true,
      canRedo: false,
      undoCount: 2,
      redoCount: 0,
      isDirty: true,
    });

    // Single Undo restores both cut nodes and all deleted incident edges atomically.
    await harness.commands.execute(undoCommand, undefined);
    expect(harness.kernel.read().query.getNode(a)).toBeDefined();
    expect(harness.kernel.read().query.getNode(b)).toBeDefined();
    expect(harness.kernel.read().query.getEdge(internalEdge)).toBeDefined();
    expect(harness.kernel.read().query.getEdge(boundaryEdge)).toBeDefined();

    // Redo removes them again in one step.
    await harness.commands.execute(redoCommand, undefined);
    expect(harness.kernel.read().query.getNode(a)).toBeUndefined();
    expect(harness.kernel.read().query.getNode(b)).toBeUndefined();
    expect(harness.kernel.read().query.getEdge(internalEdge)).toBeUndefined();
    expect(harness.kernel.read().query.getEdge(boundaryEdge)).toBeUndefined();

    // Pasting restores the cut subgraph with fresh IDs and offset.
    await harness.commands.execute(pasteClipboardCommand, undefined);
    expect(harness.kernel.read().query.getNode(pastedA)?.position).toEqual({ x: 34, y: 44 });
    expect(harness.kernel.read().query.getNode(pastedB)?.position).toEqual({ x: 134, y: 44 });
    expect(harness.kernel.read().query.getEdge(pastedInternal)).toMatchObject({
      source: { nodeId: pastedA, portId: 'out' },
      target: { nodeId: pastedB, portId: 'in' },
    });
  } finally {
    await harness.host.dispose();
  }
});

test('Cut does not mutate Kernel or Session when codec encode, transport write, or AbortSignal fails', async () => {
  const target = nodeId('cut-failure-node');

  // 1. Encode failure.
  const encodeFailure = new Error('cut encode failed');
  const encodeHarness = await createHarness({
    transport: { readText: async () => '', writeText: async () => undefined },
    codec: {
      encode() {
        throw encodeFailure;
      },
      decode: () => undefined,
    },
  });
  try {
    encodeHarness.kernel.transact((tx) => {
      tx.nodes.add({ id: target, type: 'task', position: { x: 0, y: 0 }, data: null });
    });
    encodeHarness.session.setSelection({ nodeIds: [target], edgeIds: [] });
    await expect(encodeHarness.commands.execute(cutSelectionCommand, undefined)).rejects.toMatchObject({
      domain: 'plugin.clipboard',
      code: 'CODEC_ENCODE_FAILED',
      cause: encodeFailure,
    });
    expect(encodeHarness.kernel.read().snapshot.revision).toBe(1);
    expect(encodeHarness.kernel.read().query.getNode(target)).toBeDefined();
    expect(encodeHarness.session.getSnapshot().selection).toEqual({ nodeIds: [target], edgeIds: [] });
  } finally {
    await encodeHarness.host.dispose();
  }

  // 2. Transport write failure.
  const writeFailure = new DOMException('write denied', 'NotAllowedError');
  const writeHarness = await createHarness({
    transport: {
      readText: async () => '',
      writeText: async () => {
        throw writeFailure;
      },
    },
    codec: { encode: () => 'encoded', decode: () => undefined },
  });
  try {
    writeHarness.kernel.transact((tx) => {
      tx.nodes.add({ id: target, type: 'task', position: { x: 0, y: 0 }, data: null });
    });
    writeHarness.session.setSelection({ nodeIds: [target], edgeIds: [] });
    await expect(writeHarness.commands.execute(cutSelectionCommand, undefined)).rejects.toMatchObject({
      domain: 'plugin.clipboard',
      code: 'TRANSPORT_WRITE_FAILED',
      cause: writeFailure,
    });
    expect(writeHarness.kernel.read().snapshot.revision).toBe(1);
    expect(writeHarness.kernel.read().query.getNode(target)).toBeDefined();
    expect(writeHarness.session.getSnapshot().selection).toEqual({ nodeIds: [target], edgeIds: [] });
  } finally {
    await writeHarness.host.dispose();
  }

  // 3. AbortSignal cancelled during writeText (preserving NaN abort reason) and after writeText resolves.
  let releaseWrite: (() => void) | undefined;
  const abortHarness = await createHarness({
    transport: {
      readText: async () => '',
      writeText: (_text, signal) =>
        new Promise<void>((resolve, reject) => {
          releaseWrite = resolve;
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
    },
    codec: { encode: () => 'encoded', decode: () => undefined },
  });
  try {
    abortHarness.kernel.transact((tx) => {
      tx.nodes.add({ id: target, type: 'task', position: { x: 0, y: 0 }, data: null });
    });
    abortHarness.session.setSelection({ nodeIds: [target], edgeIds: [] });

    const nanController = new AbortController();
    const nanCut = abortHarness.commands.execute(cutSelectionCommand, undefined, { signal: nanController.signal });
    nanController.abort(Number.NaN);
    let rejection: unknown;
    try {
      await nanCut;
    } catch (error) {
      rejection = error;
    }
    expect(Object.is(rejection, Number.NaN)).toBeTrue();
    expect(abortHarness.kernel.read().snapshot.revision).toBe(1);
    expect(abortHarness.kernel.read().query.getNode(target)).toBeDefined();

    // Abort right after writeText resolves before transaction runs.
    const postWriteReason = new Error('aborted after write');
    const postWriteController = new AbortController();
    const postWriteCut = abortHarness.commands.execute(cutSelectionCommand, undefined, {
      signal: postWriteController.signal,
    });
    releaseWrite?.();
    postWriteController.abort(postWriteReason);
    await expect(postWriteCut).rejects.toBe(postWriteReason);
    expect(abortHarness.kernel.read().snapshot.revision).toBe(1);
    expect(abortHarness.kernel.read().query.getNode(target)).toBeDefined();
    expect(abortHarness.session.getSnapshot().selection).toEqual({ nodeIds: [target], edgeIds: [] });
  } finally {
    await abortHarness.host.dispose();
  }
});

test('Cut allows unrelated concurrent commits but rejects stale targets, ABA replacement, new incident edges, and changed Selection', async () => {
  const selected = nodeId('cut-concurrent-selected');
  const other = nodeId('cut-concurrent-other');
  const extraEdge = edgeId('cut-concurrent-incident');

  const scenarios = [
    'unrelated-commit',
    'target-replaced',
    'target-aba',
    'new-incident-edge',
    'selection-changed',
  ] as const;

  for (const scenario of scenarios) {
    let releaseWrite: (() => void) | undefined;
    const harness = await createHarness({
      transport: {
        readText: async () => '',
        writeText: () =>
          new Promise<void>((resolve) => {
            releaseWrite = resolve;
          }),
      },
      codec: { encode: () => 'encoded', decode: () => undefined },
    });
    try {
      harness.kernel.transact((tx) => {
        tx.nodes.add({ id: selected, type: 'task', position: { x: 10, y: 10 }, data: null });
        tx.nodes.add({ id: other, type: 'task', position: { x: 100, y: 10 }, data: null });
      });
      harness.session.setSelection({ nodeIds: [selected], edgeIds: [] });

      const pendingCut = harness.commands.execute(cutSelectionCommand, undefined);
      if (scenario === 'unrelated-commit') {
        harness.kernel.transact((tx) => {
          const node = tx.query.getNode(other)!;
          tx.nodes.replace(other, { ...node, position: { x: 200, y: 20 } });
        });
      } else if (scenario === 'target-replaced') {
        harness.kernel.transact((tx) => {
          const node = tx.query.getNode(selected)!;
          tx.nodes.replace(selected, { ...node, position: { x: 50, y: 50 } });
        });
      } else if (scenario === 'target-aba') {
        const snapshotNode = harness.kernel.read().query.getNode(selected)!;
        harness.kernel.transact((tx) => {
          tx.nodes.remove(selected);
        });
        harness.kernel.transact((tx) => {
          tx.nodes.add({ ...snapshotNode });
        });
        harness.session.setSelection({ nodeIds: [selected], edgeIds: [] });
      } else if (scenario === 'new-incident-edge') {
        harness.kernel.transact((tx) => {
          tx.edges.add({
            id: extraEdge,
            type: 'flow',
            source: { nodeId: selected },
            target: { nodeId: other },
            data: null,
          });
        });
      } else if (scenario === 'selection-changed') {
        harness.session.setSelection({ nodeIds: [other], edgeIds: [] });
      }

      const revisionBeforeRelease = harness.kernel.read().snapshot.revision;
      releaseWrite?.();

      if (scenario === 'unrelated-commit') {
        await expect(pendingCut).resolves.toMatchObject({ changeSet: { revision: revisionBeforeRelease + 1 } });
        expect(harness.kernel.read().query.getNode(selected)).toBeUndefined();
        expect(harness.kernel.read().query.getNode(other)?.position).toEqual({ x: 200, y: 20 });
      } else {
        await expect(pendingCut).rejects.toMatchObject({
          domain: 'plugin.clipboard',
          code: 'TARGET_CONFLICT',
        });
        expect(harness.kernel.read().snapshot.revision).toBe(revisionBeforeRelease);
        expect(harness.kernel.read().query.getNode(selected)).toBeDefined();
      }
    } finally {
      await harness.host.dispose();
    }
  }
});

test('Cut wraps Kernel invariant violations as COMMIT_FAILED without mutating state', async () => {
  const parent = nodeId('cut-parent');
  const child = nodeId('cut-child');
  const harness = await createHarness({
    transport: { readText: async () => '', writeText: async () => undefined },
    codec: { encode: () => 'encoded', decode: () => undefined },
  });
  try {
    harness.kernel.transact((tx) => {
      tx.nodes.add({ id: parent, type: 'group', position: { x: 0, y: 0 }, data: null });
      tx.nodes.add({ id: child, type: 'task', position: { x: 10, y: 10 }, parentId: parent, data: null });
    });
    harness.session.setSelection({ nodeIds: [parent], edgeIds: [] });

    await expect(harness.commands.execute(cutSelectionCommand, undefined)).rejects.toMatchObject({
      domain: 'plugin.clipboard',
      code: 'COMMIT_FAILED',
      cause: expect.objectContaining({ domain: 'kernel', code: 'INVALID_GRAPH' }),
    });
    expect(harness.kernel.read().snapshot.revision).toBe(1);
    expect(harness.kernel.read().query.getNode(parent)).toBeDefined();
    expect(harness.session.getSnapshot().selection).toEqual({ nodeIds: [parent], edgeIds: [] });
  } finally {
    await harness.host.dispose();
  }
});

test('Cut reports SELECTION_UPDATE_FAILED when a commit observer mutates Selection during Cut commit', async () => {
  const first = nodeId('cut-observer-first');
  const second = nodeId('cut-observer-second');
  const harness = await createHarness({
    transport: { readText: async () => '', writeText: async () => undefined },
    codec: { encode: () => 'encoded', decode: () => undefined },
  });
  try {
    harness.kernel.transact((tx) => {
      tx.nodes.add({ id: first, type: 'task', position: { x: 0, y: 0 }, data: null });
      tx.nodes.add({ id: second, type: 'task', position: { x: 50, y: 0 }, data: null });
    });
    harness.session.setSelection({ nodeIds: [first], edgeIds: [] });
    const stop = harness.kernel.observeCommits((commit) => {
      if (commit.changeSet.commandId === 'clipboard.cut') {
        harness.session.setSelection({ nodeIds: [second], edgeIds: [] });
      }
    });
    try {
      await expect(harness.commands.execute(cutSelectionCommand, undefined)).rejects.toMatchObject({
        domain: 'plugin.clipboard',
        code: 'SELECTION_UPDATE_FAILED',
        details: { committedRevision: 2 },
      });
    } finally {
      stop();
    }
  } finally {
    await harness.host.dispose();
  }
});

interface Harness {
  readonly host: PluginHost;
  readonly commands: CommandService;
  readonly history: HistoryService;
  readonly kernel: KernelService;
  readonly session: SessionService;
}

async function createHarness(options: {
  readonly transport: ClipboardTextTransport;
  readonly codec: CanvasFragmentTextCodec;
  readonly materializeIds?: ClipboardIdMaterializer;
}): Promise<Harness> {
  let commands: CommandService | undefined;
  let history: HistoryService | undefined;
  let kernel: KernelService | undefined;
  let session: SessionService | undefined;
  const consumer = definePlugin({
    requires: { commands: commandService, history: historyService, kernel: kernelService, session: sessionService },
    setup(context) {
      commands = context.services.commands;
      history = context.services.history;
      kernel = context.services.kernel;
      session = context.services.session;
    },
  });
  const host = createPluginHost();
  const installations = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(historyPlugin),
    host.install(
      createClipboardPlugin({
        transport: options.transport,
        codec: options.codec,
        materializeIds: options.materializeIds ?? (() => ({ nodes: [], edges: [] })),
      }),
    ),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!commands || !history || !kernel || !session) throw new Error('Expected Clipboard Cut test Runtime Services.');
  return { host, commands, history, kernel, session };
}

function createTokenClipboard(): {
  readonly transport: ClipboardTextTransport;
  readonly codec: CanvasFragmentTextCodec;
} {
  let text = '';
  let sequence = 0;
  const fragments = new Map<string, CanvasFragment>();
  return {
    transport: {
      async readText() {
        return text;
      },
      async writeText(value) {
        text = value;
      },
    },
    codec: {
      encode(fragment) {
        const token = `nodebraid:cut-test:${sequence}`;
        sequence += 1;
        fragments.set(token, fragment);
        return token;
      },
      decode(value) {
        return fragments.get(value);
      },
    },
  };
}
