import { expect, test } from 'bun:test';

import {
  commandPlugin,
  commandService,
  createPluginHost,
  definePlugin,
  deserializeCanvasDocument,
  edgeId,
  historyPlugin,
  historyService,
  kernelPlugin,
  kernelService,
  nodeId,
  redoCommand,
  serializeCanvasDocument,
  undoCommand,
  type CommandService,
  type HistoryService,
  type KernelService,
} from '@nodebraid/core';

import {
  exampleDraftStorageKey,
  openExampleDraft,
  type DraftFailure,
  type DraftStorage,
} from '../src/example-runtime/document-adapters';
import { exampleDataCodec } from '../src/example-runtime/example-data-codec';

async function createRuntime() {
  const host = createPluginHost();
  let services: { commands: CommandService; history: HistoryService; kernel: KernelService } | undefined;
  const installations = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(historyPlugin),
    host.install(
      definePlugin({
        requires: { commands: commandService, history: historyService, kernel: kernelService },
        setup(context) {
          services = context.services;
        },
      }),
    ),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!services) throw new Error('Expected real Kernel, Command, and History Services.');
  const discover = nodeId('example-discover');
  const compose = nodeId('example-compose');
  services.kernel.transact((transaction) => {
    transaction.nodes.add({
      id: discover,
      type: 'step',
      position: { x: 80, y: 100 },
      size: { width: 160, height: 88 },
      data: null,
    });
    transaction.nodes.add({
      id: compose,
      type: 'step',
      position: { x: 360, y: 260 },
      size: { width: 160, height: 88 },
      data: null,
    });
    transaction.edges.add({
      id: edgeId('example-initial-edge'),
      type: 'sequence',
      source: { nodeId: discover, portId: 'output' },
      target: { nodeId: compose, portId: 'input' },
      data: { label: 'Discover → compose', tags: [] },
    });
  });
  return { host, ...services };
}

function createMemoryStorage(initial?: Record<string, string>) {
  const entries = new Map<string, string>(Object.entries(initial ?? {}));
  let setError: unknown;
  let removeError: unknown;
  const storage: DraftStorage = {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      if (setError !== undefined) throw setError;
      entries.set(key, value);
    },
    removeItem: (key) => {
      if (removeError !== undefined) throw removeError;
      entries.delete(key);
    },
  };
  return {
    entries,
    storage,
    failSet(error: unknown) {
      setError = error;
    },
    failRemove(error: unknown) {
      removeError = error;
    },
  };
}

