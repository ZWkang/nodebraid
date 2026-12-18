import type { CanvasNode, EdgeId, NodeId, Point } from '@nodebraid/kernel';
import {
  RendererError,
  type DecorationLayerSnapshot,
  type DecorationSnapshot,
  type EdgeDecoration,
  type NodeDecoration,
  type WorldDecoration,
  type WorldDecorationKind,
} from '@nodebraid/renderer-api';
import type { WorldBounds } from '@nodebraid/spatial-index';

import { clampFiniteCoordinate } from './projection-index';
import { captureIndexedArray } from './renderer-state';
import {
  createSvgElement,
  removeElementAttribute,
  setElementAttribute,
  type DomMutationJournal,
} from './svg-projection';

const NODE_BASE_CLASS = 'nodebraid-renderer-svg__node';
const EDGE_BASE_CLASS = 'nodebraid-renderer-svg__edge';
const HIGHLIGHT_COLOR_VAR = '--nodebraid-decoration-highlight-color';
const WORLD_COLOR_VAR = '--nodebraid-decoration-color';

const SNAPSHOT_KEYS = new Set<string>(['revision', 'layers']);
const LAYER_KEYS = new Set<string>(['layerId', 'nodes', 'edges', 'world']);
const NODE_KEYS = new Set<string>(['nodeId', 'status', 'className', 'highlightColor', 'badge']);
const EDGE_KEYS = new Set<string>(['edgeId', 'status', 'className', 'highlightColor', 'animated']);
const WORLD_KEYS = new Set<string>(['id', 'position', 'kind', 'label', 'color']);
const POINT_KEYS = new Set<string>(['x', 'y']);

/** @internal */
export interface CompiledNodeBadge {
  readonly layerId: string;
  readonly badge: string;
  readonly highlightColor?: string;
  readonly status?: string;
}

/** @internal */
export interface CompiledNodeDecoration {
  readonly status?: string;
  readonly classTokens: readonly string[];
  readonly highlightColor?: string;
  readonly badge?: string;
  readonly badges: readonly CompiledNodeBadge[];
}

/** @internal */
export interface CompiledEdgeDecoration {
  readonly status?: string;
  readonly classTokens: readonly string[];
  readonly highlightColor?: string;
  readonly animated?: boolean;
}

/** @internal */
export interface CompiledWorldDecoration {
  readonly layerId: string;
  readonly decoration: WorldDecoration;
}

/** @internal */
export interface CompiledDecorationState {
  readonly nodes: ReadonlyMap<NodeId, CompiledNodeDecoration>;
  readonly edges: ReadonlyMap<EdgeId, CompiledEdgeDecoration>;
  readonly badgedNodeIds: readonly NodeId[];
  readonly world: readonly CompiledWorldDecoration[];
}

/** @internal */
export const EMPTY_COMPILED_DECORATIONS: CompiledDecorationState = Object.freeze({
  nodes: new Map<NodeId, CompiledNodeDecoration>(),
  edges: new Map<EdgeId, CompiledEdgeDecoration>(),
  badgedNodeIds: Object.freeze([]),
  world: Object.freeze([]),
});

/** @internal Single-pass boundary validation for `CanvasRenderer.updateDecorations(snapshot)`. */
export function acceptDecorationSnapshot(value: unknown): DecorationSnapshot {
  if (!isPlainObject(value)) {
    throw invalidDecorationSnapshot('Decoration Snapshot must be an object.');
  }
  assertAllowedKeys(value, SNAPSHOT_KEYS, 'snapshot');
  const revision = Reflect.get(value, 'revision');
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    throw invalidDecorationSnapshot('Decoration Snapshot revision must be a non-negative safe integer.', {
      field: 'revision',
    });
  }
  const rawLayers = Reflect.get(value, 'layers');
  if (!Array.isArray(rawLayers)) {
    throw invalidDecorationSnapshot('Decoration Snapshot layers must be an array.', { field: 'layers' });
  }
  const seenLayerIds = new Set<string>();
  const layers = captureIndexedArray<DecorationLayerSnapshot>(
    rawLayers,
    (candidate, index) => acceptDecorationLayerSnapshot(candidate, index, seenLayerIds),
    () => {
      throw invalidDecorationSnapshot('Decoration Snapshot layers array is invalid.', { field: 'layers' });
    },
  );
  return Object.freeze({
    revision: revision === 0 ? 0 : revision,
    layers: Object.freeze(layers),
  });
}

