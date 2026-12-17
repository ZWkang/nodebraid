import { expect, test } from 'bun:test';
import {
  createCanvasKernel,
  edgeId,
  KernelPluginError,
  nodeId,
  RendererError,
  RendererPluginError,
  type CanvasNode,
} from '@nodebraid/core';

import {
  createNodeDraft,
  createTitleDraft,
  isNodeDraftDirty,
  isTitleDraftDirty,
  materializeNodeDraft,
  projectNodeEditor,
  readInlineTitleHitNode,
  reconcileNodeDraft,
  reconcileTitleDraft,
} from '../src/example-runtime/node-draft';

const source = {
  id: 'draft-node',
  type: 'application-defined',
  position: { x: 1, y: 2 },
  data: Object.freeze({ label: 'Original', tags: Object.freeze(['comma,inside', 'line\nbreak', '中文']) }),
} as CanvasNode;

test('an unchanged application form preserves the original opaque data, including null', () => {
  const draft = createNodeDraft(source);
  expect(isNodeDraftDirty(draft)).toBe(false);
  expect(materializeNodeDraft(draft)).toBe(source.data);
  const empty = createNodeDraft({ ...source, data: null });
  expect(materializeNodeDraft(empty)).toBeNull();
});

test('editing a label preserves exact tag values without mutating the source', () => {
  const draft = { ...createNodeDraft(source), label: 'Changed' };
  expect(isNodeDraftDirty(draft)).toBe(true);
  expect(materializeNodeDraft(draft)).toEqual({ label: 'Changed', tags: ['comma,inside', 'line\nbreak', '中文'] });
  expect(source.data).toEqual({ label: 'Original', tags: ['comma,inside', 'line\nbreak', '中文'] });
});

test('invalid application tag input fails before a Node Command is called', () => {
  expect(() => materializeNodeDraft({ ...createNodeDraft(source), tags: '[' })).toThrow(SyntaxError);
  expect(() => materializeNodeDraft({ ...createNodeDraft(source), tags: '[1]' })).toThrow(TypeError);
});

test('formatting-only tag changes preserve the original data reference, including null', () => {
  const draft = createNodeDraft(source);
  expect(materializeNodeDraft({ ...draft, tags: JSON.stringify(JSON.parse(draft.tags), null, 2) })).toBe(source.data);
  const emptyNode = { ...source, data: null };
  const emptyDraft = createNodeDraft(emptyNode);
  expect(materializeNodeDraft({ ...emptyDraft, tags: '[ ]' })).toBeNull();
  expect(materializeNodeDraft({ ...emptyDraft, tags: '\n[\n]\n' })).toBeNull();
  expect(materializeNodeDraft({ ...emptyDraft, label: 'Named', tags: '[ ]' })).toEqual({ label: 'Named', tags: [] });
  expect(materializeNodeDraft({ ...emptyDraft, tags: '["tag"]' })).toEqual({ label: '', tags: ['tag'] });
});

test('inline title drafts reconcile clean node updates and removals while preserving dirty drafts', () => {
  const draft = createTitleDraft(source, 2);
  expect(isTitleDraftDirty(draft)).toBe(false);
  expect(reconcileTitleDraft(undefined, source)).toBeUndefined();
  expect(reconcileTitleDraft(draft, source)).toBe(draft);
  expect(reconcileTitleDraft(draft, undefined)).toBeUndefined();

  const movedAndRenamed = {
    ...source,
    position: { x: 40, y: 80 },
    data: { label: 'Renamed', tags: [] },
  } as CanvasNode;
  const reconciled = reconcileTitleDraft(draft, movedAndRenamed);
  expect(reconciled).toEqual({
    expectedNode: movedAndRenamed,
    original: 'Renamed',
    label: 'Renamed',
    openCount: 2,
  });

  const dirty = { ...draft, label: 'Unsaved title' };
  expect(isTitleDraftDirty(dirty)).toBe(true);
  expect(reconcileTitleDraft(dirty, movedAndRenamed)).toBe(dirty);
  expect(reconcileTitleDraft(dirty, undefined)).toBe(dirty);
});