test('autosaves committed edits and atomically restores full graph with a fresh History Baseline', async () => {
  const store = createMemoryStorage();
  const failures: (DraftFailure | undefined)[] = [];
  const first = await createRuntime();
  try {
    const draft = await openExampleDraft(
      first,
      (failure) => failures.push(failure),
      () => store.storage,
    );
    expect(failures).toEqual([undefined]);
    expect(store.entries.has(exampleDraftStorageKey)).toBe(false);

    const review = nodeId('review-step');
    const reviewEdge = edgeId('review-edge');
    first.kernel.transact((transaction) => {
      const discover = first.kernel.read().query.getNode(nodeId('example-discover'))!;
      transaction.nodes.replace(discover.id, {
        ...discover,
        position: { x: 140, y: 180 },
        data: { label: 'Discover requirements', tags: ['saved', '中文'] },
      });
      transaction.nodes.add({
        id: review,
        type: 'step',
        parentId: discover.id,
        position: { x: 420, y: 400 },
        size: { width: 160, height: 88 },
        data: { label: 'Review', tags: ['gate'] },
      });
      transaction.edges.add({
        id: reviewEdge,
        type: 'flow',
        source: { nodeId: nodeId('example-compose'), portId: 'output' },
        target: { nodeId: review, portId: 'input' },
        data: { label: 'If approved', tags: ['branch'] },
      });
    });

    const expectedDocumentText = serializeCanvasDocument(first.kernel.read().snapshot, exampleDataCodec);
    expect(store.entries.get(exampleDraftStorageKey)).toBe(expectedDocumentText);
    const decoded = deserializeCanvasDocument(expectedDocumentText, exampleDataCodec);
    expect(decoded.nodes).toHaveLength(3);
    expect(decoded.edges).toHaveLength(2);
    draft.dispose();
  } finally {
    await first.host.dispose();
  }

  const refreshed = await createRuntime();
  try {
    const draft = await openExampleDraft(
      refreshed,
      (failure) => failures.push(failure),
      () => store.storage,
    );
    expect(failures.at(-1)).toBeUndefined();
    expect(refreshed.history.getSnapshot()).toEqual({
      canUndo: false,
      canRedo: false,
      undoCount: 0,
      redoCount: 0,
      isDirty: false,
    });
    await expect(refreshed.commands.execute(undoCommand, undefined)).rejects.toMatchObject({ code: 'UNDO_EMPTY' });

    const discover = refreshed.kernel.read().query.getNode(nodeId('example-discover'))!;
    expect(discover.position).toEqual({ x: 140, y: 180 });
    expect(discover.data).toEqual({ label: 'Discover requirements', tags: ['saved', '中文'] });
    const review = refreshed.kernel.read().query.getNode(nodeId('review-step'))!;
    expect(review.parentId).toBe(nodeId('example-discover'));
    expect(review.data).toEqual({ label: 'Review', tags: ['gate'] });
    const reviewEdge = refreshed.kernel.read().query.getEdge(edgeId('review-edge'))!;
    expect(reviewEdge.source).toEqual({ nodeId: nodeId('example-compose'), portId: 'output' });
    expect(reviewEdge.target).toEqual({ nodeId: nodeId('review-step'), portId: 'input' });
    expect(reviewEdge.data).toEqual({ label: 'If approved', tags: ['branch'] });

    const beforeNextEdit = serializeCanvasDocument(refreshed.kernel.read().snapshot, exampleDataCodec);
    refreshed.kernel.transact((transaction) => {
      transaction.nodes.replace(discover.id, { ...discover, position: { x: 200, y: 240 } });
    });
    expect(refreshed.history.getSnapshot()).toEqual({
      canUndo: true,
      canRedo: false,
      undoCount: 1,
      redoCount: 0,
      isDirty: true,
    });
    expect(store.entries.get(exampleDraftStorageKey)).toBe(
      serializeCanvasDocument(refreshed.kernel.read().snapshot, exampleDataCodec),
    );

    await refreshed.commands.execute(undoCommand, undefined);
    expect(refreshed.history.getSnapshot()).toEqual({
      canUndo: false,
      canRedo: true,
      undoCount: 0,
      redoCount: 1,
      isDirty: false,
    });
    expect(serializeCanvasDocument(refreshed.kernel.read().snapshot, exampleDataCodec)).toBe(beforeNextEdit);
    expect(store.entries.get(exampleDraftStorageKey)).toBe(beforeNextEdit);
    draft.dispose();
  } finally {
    await refreshed.host.dispose();
  }
});