/** @internal Deterministically merges multi-layer decorations while preserving layer order. */
export function compileDecorationState(snapshot: DecorationSnapshot): CompiledDecorationState {
  if (snapshot.layers.length === 0) return EMPTY_COMPILED_DECORATIONS;

  const nodeAccumulators = new Map<
    NodeId,
    {
      status?: string;
      classTokens: string[];
      seenClasses: Set<string>;
      highlightColor?: string;
      badge?: string;
      badges: CompiledNodeBadge[];
    }
  >();
  const edgeAccumulators = new Map<
    EdgeId,
    {
      status?: string;
      classTokens: string[];
      seenClasses: Set<string>;
      highlightColor?: string;
      animated?: boolean;
    }
  >();
  const world: CompiledWorldDecoration[] = [];

  for (const layer of snapshot.layers) {
    for (const node of layer.nodes) {
      let acc = nodeAccumulators.get(node.nodeId);
      if (!acc) {
        acc = { classTokens: [], seenClasses: new Set<string>(), badges: [] };
        nodeAccumulators.set(node.nodeId, acc);
      }
      if (node.status !== undefined) acc.status = node.status;
      if (node.highlightColor !== undefined) acc.highlightColor = node.highlightColor;
      if (node.className !== undefined) {
        for (const token of splitClassTokens(node.className)) {
          if (token === NODE_BASE_CLASS || acc.seenClasses.has(token)) continue;
          acc.seenClasses.add(token);
          acc.classTokens.push(token);
        }
      }
      if (node.badge !== undefined) {
        acc.badge = node.badge;
        acc.badges.push(
          Object.freeze({
            layerId: layer.layerId,
            badge: node.badge,
            ...(node.highlightColor === undefined ? {} : { highlightColor: node.highlightColor }),
            ...(node.status === undefined ? {} : { status: node.status }),
          }),
        );
      }
    }

    for (const edge of layer.edges) {
      let acc = edgeAccumulators.get(edge.edgeId);
      if (!acc) {
        acc = { classTokens: [], seenClasses: new Set<string>() };
        edgeAccumulators.set(edge.edgeId, acc);
      }
      if (edge.status !== undefined) acc.status = edge.status;
      if (edge.highlightColor !== undefined) acc.highlightColor = edge.highlightColor;
      if (edge.animated !== undefined) acc.animated = edge.animated;
      if (edge.className !== undefined) {
        for (const token of splitClassTokens(edge.className)) {
          if (token === EDGE_BASE_CLASS || acc.seenClasses.has(token)) continue;
          acc.seenClasses.add(token);
          acc.classTokens.push(token);
        }
      }
    }

    for (const item of layer.world) {
      world.push(Object.freeze({ layerId: layer.layerId, decoration: item }));
    }
  }

  const nodes = new Map<NodeId, CompiledNodeDecoration>();
  const badgedNodeIds: NodeId[] = [];
  for (const [nodeId, acc] of nodeAccumulators) {
    if (acc.badges.length > 0) badgedNodeIds.push(nodeId);
    nodes.set(
      nodeId,
      Object.freeze({
        ...(acc.status === undefined ? {} : { status: acc.status }),
        classTokens: Object.freeze(acc.classTokens),
        ...(acc.highlightColor === undefined ? {} : { highlightColor: acc.highlightColor }),
        ...(acc.badge === undefined ? {} : { badge: acc.badge }),
        badges: Object.freeze(acc.badges),
      }),
    );
  }
  badgedNodeIds.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));

  const edges = new Map<EdgeId, CompiledEdgeDecoration>();
  for (const [edgeId, acc] of edgeAccumulators) {
    edges.set(
      edgeId,
      Object.freeze({
        ...(acc.status === undefined ? {} : { status: acc.status }),
        classTokens: Object.freeze(acc.classTokens),
        ...(acc.highlightColor === undefined ? {} : { highlightColor: acc.highlightColor }),
        ...(acc.animated === undefined ? {} : { animated: acc.animated }),
      }),
    );
  }

  return Object.freeze({
    nodes,
    edges,
    badgedNodeIds: Object.freeze(badgedNodeIds),
    world: Object.freeze(world),
  });
}

