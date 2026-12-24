import {
  acceptCanvasFragment,
  CanvasFragmentError,
  captureCanvasFragment,
  materializeCanvasFragment,
  type CanvasFragment,
} from '@nodebraid/canvas-fragment';
import type {
  CanvasFragmentEdgeDataTransformer,
  CanvasFragmentNodeDataTransformer,
  MissingParentPolicy,
} from '@nodebraid/canvas-fragment';
import type { CanvasCommit, CanvasEdge, EdgeId, NodeId, Point } from '@nodebraid/kernel';
import { defineCommand, type CommandHandler } from '@nodebraid/plugin-command';
import type { KernelService } from '@nodebraid/plugin-kernel';
import type { SessionService } from '@nodebraid/plugin-session';

import { ClipboardError } from './clipboard-error';
import type {
  ClipboardCopyResult,
  ClipboardCutResult,
  ClipboardPasteResult,
  CreateClipboardPluginOptions,
} from './contracts';

export interface AcceptedClipboardPluginOptions {
  readonly transport: CreateClipboardPluginOptions['transport'];
  readonly codec: CreateClipboardPluginOptions['codec'];
  readonly materializeIds: CreateClipboardPluginOptions['materializeIds'];
  readonly offset: Point;
  readonly includeDescendants: boolean;
  readonly missingParentPolicy: MissingParentPolicy;
  readonly transformNodeData?: CanvasFragmentNodeDataTransformer;
  readonly transformEdgeData?: CanvasFragmentEdgeDataTransformer;
}

export const copySelectionToClipboardCommand = defineCommand<void, ClipboardCopyResult>('clipboard.copy');
export const cutSelectionCommand = defineCommand<void, ClipboardCutResult>('clipboard.cut');
export const pasteClipboardCommand = defineCommand<void, CanvasCommit>('clipboard.paste');

export function createCopySelectionToClipboardHandler(
  kernel: KernelService,
  session: SessionService,
  options: AcceptedClipboardPluginOptions,
): CommandHandler<void, ClipboardCopyResult> {
  return async (_input, execution) => {
    execution.signal.throwIfAborted();
    const selection = session.getSnapshot().selection;
    const fragment = captureCanvasFragment(kernel.read(), selection, {
      includeDescendants: options.includeDescendants,
    });
    if (!fragment) return null;
    await encodeAndWriteFragment(fragment, options, execution.signal);
    return fragment;
  };
}

export function createCutSelectionHandler(
  kernel: KernelService,
  session: SessionService,
  options: AcceptedClipboardPluginOptions,
): CommandHandler<void, ClipboardCutResult> {
  return async (_input, execution) => {
    execution.signal.throwIfAborted();
    const selection = session.getSnapshot().selection;
    const sourceView = kernel.read();
    const fragment = captureCanvasFragment(sourceView, selection, {
      includeDescendants: options.includeDescendants,
    });
    if (!fragment) return null;

    const selectedNodes = fragment.nodes;
    const incidentIdsByNode = new Map<NodeId, readonly EdgeId[]>();
    const deletionEdgesById = new Map<EdgeId, CanvasEdge>();
    for (const node of selectedNodes) {
      const incident = sourceView.query.getIncidentEdges(node.id);
      incidentIdsByNode.set(node.id, incident.map((edge) => edge.id).sort(compareIds));
      for (const edge of incident) deletionEdgesById.set(edge.id, edge);
    }
    const deletionEdges = [...deletionEdgesById.values()].sort((left, right) => compareIds(left.id, right.id));

    await encodeAndWriteFragment(fragment, options, execution.signal);

    let commit: CanvasCommit | null;
    try {
      commit = kernel.transact(
        (transaction) => {
          if (session.getSnapshot().selection !== selection) {
            throwTargetConflict('Clipboard Cut Selection changed.');
          }
          for (const node of selectedNodes) {
            if (transaction.query.getNode(node.id) !== node) {
              throwTargetConflict('Clipboard Cut target evidence is stale.');
            }
            const currentIncidentIds = transaction.query
              .getIncidentEdges(node.id)
              .map((edge) => edge.id)
              .sort(compareIds);
            const expectedIncidentIds = incidentIdsByNode.get(node.id) ?? [];
            if (!arraysEqual(currentIncidentIds, expectedIncidentIds)) {
              throwTargetConflict('Clipboard Cut target evidence is stale.');
            }
          }
          for (const edge of deletionEdges) {
            if (transaction.query.getEdge(edge.id) !== edge) {
              throwTargetConflict('Clipboard Cut target evidence is stale.');
            }
          }
          for (const edge of deletionEdges) transaction.edges.remove(edge.id);
          for (const node of selectedNodes) transaction.nodes.remove(node.id);
        },
        { origin: 'clipboard-cut', commandId: execution.commandId },
      );
    } catch (error) {
      if (error instanceof ClipboardError) throw error;
      throw new ClipboardError(
        'COMMIT_FAILED',
        'Clipboard Cut could not commit the deletion.',
        {},
        {
          cause: error,
        },
      );
    }
    if (!commit) throw new ClipboardError('COMMIT_FAILED', 'Clipboard Cut must create a Canvas Commit.');

    const expectedRemainingEdgeIds = selection.edgeIds.filter((id) => !deletionEdgesById.has(id));
    let currentSelection;
    try {
      currentSelection = session.getSnapshot().selection;
    } catch (error) {
      throwSelectionUpdateFailed('Cut', commit.changeSet.revision, error);
    }
    if (currentSelection.nodeIds.length !== 0 || !arraysEqual(currentSelection.edgeIds, expectedRemainingEdgeIds)) {
      throwSelectionUpdateFailed('Cut', commit.changeSet.revision);
    }
    if (currentSelection.edgeIds.length > 0) {
      try {
        session.clearSelection();
      } catch (error) {
        throwSelectionUpdateFailed('Cut', commit.changeSet.revision, error);
      }
    }
    return commit;
  };
}