test('corrupted draft preserves graph, History, and raw draft while pausing autosave until explicit clear', async () => {
  const corruptedPayloads = [
    '{broken',
    JSON.stringify({
      type: 'nodebraid/document',
      version: 3,
      dataFormat: exampleDataCodec.format,
      nodes: [],
      edges: [],
    }),
    JSON.stringify({ type: 'nodebraid/document', version: 1, dataFormat: 'other', nodes: [], edges: [] }),
    JSON.stringify({
      type: 'nodebraid/document',
      version: 1,
      dataFormat: exampleDataCodec.format,
      nodes: [{ id: 'a', type: 'step', position: { x: 0, y: 0 }, data: '{"label":42,"tags":[]}' }],
      edges: [],
    }),
    JSON.stringify({
      type: 'nodebraid/document',
      version: 1,
      dataFormat: exampleDataCodec.format,
      nodes: [],
      edges: [
        {
          id: 'broken-edge',
          type: 'flow',
          source: { nodeId: 'missing' },
          target: { nodeId: 'also-missing' },
          data: 'null',
        },
      ],
    }),
    // Valid Kernel documents that violate the Examples SVG Renderer / Port contracts
    JSON.stringify({
      type: 'nodebraid/document',
      version: 1,
      dataFormat: exampleDataCodec.format,
      nodes: [{ id: 'unsized', type: 'step', position: { x: 0, y: 0 }, data: 'null' }],
      edges: [],
    }),
    JSON.stringify({
      type: 'nodebraid/document',
      version: 1,
      dataFormat: exampleDataCodec.format,
      nodes: [
        { id: 'zero-size', type: 'step', position: { x: 0, y: 0 }, size: { width: 0, height: 88 }, data: 'null' },
      ],
      edges: [],
    }),
    JSON.stringify({
      type: 'nodebraid/document',
      version: 1,
      dataFormat: exampleDataCodec.format,
      nodes: [
        { id: 'far-a', type: 'step', position: { x: 1.5e308, y: 0 }, size: { width: 160, height: 88 }, data: 'null' },
        { id: 'far-b', type: 'step', position: { x: -0.2e308, y: 0 }, size: { width: 160, height: 88 }, data: 'null' },
      ],
      edges: [
        {
          id: 'overflow-bezier',
          type: 'flow',
          source: { nodeId: 'far-a', portId: 'output' },
          target: { nodeId: 'far-b', portId: 'input' },
          data: 'null',
        },
      ],
    }),
    JSON.stringify({
      type: 'nodebraid/document',
      version: 1,
      dataFormat: exampleDataCodec.format,
      nodes: [{ id: 'loop', type: 'step', position: { x: 0, y: 0 }, size: { width: 160, height: 88 }, data: 'null' }],
      edges: [
        {
          id: 'self-loop',
          type: 'sequence',
          source: { nodeId: 'loop', portId: 'output' },
          target: { nodeId: 'loop', portId: 'input' },
          data: 'null',
        },
      ],
    }),
    JSON.stringify({
      type: 'nodebraid/document',
      version: 1,
      dataFormat: exampleDataCodec.format,
      nodes: [
        { id: 'note-1', type: 'note', position: { x: 0, y: 0 }, size: { width: 160, height: 88 }, data: 'null' },
        { id: 'step-1', type: 'step', position: { x: 240, y: 0 }, size: { width: 160, height: 88 }, data: 'null' },
      ],
      edges: [
        {
          id: 'bad-port',
          type: 'flow',
          source: { nodeId: 'note-1', portId: 'output' },
          target: { nodeId: 'step-1', portId: 'input' },
          data: 'null',
        },
      ],
    }),
    JSON.stringify({
      type: 'nodebraid/document',
      version: 1,
      dataFormat: exampleDataCodec.format,
      nodes: [
        { id: 'zero-step', type: 'step', position: { x: 0, y: 0 }, size: { width: 0, height: 0 }, data: 'null' },
        { id: 'step-2', type: 'step', position: { x: 240, y: 0 }, size: { width: 160, height: 88 }, data: 'null' },
      ],
      edges: [
        {
          id: 'zero-port',
          type: 'flow',
          source: { nodeId: 'zero-step', portId: 'output' },
          target: { nodeId: 'step-2', portId: 'input' },
          data: 'null',
        },
      ],
    }),
  ];

  for (const raw of corruptedPayloads) {
    const store = createMemoryStorage({ [exampleDraftStorageKey]: raw });
    const failures: (DraftFailure | undefined)[] = [];
    const runtime = await createRuntime();
    try {
      runtime.kernel.transact((transaction) => {
        const discover = runtime.kernel.read().query.getNode(nodeId('example-discover'))!;
        transaction.nodes.replace(discover.id, { ...discover, position: { x: 99, y: 101 } });
      });
      await runtime.commands.execute(undoCommand, undefined);
      const viewBeforeOpen = runtime.kernel.read();
      const historyBeforeOpen = runtime.history.getSnapshot();
      expect(historyBeforeOpen).toEqual({
        canUndo: true,
        canRedo: true,
        undoCount: 1,
        redoCount: 1,
        isDirty: true,
      });

      const draft = await openExampleDraft(
        runtime,
        (failure) => failures.push(failure),
        () => store.storage,
      );
      expect(failures).toHaveLength(1);
      expect(failures[0]?.operation).toBe('restore');
      expect(failures[0]?.cause).toBeInstanceOf(Error);
      expect(runtime.kernel.read()).toBe(viewBeforeOpen);
      expect(runtime.history.getSnapshot()).toBe(historyBeforeOpen);

      // Ordinary edits, redo, and undo must not overwrite the corrupted draft while autosave is paused.
      await runtime.commands.execute(redoCommand, undefined);
      await runtime.commands.execute(undoCommand, undefined);
      runtime.kernel.transact((transaction) => {
        const compose = runtime.kernel.read().query.getNode(nodeId('example-compose'))!;
        transaction.nodes.replace(compose.id, { ...compose, position: { x: 400, y: 300 } });
      });
      expect(store.entries.get(exampleDraftStorageKey)).toBe(raw);

      // Explicit clear removes the corrupted draft so a remounted runtime resumes autosave.
      draft.clear();
      expect(store.entries.has(exampleDraftStorageKey)).toBe(false);
      draft.dispose();
    } finally {
      await runtime.host.dispose();
    }

    const remounted = await createRuntime();
    try {
      const remountFailures: (DraftFailure | undefined)[] = [];
      const draft = await openExampleDraft(
        remounted,
        (failure) => remountFailures.push(failure),
        () => store.storage,
      );
      expect(remountFailures).toEqual([undefined]);
      remounted.kernel.transact((transaction) => {
        const discover = remounted.kernel.read().query.getNode(nodeId('example-discover'))!;
        transaction.nodes.replace(discover.id, { ...discover, position: { x: 110, y: 120 } });
      });
      expect(store.entries.get(exampleDraftStorageKey)).toBe(
        serializeCanvasDocument(remounted.kernel.read().snapshot, exampleDataCodec),
      );
      draft.dispose();
    } finally {
      await remounted.host.dispose();
    }
  }
});