/** @internal Updates node decoration attributes, managed classes, and CSS variable in-place without touching children. */
export function syncNodeElementDecoration(
  element: SVGElement,
  previous: CompiledNodeDecoration | undefined,
  next: CompiledNodeDecoration | undefined,
  journal: DomMutationJournal,
): void {
  if (previous === next) return;
  syncOptionalAttribute(element, 'data-nodebraid-decoration-status', next?.status, journal);
  syncOptionalAttribute(element, 'data-nodebraid-decoration-highlight-color', next?.highlightColor, journal);
  syncOptionalAttribute(element, 'data-nodebraid-decoration-badge', next?.badge, journal);
  syncManagedClasses(element, NODE_BASE_CLASS, previous?.classTokens, next?.classTokens, journal);
  journal.setStyleProperty(element, HIGHLIGHT_COLOR_VAR, next?.highlightColor ?? null);
}

/** @internal Updates edge decoration attributes, managed classes, and CSS variable in-place without touching children. */
export function syncEdgeElementDecoration(
  element: SVGElement,
  previous: CompiledEdgeDecoration | undefined,
  next: CompiledEdgeDecoration | undefined,
  journal: DomMutationJournal,
): void {
  if (previous === next) return;
  syncOptionalAttribute(element, 'data-nodebraid-decoration-status', next?.status, journal);
  syncOptionalAttribute(element, 'data-nodebraid-decoration-highlight-color', next?.highlightColor, journal);
  syncOptionalAttribute(
    element,
    'data-nodebraid-decoration-animated',
    next?.animated === true ? 'true' : undefined,
    journal,
  );
  syncManagedClasses(element, EDGE_BASE_CLASS, previous?.classTokens, next?.classTokens, journal);
  journal.setStyleProperty(element, HIGHLIGHT_COLOR_VAR, next?.highlightColor ?? null);
}

export interface SyncDecorationsOverlayInput {
  readonly document: Document;
  readonly projection: SVGGElement;
  readonly decorationsLayer: SVGGElement;
  readonly interactionLayer: SVGGElement;
  readonly compiled: CompiledDecorationState;
  readonly getEffectiveNode: (id: NodeId) => CanvasNode | undefined;
  readonly mountedNodeIds: Readonly<{ has(id: NodeId): boolean }>;
  readonly cullingEnabled: boolean;
  readonly cullingBounds: WorldBounds | undefined;
  readonly journal: DomMutationJournal;
}

/** @internal Reconciles node badges and world decorations inside `.nodebraid-renderer-svg__decorations`. */
export function syncDecorationsOverlayLayer(input: SyncDecorationsOverlayInput): void {
  const {
    document,
    projection,
    decorationsLayer,
    interactionLayer,
    compiled,
    getEffectiveNode,
    mountedNodeIds,
    cullingEnabled,
    cullingBounds,
    journal,
  } = input;

  const overlayElements: SVGElement[] = [];

  for (const nodeId of compiled.badgedNodeIds) {
    if (cullingEnabled && !mountedNodeIds.has(nodeId)) continue;
    const node = getEffectiveNode(nodeId);
    if (!node?.size) continue;
    const nodeDec = compiled.nodes.get(nodeId);
    if (!nodeDec || nodeDec.badges.length === 0) continue;
    for (let index = 0; index < nodeDec.badges.length; index += 1) {
      const entry = nodeDec.badges[index]!;
      overlayElements.push(createNodeBadgeElement(document, node, entry, index));
    }
  }

  for (const item of compiled.world) {
    const pos = item.decoration.position;
    if (cullingEnabled) {
      if (
        !cullingBounds ||
        pos.x < cullingBounds.minX ||
        pos.x > cullingBounds.maxX ||
        pos.y < cullingBounds.minY ||
        pos.y > cullingBounds.maxY
      ) {
        continue;
      }
    }
    overlayElements.push(createWorldDecorationElement(document, item));
  }

  if (overlayElements.length === 0) {
    if (decorationsLayer.childNodes.length > 0) {
      journal.replaceChildren(decorationsLayer, []);
    }
    if (decorationsLayer.parentNode === projection) {
      journal.captureLayer(projection);
      decorationsLayer.remove();
    }
    return;
  }

  journal.replaceChildren(decorationsLayer, overlayElements);
  if (decorationsLayer.parentNode !== projection || decorationsLayer.nextElementSibling !== interactionLayer) {
    journal.captureLayer(projection);
    projection.insertBefore(decorationsLayer, interactionLayer);
  }
}