async function encodeAndWriteFragment(
  fragment: CanvasFragment,
  options: AcceptedClipboardPluginOptions,
  signal: AbortSignal,
): Promise<void> {
  let text: string;
  try {
    text = options.codec.encode(fragment);
  } catch (error) {
    throw new ClipboardError(
      'CODEC_ENCODE_FAILED',
      'Clipboard codec could not encode the Canvas Fragment.',
      {},
      {
        cause: error,
      },
    );
  }
  if (typeof text !== 'string') {
    throw new ClipboardError('CODEC_ENCODE_FAILED', 'Clipboard codec must encode the Canvas Fragment as text.');
  }
  signal.throwIfAborted();
  try {
    await options.transport.writeText(text, signal);
  } catch (error) {
    if (signal.aborted && Object.is(error, signal.reason)) throw error;
    throw new ClipboardError(
      'TRANSPORT_WRITE_FAILED',
      'Clipboard transport could not write text.',
      {},
      {
        cause: error,
      },
    );
  }
  signal.throwIfAborted();
}

export function createPasteClipboardHandler(
  kernel: KernelService,
  session: SessionService,
  options: AcceptedClipboardPluginOptions,
): CommandHandler<void, ClipboardPasteResult> {
  return async (_input, execution) => {
    execution.signal.throwIfAborted();
    let text: string;
    try {
      text = await options.transport.readText(execution.signal);
    } catch (error) {
      if (execution.signal.aborted && Object.is(error, execution.signal.reason)) throw error;
      throw new ClipboardError(
        'TRANSPORT_READ_FAILED',
        'Clipboard transport could not read text.',
        {},
        {
          cause: error,
        },
      );
    }
    execution.signal.throwIfAborted();
    if (typeof text !== 'string') {
      throw new ClipboardError('TRANSPORT_READ_FAILED', 'Clipboard transport must read text.');
    }
    let decoded: unknown;
    try {
      decoded = options.codec.decode(text);
    } catch (error) {
      throw new ClipboardError('CODEC_DECODE_FAILED', 'Clipboard codec could not decode text.', {}, { cause: error });
    }
    let fragment;
    try {
      fragment = acceptCanvasFragment(decoded);
    } catch (error) {
      if (error instanceof CanvasFragmentError && error.code === 'INVALID_FRAGMENT') {
        throw new ClipboardError(
          'INVALID_FRAGMENT',
          'Clipboard text did not contain a valid Canvas Fragment.',
          {},
          {
            cause: error,
          },
        );
      }
      throw error;
    }
    execution.signal.throwIfAborted();
    let rawMaterialization;
    try {
      rawMaterialization = options.materializeIds(
        Object.freeze({
          nodeIds: fragment.selection.nodeIds,
          edgeIds: Object.freeze(fragment.edges.map((edge) => edge.id)),
        }),
      );
    } catch (error) {
      throw new ClipboardError('INVALID_MATERIALIZATION', 'Clipboard ID materializer failed.', {}, { cause: error });
    }
    let asynchronousMaterialization: boolean;
    try {
      asynchronousMaterialization = isThenable(rawMaterialization);
    } catch (error) {
      throw new ClipboardError(
        'INVALID_MATERIALIZATION',
        'Clipboard ID materialization is malformed.',
        {},
        {
          cause: error,
        },
      );
    }
    if (asynchronousMaterialization) {
      throw new ClipboardError('INVALID_MATERIALIZATION', 'Clipboard ID materializer must be synchronous.');
    }
    let materialized;
    try {
      let existingParentIds: Set<NodeId> | undefined;
      if (options.missingParentPolicy === 'detach') {
        const targetView = kernel.read();
        existingParentIds = new Set<NodeId>();
        for (const node of fragment.nodes) {
          if (node.parentId !== undefined && targetView.query.getNode(node.parentId)) {
            existingParentIds.add(node.parentId);
          }
        }
      }
      materialized = materializeCanvasFragment(fragment, rawMaterialization, options.offset, {
        missingParentPolicy: options.missingParentPolicy,
        ...(existingParentIds === undefined ? {} : { existingParentIds }),
        ...(options.transformNodeData === undefined ? {} : { transformNodeData: options.transformNodeData }),
        ...(options.transformEdgeData === undefined ? {} : { transformEdgeData: options.transformEdgeData }),
      });
    } catch (error) {
      if (error instanceof CanvasFragmentError && error.code === 'INVALID_MATERIALIZATION') {
        throw new ClipboardError(
          'INVALID_MATERIALIZATION',
          error.message,
          {},
          {
            cause: error,
          },
        );
      }
      throw error;
    }
    execution.signal.throwIfAborted();
    const selection = session.getSnapshot().selection;
    let commit: CanvasCommit | null;
    try {
      commit = kernel.transact(
        (transaction) => {
          if (session.getSnapshot().selection !== selection) throwTargetConflict('Clipboard Paste Selection changed.');
          const materializedNodeIds = new Set(materialized.nodes.map((node) => node.id));
          for (const node of materialized.nodes) {
            if (transaction.query.getNode(node.id)) throwTargetConflict('Clipboard Paste Node ID is unavailable.');
            if (
              node.parentId !== undefined &&
              !materializedNodeIds.has(node.parentId) &&
              !transaction.query.getNode(node.parentId)
            ) {
              throwTargetConflict('Clipboard Paste external parent is unavailable.');
            }
          }
          for (const edge of materialized.edges) {
            if (transaction.query.getEdge(edge.id)) throwTargetConflict('Clipboard Paste Edge ID is unavailable.');
          }
          for (const node of materialized.nodes) transaction.nodes.add(node);
          for (const edge of materialized.edges) transaction.edges.add(edge);
        },
        { origin: 'clipboard-paste', commandId: execution.commandId },
      );
    } catch (error) {
      if (error instanceof ClipboardError) throw error;
      throw new ClipboardError(
        'COMMIT_FAILED',
        'Clipboard Paste could not commit the Canvas Fragment.',
        {},
        {
          cause: error,
        },
      );
    }
    if (!commit) throw new ClipboardError('COMMIT_FAILED', 'Clipboard Paste must create a Canvas Commit.');
    let currentSelection;
    try {
      currentSelection = session.getSnapshot().selection;
    } catch (error) {
      throwSelectionUpdateFailed('Paste', commit.changeSet.revision, error);
    }
    if (currentSelection !== selection) throwSelectionUpdateFailed('Paste', commit.changeSet.revision);
    try {
      session.setSelection(materialized.selection);
    } catch (error) {
      throwSelectionUpdateFailed('Paste', commit.changeSet.revision, error);
    }
    return commit;
  };
}

function arraysEqual<Value>(left: readonly Value[], right: readonly Value[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function isThenable(value: unknown): boolean {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof Reflect.get(value, 'then') === 'function'
  );
}

function throwTargetConflict(message: string): never {
  throw new ClipboardError('TARGET_CONFLICT', message);
}

function throwSelectionUpdateFailed(operation: 'Cut' | 'Paste', committedRevision: number, cause?: unknown): never {
  throw new ClipboardError(
    'SELECTION_UPDATE_FAILED',
    `Clipboard ${operation} committed but could not apply its result Selection.`,
    { committedRevision },
    { cause },
  );
}