test('explicit clear stops further autosaves from the old runtime and propagates clear failures', async () => {
  const store = createMemoryStorage();
  const failures: (DraftFailure | undefined)[] = [];
  const runtime = await createRuntime();
  try {
    const draft = await openExampleDraft(
      runtime,
      (failure) => failures.push(failure),
      () => store.storage,
    );
    runtime.kernel.transact((transaction) => {
      const discover = runtime.kernel.read().query.getNode(nodeId('example-discover'))!;
      transaction.nodes.replace(discover.id, { ...discover, position: { x: 120, y: 140 } });
    });
    expect(store.entries.has(exampleDraftStorageKey)).toBe(true);

    const clearFailure = new DOMException('Storage blocked', 'SecurityError');
    store.failRemove(clearFailure);
    expect(() => draft.clear()).toThrow(clearFailure);
    expect(store.entries.has(exampleDraftStorageKey)).toBe(true);

    store.failRemove(undefined);
    draft.clear();
    expect(store.entries.has(exampleDraftStorageKey)).toBe(false);

    // Late commits on the old runtime before disposal must not write the cleared draft back.
    runtime.kernel.transact((transaction) => {
      const discover = runtime.kernel.read().query.getNode(nodeId('example-discover'))!;
      transaction.nodes.replace(discover.id, { ...discover, position: { x: 150, y: 170 } });
    });
    expect(store.entries.has(exampleDraftStorageKey)).toBe(false);
    draft.dispose();
  } finally {
    await runtime.host.dispose();
  }
});

test('storage getter failure preserves the usable graph and lets explicit clear retry storage access', async () => {
  const store = createMemoryStorage({ [exampleDraftStorageKey]: '{broken' });
  const blockedError = new DOMException('Access denied', 'SecurityError');
  let blocked = true;
  const getStorage = () => {
    if (blocked) throw blockedError;
    return store.storage;
  };
  const failures: (DraftFailure | undefined)[] = [];
  const runtime = await createRuntime();
  try {
    const draft = await openExampleDraft(runtime, (failure) => failures.push(failure), getStorage);
    expect(failures).toEqual([{ operation: 'restore', cause: blockedError }]);
    expect(() => draft.clear()).toThrow(blockedError);

    blocked = false;
    draft.clear();
    expect(store.entries.has(exampleDraftStorageKey)).toBe(false);
    draft.dispose();
  } finally {
    await runtime.host.dispose();
  }
});

test('save failure reports the cause, preserves the usable graph and previous draft, and recovers on later commits', async () => {
  const store = createMemoryStorage();
  const failures: (DraftFailure | undefined)[] = [];
  const runtime = await createRuntime();
  try {
    const draft = await openExampleDraft(
      runtime,
      (failure) => failures.push(failure),
      () => store.storage,
    );
    runtime.kernel.transact((transaction) => {
      const discover = runtime.kernel.read().query.getNode(nodeId('example-discover'))!;
      transaction.nodes.replace(discover.id, { ...discover, position: { x: 130, y: 150 } });
    });
    const lastSaved = store.entries.get(exampleDraftStorageKey)!;
    expect(lastSaved).toBe(serializeCanvasDocument(runtime.kernel.read().snapshot, exampleDataCodec));

    const quotaError = new DOMException('Quota exceeded', 'QuotaExceededError');
    store.failSet(quotaError);
    runtime.kernel.transact((transaction) => {
      const discover = runtime.kernel.read().query.getNode(nodeId('example-discover'))!;
      transaction.nodes.replace(discover.id, { ...discover, position: { x: 999, y: 999 } });
    });
    expect(failures.at(-1)).toEqual({ operation: 'save', cause: quotaError });
    expect(runtime.kernel.read().query.getNode(nodeId('example-discover'))?.position).toEqual({ x: 999, y: 999 });
    expect(store.entries.get(exampleDraftStorageKey)).toBe(lastSaved);

    // Once storage accepts writes again, Undo saves cleanly and clears the draft failure.
    store.failSet(undefined);
    await runtime.commands.execute(undoCommand, undefined);
    expect(failures.at(-1)).toBeUndefined();
    expect(store.entries.get(exampleDraftStorageKey)).toBe(lastSaved);
    draft.dispose();
  } finally {
    await runtime.host.dispose();
  }
});