function createNodeBadgeElement(
  document: Document,
  node: CanvasNode,
  entry: CompiledNodeBadge,
  badgeIndex: number,
): SVGGElement {
  const group = createSvgElement(document, 'g');
  group.setAttribute('class', 'nodebraid-renderer-svg__node-badge');
  group.setAttribute('data-nodebraid-decoration-node-badge', '');
  group.setAttribute('data-nodebraid-decoration-layer-id', entry.layerId);
  group.setAttribute('data-nodebraid-decoration-node-id', node.id);
  if (entry.status !== undefined) {
    group.setAttribute('data-nodebraid-decoration-status', entry.status);
  }
  if (entry.highlightColor !== undefined) {
    group.setAttribute('data-nodebraid-decoration-highlight-color', entry.highlightColor);
    group.style.setProperty(HIGHLIGHT_COLOR_VAR, entry.highlightColor);
  }

  const badgeX = clampFiniteCoordinate(node.position.x + node.size!.width);
  const badgeY = clampFiniteCoordinate(node.position.y - badgeIndex * 22);
  group.setAttribute('transform', `translate(${badgeX} ${badgeY})`);

  const pillWidth = Math.max(20, entry.badge.length * 7 + 12);
  const pillHeight = 18;
  const pill = createSvgElement(document, 'rect');
  pill.setAttribute('class', 'nodebraid-renderer-svg__node-badge-pill');
  pill.setAttribute('data-nodebraid-decoration-badge-pill', '');
  pill.setAttribute('x', String(-pillWidth / 2));
  pill.setAttribute('y', String(-pillHeight / 2));
  pill.setAttribute('width', String(pillWidth));
  pill.setAttribute('height', String(pillHeight));
  pill.setAttribute('rx', '9');
  pill.setAttribute('ry', '9');
  if (entry.highlightColor !== undefined) {
    pill.setAttribute('fill', entry.highlightColor);
  }

  const text = createSvgElement(document, 'text');
  text.setAttribute('class', 'nodebraid-renderer-svg__node-badge-text');
  text.setAttribute('data-nodebraid-decoration-badge-text', '');
  text.setAttribute('x', '0');
  text.setAttribute('y', '0');
  text.setAttribute('text-anchor', 'middle');
  text.setAttribute('dominant-baseline', 'central');
  text.textContent = entry.badge;

  group.append(pill, text);
  return group;
}

