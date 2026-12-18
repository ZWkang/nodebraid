import type { EdgeId, NodeId, Point } from '@nodebraid/kernel';
import type {
  DecorationLayerSnapshot,
  DecorationSnapshot,
  EdgeDecoration,
  NodeDecoration,
  WorldDecoration,
  WorldDecorationKind,
} from '@nodebraid/renderer-api';

import { RendererPluginError } from './renderer-plugin-error';

const EMPTY_NODES: readonly NodeDecoration[] = Object.freeze([]);
const EMPTY_EDGES: readonly EdgeDecoration[] = Object.freeze([]);
const EMPTY_WORLD: readonly WorldDecoration[] = Object.freeze([]);
const EMPTY_LAYERS: readonly DecorationLayerSnapshot[] = Object.freeze([]);

export const EMPTY_DECORATION_SNAPSHOT: DecorationSnapshot = Object.freeze({
  revision: 0,
  layers: EMPTY_LAYERS,
});

const LAYER_KEYS = new Set<string>(['nodes', 'edges', 'world']);
const NODE_KEYS = new Set<string>(['nodeId', 'status', 'className', 'highlightColor', 'badge']);
const EDGE_KEYS = new Set<string>(['edgeId', 'status', 'className', 'highlightColor', 'animated']);
const WORLD_KEYS = new Set<string>(['id', 'position', 'kind', 'label', 'color']);
const POINT_KEYS = new Set<string>(['x', 'y']);

export function acceptDecorationLayerId(layerId: unknown): string | undefined {
  if (layerId === undefined) return undefined;
  if (typeof layerId !== 'string' || layerId.trim().length === 0) {
    throw new RendererPluginError('INVALID_DECORATION', 'Decoration layer ID must be a non-empty string.', {
      field: 'layerId',
    });
  }
  return layerId;
}

export function acceptDecorationLayerInput(layerId: string, input: unknown): DecorationLayerSnapshot | null {
  if (input === null) return null;
  if (!isPlainObject(input)) {
    throw invalidDecoration('Decoration layer input must be an object or null.', { layerId });
  }
  assertAllowedKeys(input, LAYER_KEYS, 'input', layerId);

  const rawNodes = Reflect.get(input, 'nodes');
  const rawEdges = Reflect.get(input, 'edges');
  const rawWorld = Reflect.get(input, 'world');

  const nodes = acceptNodeDecorations(rawNodes, layerId);
  const edges = acceptEdgeDecorations(rawEdges, layerId);
  const world = acceptWorldDecorations(rawWorld, layerId);

  if (nodes.length === 0 && edges.length === 0 && world.length === 0) {
    return null;
  }

  return Object.freeze({
    layerId,
    nodes,
    edges,
    world,
  });
}

export function decorationLayerSnapshotsEqual(
  left: DecorationLayerSnapshot | null,
  right: DecorationLayerSnapshot | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  if (
    left.layerId !== right.layerId ||
    left.nodes.length !== right.nodes.length ||
    left.edges.length !== right.edges.length ||
    left.world.length !== right.world.length
  ) {
    return false;
  }
  for (let index = 0; index < left.nodes.length; index += 1) {
    const a = left.nodes[index]!;
    const b = right.nodes[index]!;
    if (
      a.nodeId !== b.nodeId ||
      a.status !== b.status ||
      a.className !== b.className ||
      a.highlightColor !== b.highlightColor ||
      a.badge !== b.badge
    ) {
      return false;
    }
  }
  for (let index = 0; index < left.edges.length; index += 1) {
    const a = left.edges[index]!;
    const b = right.edges[index]!;
    if (
      a.edgeId !== b.edgeId ||
      a.status !== b.status ||
      a.className !== b.className ||
      a.highlightColor !== b.highlightColor ||
      a.animated !== b.animated
    ) {
      return false;
    }
  }
  for (let index = 0; index < left.world.length; index += 1) {
    const a = left.world[index]!;
    const b = right.world[index]!;
    if (
      a.id !== b.id ||
      a.kind !== b.kind ||
      !Object.is(a.position.x, b.position.x) ||
      !Object.is(a.position.y, b.position.y) ||
      a.label !== b.label ||
      a.color !== b.color
    ) {
      return false;
    }
  }
  return true;
}

