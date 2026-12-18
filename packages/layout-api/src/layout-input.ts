import type { CanvasView } from '@nodebraid/kernel';

import type { LayoutInput, LayoutInputOptions } from './contracts';
import { describeValueType, LayoutError } from './layout-error';

export function createLayoutInput(view: CanvasView, options: LayoutInputOptions): LayoutInput {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Layout Request options must be an object.',
      Object.freeze({
        issue: 'INVALID_OPTIONS',
        receivedType: describeInputType(options),
      }),
    );
  }
  const mode = options.mode;
  if (typeof mode !== 'string') {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Layout mode must be full or incremental.',
      Object.freeze({
        issue: 'INVALID_MODE',
        receivedType: describeValueType(mode),
      }),
    );
  }
  if (mode !== 'full' && mode !== 'incremental') {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Layout mode must be full or incremental.',
      Object.freeze({ issue: 'INVALID_MODE', mode }),
    );
  }
  const fixedNodeIds = collectFixedNodeIds(view, options.fixedNodeIds);
  const nodes = view.snapshot.nodes.map((node) => {
    if (node.size === undefined) {
      throw new LayoutError(
        'INVALID_INPUT',
        `Node "${node.id}" must have a Size before Layout.`,
        Object.freeze({ issue: 'MISSING_SIZE', nodeId: node.id }),
      );
    }
    if (node.parentId !== undefined) {
      throw new LayoutError(
        'INVALID_INPUT',
        `Nested Node "${node.id}" is not supported by the first Layout version.`,
        Object.freeze({ issue: 'UNSUPPORTED_NESTING', nodeId: node.id, parentId: node.parentId }),
      );
    }
    return Object.freeze({
      id: node.id,
      position: Object.freeze({ ...node.position }),
      size: Object.freeze({ ...node.size }),
      fixed: fixedNodeIds.has(node.id),
    });
  });
  const edges = view.snapshot.edges.map((edge) =>
    Object.freeze({
      id: edge.id,
      sourceNodeId: edge.source.nodeId,
      targetNodeId: edge.target.nodeId,
    }),
  );
  return Object.freeze({
    revision: view.snapshot.revision,
    mode,
    nodes: Object.freeze(nodes),
    edges: Object.freeze(edges),
  });
}

function collectFixedNodeIds(
  view: CanvasView,
  value: unknown,
): ReadonlySet<LayoutInputOptions['fixedNodeIds'][number]> {
  if (!isObjectLike(value)) {
    throwInvalidFixedNodes(value);
  }
  const iteratorMethod = (value as { readonly [Symbol.iterator]?: unknown })[Symbol.iterator];
  if (typeof iteratorMethod !== 'function') {
    throwInvalidFixedNodes(value);
  }
  const iterator = Reflect.apply(iteratorMethod, value, []) as unknown;
  if (!isObjectLike(iterator)) {
    throwInvalidFixedNodes(value);
  }
  const nextMethod = (iterator as { readonly next?: unknown }).next;
  if (typeof nextMethod !== 'function') {
    throwInvalidFixedNodes(value);
  }
  const fixedNodeIds = new Set<LayoutInputOptions['fixedNodeIds'][number]>();
  while (true) {
    const step = Reflect.apply(nextMethod, iterator, []) as unknown;
    if (!isObjectLike(step)) {
      throwInvalidFixedNodes(value);
    }
    if ((step as { readonly done?: unknown }).done) break;
    const nodeId = (step as { readonly value?: unknown }).value;
    try {
      if (typeof nodeId !== 'string') {
        throw new LayoutError(
          'INVALID_REQUEST',
          'Fixed Node does not exist in the Canvas View.',
          Object.freeze({ issue: 'UNKNOWN_FIXED_NODE', receivedType: describeValueType(nodeId) }),
        );
      }
      const typedNodeId = nodeId as LayoutInputOptions['fixedNodeIds'][number];
      if (fixedNodeIds.has(typedNodeId)) {
        throw new LayoutError(
          'INVALID_REQUEST',
          `Fixed Node "${typedNodeId}" is listed more than once.`,
          Object.freeze({ issue: 'DUPLICATE_FIXED_NODE', nodeId: typedNodeId }),
        );
      }
      if (!view.query.getNode(typedNodeId)) {
        throw new LayoutError(
          'INVALID_REQUEST',
          `Fixed Node "${typedNodeId}" does not exist in the Canvas View.`,
          Object.freeze({ issue: 'UNKNOWN_FIXED_NODE', nodeId: typedNodeId }),
        );
      }
      fixedNodeIds.add(typedNodeId);
    } catch (error) {
      closeIteratorSafely(iterator);
      throw error;
    }
  }
  return fixedNodeIds;
}

function closeIteratorSafely(iterator: unknown): void {
  try {
    const returnMethod = (iterator as { readonly return?: unknown }).return;
    if (typeof returnMethod === 'function') {
      Reflect.apply(returnMethod, iterator, []);
    }
  } catch {
    // Mirror ECMAScript IteratorClose: an abrupt loop-body error takes precedence over return() failure.
  }
}

function throwInvalidFixedNodes(value: unknown): never {
  throw new LayoutError(
    'INVALID_REQUEST',
    'Layout fixedNodeIds must be an iterable of Node IDs.',
    Object.freeze({
      issue: 'INVALID_FIXED_NODES',
      receivedType: describeInputType(value),
    }),
  );
}

function isObjectLike(value: unknown): boolean {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

function describeInputType(value: unknown): string {
  return Array.isArray(value) ? 'array' : describeValueType(value);
}