function createWorldDecorationElement(document: Document, item: CompiledWorldDecoration): SVGGElement {
  const { layerId, decoration } = item;
  const group = createSvgElement(document, 'g');
  group.setAttribute(
    'class',
    decoration.kind === 'cursor'
      ? 'nodebraid-renderer-svg__world-decoration nodebraid-renderer-svg__world-cursor'
      : 'nodebraid-renderer-svg__world-decoration nodebraid-renderer-svg__world-badge',
  );
  group.setAttribute('data-nodebraid-decoration-world-id', decoration.id);
  group.setAttribute('data-nodebraid-decoration-layer-id', layerId);
  group.setAttribute('data-nodebraid-decoration-world-kind', decoration.kind);
  group.setAttribute('transform', `translate(${decoration.position.x} ${decoration.position.y})`);
  if (decoration.color !== undefined) {
    group.setAttribute('data-nodebraid-decoration-color', decoration.color);
    group.style.setProperty(WORLD_COLOR_VAR, decoration.color);
  }

  if (decoration.kind === 'cursor') {
    const pointer = createSvgElement(document, 'path');
    pointer.setAttribute('class', 'nodebraid-renderer-svg__world-cursor-pointer');
    pointer.setAttribute('data-nodebraid-decoration-cursor-pointer', '');
    pointer.setAttribute('d', 'M 0 0 L 0 16 L 4.5 12.5 L 11 12.5 Z');
    if (decoration.color !== undefined) pointer.setAttribute('fill', decoration.color);
    group.append(pointer);

    if (decoration.label !== undefined) {
      const label = createSvgElement(document, 'text');
      label.setAttribute('class', 'nodebraid-renderer-svg__world-decoration-label');
      label.setAttribute('data-nodebraid-decoration-world-label', '');
      label.setAttribute('x', '12');
      label.setAttribute('y', '16');
      label.textContent = decoration.label;
      group.append(label);
    }
    return group;
  }

  const labelText = decoration.label ?? '';
  const pillWidth = Math.max(20, labelText.length * 7 + 12);
  const pillHeight = 20;
  const pill = createSvgElement(document, 'rect');
  pill.setAttribute('class', 'nodebraid-renderer-svg__world-badge-pill');
  pill.setAttribute('data-nodebraid-decoration-badge-pill', '');
  pill.setAttribute('x', String(-pillWidth / 2));
  pill.setAttribute('y', String(-pillHeight / 2));
  pill.setAttribute('width', String(pillWidth));
  pill.setAttribute('height', String(pillHeight));
  pill.setAttribute('rx', '10');
  pill.setAttribute('ry', '10');
  if (decoration.color !== undefined) pill.setAttribute('fill', decoration.color);
  group.append(pill);

  if (decoration.label !== undefined) {
    const label = createSvgElement(document, 'text');
    label.setAttribute('class', 'nodebraid-renderer-svg__world-decoration-label');
    label.setAttribute('data-nodebraid-decoration-world-label', '');
    label.setAttribute('x', '0');
    label.setAttribute('y', '0');
    label.setAttribute('text-anchor', 'middle');
    label.setAttribute('dominant-baseline', 'central');
    label.textContent = decoration.label;
    group.append(label);
  }
  return group;
}

function syncOptionalAttribute(
  element: SVGElement,
  name: string,
  value: string | undefined,
  journal: DomMutationJournal,
): void {
  if (value === undefined) removeElementAttribute(element, name, journal);
  else setElementAttribute(element, name, value, journal);
}