function acceptNodeDecorations(raw: unknown, layerId: string): readonly NodeDecoration[] {
  if (raw === undefined) return EMPTY_NODES;
  if (!Array.isArray(raw)) {
    throw invalidDecoration('Decoration layer nodes must be an array.', { layerId, field: 'nodes' });
  }
  const seen = new Set<string>();
  const items = captureIndexedArray(
    raw,
    (candidate, index) => {
      if (!isPlainObject(candidate)) {
        throw invalidDecoration('Node decoration entry must be an object.', {
          layerId,
          field: `nodes[${index}]`,
        });
      }
      assertAllowedKeys(candidate, NODE_KEYS, `nodes[${index}]`, layerId);
      const id = Reflect.get(candidate, 'nodeId');
      if (typeof id !== 'string' || id.length === 0) {
        throw invalidDecoration('Node decoration nodeId must be a non-empty string.', {
          layerId,
          field: `nodes[${index}].nodeId`,
        });
      }
      if (seen.has(id)) {
        throw invalidDecoration('Duplicate nodeId within the same decoration layer.', {
          layerId,
          field: `nodes[${index}].nodeId`,
          nodeId: id,
        });
      }
      seen.add(id);
      const status = readOptionalNonEmptyString(candidate, 'status', `nodes[${index}].status`, layerId);
      const className = readOptionalNonEmptyString(candidate, 'className', `nodes[${index}].className`, layerId);
      const highlightColor = readOptionalNonEmptyString(
        candidate,
        'highlightColor',
        `nodes[${index}].highlightColor`,
        layerId,
      );
      const badge = readOptionalNonEmptyString(candidate, 'badge', `nodes[${index}].badge`, layerId);
      return Object.freeze({
        nodeId: id as NodeId,
        ...(status === undefined ? {} : { status }),
        ...(className === undefined ? {} : { className }),
        ...(highlightColor === undefined ? {} : { highlightColor }),
        ...(badge === undefined ? {} : { badge }),
      });
    },
    layerId,
    'nodes',
  );
  if (items.length === 0) return EMPTY_NODES;
  items.sort((left, right) => compareIds(left.nodeId, right.nodeId));
  return Object.freeze(items);
}

function acceptEdgeDecorations(raw: unknown, layerId: string): readonly EdgeDecoration[] {
  if (raw === undefined) return EMPTY_EDGES;
  if (!Array.isArray(raw)) {
    throw invalidDecoration('Decoration layer edges must be an array.', { layerId, field: 'edges' });
  }
  const seen = new Set<string>();
  const items = captureIndexedArray(
    raw,
    (candidate, index) => {
      if (!isPlainObject(candidate)) {
        throw invalidDecoration('Edge decoration entry must be an object.', {
          layerId,
          field: `edges[${index}]`,
        });
      }
      assertAllowedKeys(candidate, EDGE_KEYS, `edges[${index}]`, layerId);
      const id = Reflect.get(candidate, 'edgeId');
      if (typeof id !== 'string' || id.length === 0) {
        throw invalidDecoration('Edge decoration edgeId must be a non-empty string.', {
          layerId,
          field: `edges[${index}].edgeId`,
        });
      }
      if (seen.has(id)) {
        throw invalidDecoration('Duplicate edgeId within the same decoration layer.', {
          layerId,
          field: `edges[${index}].edgeId`,
          edgeId: id,
        });
      }
      seen.add(id);
      const status = readOptionalNonEmptyString(candidate, 'status', `edges[${index}].status`, layerId);
      const className = readOptionalNonEmptyString(candidate, 'className', `edges[${index}].className`, layerId);
      const highlightColor = readOptionalNonEmptyString(
        candidate,
        'highlightColor',
        `edges[${index}].highlightColor`,
        layerId,
      );
      const animated = Reflect.get(candidate, 'animated');
      if (animated !== undefined && typeof animated !== 'boolean') {
        throw invalidDecoration('Edge decoration animated must be a boolean.', {
          layerId,
          field: `edges[${index}].animated`,
        });
      }
      return Object.freeze({
        edgeId: id as EdgeId,
        ...(status === undefined ? {} : { status }),
        ...(className === undefined ? {} : { className }),
        ...(highlightColor === undefined ? {} : { highlightColor }),
        ...(animated === undefined ? {} : { animated }),
      });
    },
    layerId,
    'edges',
  );
  if (items.length === 0) return EMPTY_EDGES;
  items.sort((left, right) => compareIds(left.edgeId, right.edgeId));
  return Object.freeze(items);
}