test('inline title hit testing ignores disposal and terminal sync-failed states while rethrowing unexpected errors', () => {
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => transaction.nodes.add(source));
  const node = kernel.read().query.getNode(source.id)!;
  const hitPoint = { x: 20, y: 30 };

  expect(
    readInlineTitleHitNode(
      {
        renderer: { hitTest: () => ({ type: 'node', nodeId: source.id, worldPoint: hitPoint }) },
        kernel: { read: () => kernel.read() },
      },
      hitPoint,
    ),
  ).toBe(node);
  expect(
    readInlineTitleHitNode(
      {
        renderer: { hitTest: () => ({ type: 'canvas', worldPoint: hitPoint }) },
        kernel: { read: () => kernel.read() },
      },
      hitPoint,
    ),
  ).toBeUndefined();

  for (const inactiveRendererError of [
    new RendererPluginError('SERVICE_DISPOSED', 'disposed'),
    new RendererPluginError('SYNC_FAILED', 'sync broke'),
    new RendererError('RENDERER_DISPOSED', 'disposed'),
  ]) {
    expect(
      readInlineTitleHitNode(
        {
          renderer: {
            hitTest: () => {
              throw inactiveRendererError;
            },
          },
          kernel: { read: () => kernel.read() },
        },
        hitPoint,
      ),
    ).toBeUndefined();
  }
  expect(
    readInlineTitleHitNode(
      {
        renderer: { hitTest: () => ({ type: 'node', nodeId: source.id, worldPoint: hitPoint }) },
        kernel: {
          read: () => {
            throw new KernelPluginError('SERVICE_DISPOSED', 'disposed');
          },
        },
      },
      hitPoint,
    ),
  ).toBeUndefined();

  const invalidPoint = new RendererError('INVALID_SCREEN_POINT', 'bad point');
  const alreadyBound = new RendererPluginError('INTERACTION_ALREADY_BOUND', 'already bound');
  const unexpected = new Error('unexpected hit-test failure');
  for (const fatalError of [invalidPoint, alreadyBound, unexpected]) {
    expect(() =>
      readInlineTitleHitNode(
        {
          renderer: {
            hitTest: () => {
              throw fatalError;
            },
          },
          kernel: { read: () => kernel.read() },
        },
        hitPoint,
      ),
    ).toThrow(fatalError);
  }
});

test('clean drafts follow selection while unsaved input remains bound to its source', () => {
  const draft = createNodeDraft(source);
  const selected = { ...source, id: 'other-node', data: null } as CanvasNode;
  expect(reconcileNodeDraft(draft, source)).toBe(draft);
  expect(reconcileNodeDraft(draft, selected)).toEqual(createNodeDraft(selected));
  expect(reconcileNodeDraft(draft, undefined)).toBeUndefined();
  expect(reconcileNodeDraft(undefined, selected)).toEqual(createNodeDraft(selected));

  const edited = { ...draft, label: 'Unsaved' };
  expect(reconcileNodeDraft(edited, selected)).toBe(edited);
  expect(reconcileNodeDraft(edited, undefined)).toBe(edited);
  expect(reconcileNodeDraft(edited, { ...source, position: { x: 30, y: 40 } })).toBe(edited);
});

test('the editor only selects a single Node and keeps an explicit apply-and-switch target', () => {
  const kernel = createCanvasKernel();
  const other = { ...source, id: nodeId('other-node'), data: null };
  kernel.transact((transaction) => {
    transaction.nodes.add(source);
    transaction.nodes.add(other);
    transaction.edges.add({
      id: edgeId('connection'),
      type: 'flow',
      source: { nodeId: source.id },
      target: { nodeId: other.id },
      data: null,
    });
  });
  const view = kernel.read();
  const current = view.query.getNode(source.id)!;
  const draft = createNodeDraft(current);
  const selected = projectNodeEditor(view, { nodeIds: [source.id], edgeIds: [] }, draft);
  expect(selected.selected).toBe(current);
  expect(selected.dirty).toBe(false);
  expect(selected.afterApplyNodeId).toBe(source.id);
  for (const selection of [
    { nodeIds: [], edgeIds: [] },
    { nodeIds: [source.id, other.id], edgeIds: [] },
    { nodeIds: [source.id], edgeIds: [edgeId('connection')] },
  ]) {
    expect(projectNodeEditor(view, selection, undefined).selected).toBeUndefined();
  }

  const edited = { ...draft, label: 'Unsaved' };
  const switching = projectNodeEditor(view, { nodeIds: [other.id], edgeIds: [] }, edited);
  expect(switching.selected).toBe(view.query.getNode(other.id));
  expect(switching.current).toBe(current);
  expect(switching.dirty).toBe(true);
  expect(switching.switching).toBe(true);
  expect(switching.stale).toBe(false);
  expect(switching.afterApplyNodeId).toBe(other.id);
  expect(projectNodeEditor(view, { nodeIds: [], edgeIds: [] }, edited).afterApplyNodeId).toBeUndefined();
});

test('a dirty draft exposes replacement or deletion without treating unrelated edits as stale', () => {
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => transaction.nodes.add(source));
  const expectedNode = kernel.read().query.getNode(source.id)!;
  const draft = { ...createNodeDraft(expectedNode), label: 'Unsaved' };
  const selection = { nodeIds: [source.id], edgeIds: [] };
  kernel.transact((transaction) => transaction.nodes.add({ ...source, id: nodeId('other') }));
  expect(projectNodeEditor(kernel.read(), selection, draft).stale).toBe(false);

  kernel.transact((transaction) =>
    transaction.nodes.replace(source.id, { ...expectedNode, position: { x: 30, y: 40 } }),
  );
  const moved = projectNodeEditor(kernel.read(), selection, draft);
  expect(moved.current).toBe(kernel.read().query.getNode(source.id));
  expect(moved.stale).toBe(true);
  expect(moved.switching).toBe(false);
  expect(moved.afterApplyNodeId).toBe(source.id);
  kernel.transact((transaction) => transaction.nodes.remove(source.id));
  const deleted = projectNodeEditor(kernel.read(), { nodeIds: [], edgeIds: [] }, draft);
  expect(deleted.current).toBeUndefined();
  expect(deleted.stale).toBe(true);
  expect(deleted.switching).toBe(true);
});