function syncManagedClasses(
  element: SVGElement,
  baseClass: string,
  previousTokens: readonly string[] | undefined,
  nextTokens: readonly string[] | undefined,
  journal: DomMutationJournal,
): void {
  const prevList = previousTokens ?? [];
  const nextList = nextTokens ?? [];
  if (prevList.length === 0 && nextList.length === 0) return;

  const prevSet = new Set(prevList);
  const currentAttr = element.getAttribute('class') ?? baseClass;
  const preserved: string[] = [];
  const seen = new Set<string>();
  for (const token of splitClassTokens(currentAttr)) {
    if (token !== baseClass && prevSet.has(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    preserved.push(token);
  }
  if (!seen.has(baseClass)) {
    preserved.unshift(baseClass);
    seen.add(baseClass);
  }
  for (const token of nextList) {
    if (seen.has(token)) continue;
    seen.add(token);
    preserved.push(token);
  }
  setElementAttribute(element, 'class', preserved.join(' '), journal);
}

function splitClassTokens(value: string): string[] {
  const trimmed = value.trim();
  return trimmed.length === 0 ? [] : trimmed.split(/\s+/);
}

function acceptDecorationLayerSnapshot(
  candidate: unknown,
  index: number,
  seenLayerIds: Set<string>,
): DecorationLayerSnapshot {
  const prefix = `layers[${index}]`;
  if (!isPlainObject(candidate)) {
    throw invalidDecorationSnapshot('Decoration layer snapshot must be an object.', { field: prefix });
  }
  assertAllowedKeys(candidate, LAYER_KEYS, prefix);
  const layerId = Reflect.get(candidate, 'layerId');
  if (typeof layerId !== 'string' || layerId.trim().length === 0) {
    throw invalidDecorationSnapshot('Decoration layerId must be a non-empty string.', { field: `${prefix}.layerId` });
  }
  if (seenLayerIds.has(layerId)) {
    throw invalidDecorationSnapshot('Duplicate layerId in Decoration Snapshot.', {
      field: `${prefix}.layerId`,
      layerId,
    });
  }
  seenLayerIds.add(layerId);

  const rawNodes = Reflect.get(candidate, 'nodes');
  if (!Array.isArray(rawNodes)) {
    throw invalidDecorationSnapshot('Decoration layer nodes must be an array.', { field: `${prefix}.nodes` });
  }
  const seenNodeIds = new Set<string>();
  const nodes = captureIndexedArray<NodeDecoration>(
    rawNodes,
    (item, itemIndex) => acceptNodeDecoration(item, `${prefix}.nodes[${itemIndex}]`, seenNodeIds),
    () => {
      throw invalidDecorationSnapshot('Decoration layer nodes array is invalid.', { field: `${prefix}.nodes` });
    },
  );

  const rawEdges = Reflect.get(candidate, 'edges');
  if (!Array.isArray(rawEdges)) {
    throw invalidDecorationSnapshot('Decoration layer edges must be an array.', { field: `${prefix}.edges` });
  }
  const seenEdgeIds = new Set<string>();
  const edges = captureIndexedArray<EdgeDecoration>(
    rawEdges,
    (item, itemIndex) => acceptEdgeDecoration(item, `${prefix}.edges[${itemIndex}]`, seenEdgeIds),
    () => {
      throw invalidDecorationSnapshot('Decoration layer edges array is invalid.', { field: `${prefix}.edges` });
    },
  );

  const rawWorld = Reflect.get(candidate, 'world');
  if (!Array.isArray(rawWorld)) {
    throw invalidDecorationSnapshot('Decoration layer world items must be an array.', { field: `${prefix}.world` });
  }
  const seenWorldIds = new Set<string>();
  const world = captureIndexedArray<WorldDecoration>(
    rawWorld,
    (item, itemIndex) => acceptWorldDecoration(item, `${prefix}.world[${itemIndex}]`, seenWorldIds),
    () => {
      throw invalidDecorationSnapshot('Decoration layer world array is invalid.', { field: `${prefix}.world` });
    },
  );

  return Object.freeze({
    layerId,
    nodes: Object.freeze(nodes),
    edges: Object.freeze(edges),
    world: Object.freeze(world),
  });
}

function acceptNodeDecoration(candidate: unknown, field: string, seenIds: Set<string>): NodeDecoration {
  if (!isPlainObject(candidate)) {
    throw invalidDecorationSnapshot('Node decoration entry must be an object.', { field });
  }
  assertAllowedKeys(candidate, NODE_KEYS, field);
  const id = Reflect.get(candidate, 'nodeId');
  if (typeof id !== 'string' || id.length === 0) {
    throw invalidDecorationSnapshot('Node decoration nodeId must be a non-empty string.', { field: `${field}.nodeId` });
  }
  if (seenIds.has(id)) {
    throw invalidDecorationSnapshot('Duplicate nodeId in decoration layer.', { field: `${field}.nodeId`, nodeId: id });
  }
  seenIds.add(id);
  const status = readOptionalNonEmptyString(candidate, 'status', `${field}.status`);
  const className = readOptionalNonEmptyString(candidate, 'className', `${field}.className`);
  const highlightColor = readOptionalNonEmptyString(candidate, 'highlightColor', `${field}.highlightColor`);
  const badge = readOptionalNonEmptyString(candidate, 'badge', `${field}.badge`);
  return Object.freeze({
    nodeId: id as NodeId,
    ...(status === undefined ? {} : { status }),
    ...(className === undefined ? {} : { className }),
    ...(highlightColor === undefined ? {} : { highlightColor }),
    ...(badge === undefined ? {} : { badge }),
  });
}

function acceptEdgeDecoration(candidate: unknown, field: string, seenIds: Set<string>): EdgeDecoration {
  if (!isPlainObject(candidate)) {
    throw invalidDecorationSnapshot('Edge decoration entry must be an object.', { field });
  }
  assertAllowedKeys(candidate, EDGE_KEYS, field);
  const id = Reflect.get(candidate, 'edgeId');
  if (typeof id !== 'string' || id.length === 0) {
    throw invalidDecorationSnapshot('Edge decoration edgeId must be a non-empty string.', { field: `${field}.edgeId` });
  }
  if (seenIds.has(id)) {
    throw invalidDecorationSnapshot('Duplicate edgeId in decoration layer.', { field: `${field}.edgeId`, edgeId: id });
  }
  seenIds.add(id);
  const status = readOptionalNonEmptyString(candidate, 'status', `${field}.status`);
  const className = readOptionalNonEmptyString(candidate, 'className', `${field}.className`);
  const highlightColor = readOptionalNonEmptyString(candidate, 'highlightColor', `${field}.highlightColor`);
  const animated = Reflect.get(candidate, 'animated');
  if (animated !== undefined && typeof animated !== 'boolean') {
    throw invalidDecorationSnapshot('Edge decoration animated must be a boolean.', { field: `${field}.animated` });
  }
  return Object.freeze({
    edgeId: id as EdgeId,
    ...(status === undefined ? {} : { status }),
    ...(className === undefined ? {} : { className }),
    ...(highlightColor === undefined ? {} : { highlightColor }),
    ...(animated === undefined ? {} : { animated }),
  });
}

function acceptWorldDecoration(candidate: unknown, field: string, seenIds: Set<string>): WorldDecoration {
  if (!isPlainObject(candidate)) {
    throw invalidDecorationSnapshot('World decoration entry must be an object.', { field });
  }
  assertAllowedKeys(candidate, WORLD_KEYS, field);
  const id = Reflect.get(candidate, 'id');
  if (typeof id !== 'string' || id.length === 0) {
    throw invalidDecorationSnapshot('World decoration id must be a non-empty string.', { field: `${field}.id` });
  }
  if (seenIds.has(id)) {
    throw invalidDecorationSnapshot('Duplicate world decoration id in decoration layer.', {
      field: `${field}.id`,
      worldId: id,
    });
  }
  seenIds.add(id);
  const position = acceptPoint(Reflect.get(candidate, 'position'), `${field}.position`);
  const kind = Reflect.get(candidate, 'kind');
  if (kind !== 'cursor' && kind !== 'badge') {
    throw invalidDecorationSnapshot('World decoration kind must be "cursor" or "badge".', { field: `${field}.kind` });
  }
  const label = Reflect.get(candidate, 'label');
  if (label !== undefined && typeof label !== 'string') {
    throw invalidDecorationSnapshot('World decoration label must be a string.', { field: `${field}.label` });
  }
  const color = readOptionalNonEmptyString(candidate, 'color', `${field}.color`);
  return Object.freeze({
    id,
    position,
    kind: kind as WorldDecorationKind,
    ...(label === undefined ? {} : { label }),
    ...(color === undefined ? {} : { color }),
  });
}

function acceptPoint(value: unknown, field: string): Point {
  if (!isPlainObject(value)) {
    throw invalidDecorationSnapshot('World decoration position must be an object.', { field });
  }
  assertAllowedKeys(value, POINT_KEYS, field);
  const x = Reflect.get(value, 'x');
  const y = Reflect.get(value, 'y');
  if (typeof x !== 'number' || !Number.isFinite(x)) {
    throw invalidDecorationSnapshot('World decoration position.x must be finite.', { field: `${field}.x` });
  }
  if (typeof y !== 'number' || !Number.isFinite(y)) {
    throw invalidDecorationSnapshot('World decoration position.y must be finite.', { field: `${field}.y` });
  }
  return Object.freeze({ x: x === 0 ? 0 : x, y: y === 0 ? 0 : y });
}

function readOptionalNonEmptyString(container: object, key: string, field: string): string | undefined {
  const value = Reflect.get(container, key);
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw invalidDecorationSnapshot(`Decoration ${key} must be a non-empty string.`, { field });
  }
  return value;
}

function assertAllowedKeys(value: object, allowed: ReadonlySet<string>, prefix: string): void {
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key === 'string' && allowed.has(key)) continue;
    const field = typeof key === 'string' ? `${prefix}.${key}` : `${prefix}.[symbol]`;
    throw invalidDecorationSnapshot('Decoration Snapshot contains an unknown field.', { field });
  }
}

function invalidDecorationSnapshot(message: string, details: Readonly<Record<string, string>> = {}): RendererError {
  return new RendererError('INVALID_DECORATION_SNAPSHOT', message, details);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