function acceptWorldDecorations(raw: unknown, layerId: string): readonly WorldDecoration[] {
  if (raw === undefined) return EMPTY_WORLD;
  if (!Array.isArray(raw)) {
    throw invalidDecoration('Decoration layer world items must be an array.', { layerId, field: 'world' });
  }
  const seen = new Set<string>();
  const items = captureIndexedArray(
    raw,
    (candidate, index) => {
      if (!isPlainObject(candidate)) {
        throw invalidDecoration('World decoration entry must be an object.', {
          layerId,
          field: `world[${index}]`,
        });
      }
      assertAllowedKeys(candidate, WORLD_KEYS, `world[${index}]`, layerId);
      const id = Reflect.get(candidate, 'id');
      if (typeof id !== 'string' || id.length === 0) {
        throw invalidDecoration('World decoration id must be a non-empty string.', {
          layerId,
          field: `world[${index}].id`,
        });
      }
      if (seen.has(id)) {
        throw invalidDecoration('Duplicate world decoration id within the same decoration layer.', {
          layerId,
          field: `world[${index}].id`,
          worldId: id,
        });
      }
      seen.add(id);
      const position = acceptPoint(Reflect.get(candidate, 'position'), `world[${index}].position`, layerId);
      const kind = Reflect.get(candidate, 'kind');
      if (kind !== 'cursor' && kind !== 'badge') {
        throw invalidDecoration('World decoration kind must be "cursor" or "badge".', {
          layerId,
          field: `world[${index}].kind`,
        });
      }
      const label = Reflect.get(candidate, 'label');
      if (label !== undefined && typeof label !== 'string') {
        throw invalidDecoration('World decoration label must be a string.', {
          layerId,
          field: `world[${index}].label`,
        });
      }
      const color = readOptionalNonEmptyString(candidate, 'color', `world[${index}].color`, layerId);
      return Object.freeze({
        id,
        position,
        kind: kind as WorldDecorationKind,
        ...(label === undefined ? {} : { label }),
        ...(color === undefined ? {} : { color }),
      });
    },
    layerId,
    'world',
  );
  if (items.length === 0) return EMPTY_WORLD;
  items.sort((left, right) => compareIds(left.id, right.id));
  return Object.freeze(items);
}

function acceptPoint(value: unknown, field: string, layerId: string): Point {
  if (!isPlainObject(value)) {
    throw invalidDecoration('World decoration position must be an object with finite x and y.', { layerId, field });
  }
  assertAllowedKeys(value, POINT_KEYS, field, layerId);
  const x = Reflect.get(value, 'x');
  const y = Reflect.get(value, 'y');
  if (typeof x !== 'number' || !Number.isFinite(x)) {
    throw invalidDecoration('World decoration position.x must be a finite number.', { layerId, field: `${field}.x` });
  }
  if (typeof y !== 'number' || !Number.isFinite(y)) {
    throw invalidDecoration('World decoration position.y must be a finite number.', { layerId, field: `${field}.y` });
  }
  return Object.freeze({ x: x === 0 ? 0 : x, y: y === 0 ? 0 : y });
}

function readOptionalNonEmptyString(
  container: object,
  key: string,
  field: string,
  layerId: string,
): string | undefined {
  const value = Reflect.get(container, key);
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw invalidDecoration(`Decoration ${key} must be a non-empty string.`, { layerId, field });
  }
  return value;
}

function captureIndexedArray<Output>(
  raw: readonly unknown[],
  captureItem: (item: unknown, index: number) => Output,
  layerId: string,
  field: string,
): Output[] {
  const length: unknown = raw.length;
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0 || length > 0xffff_ffff) {
    throw invalidDecoration(`Decoration ${field} array length is invalid.`, { layerId, field });
  }
  const result: Output[] = [];
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(raw, index)) {
      throw invalidDecoration(`Decoration ${field} array must not contain sparse holes.`, {
        layerId,
        field: `${field}[${index}]`,
      });
    }
    result.push(captureItem(raw[index], index));
  }
  return result;
}

function assertAllowedKeys(value: object, allowed: ReadonlySet<string>, prefix: string, layerId: string): void {
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key === 'string' && allowed.has(key)) continue;
    const field = typeof key === 'string' ? `${prefix}.${key}` : `${prefix}.[symbol]`;
    throw invalidDecoration('Decoration input contains an unknown property.', { layerId, field });
  }
}

function invalidDecoration(message: string, details: Readonly<Record<string, string>>): RendererPluginError {
  return new RendererPluginError('INVALID_DECORATION', message, details);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
