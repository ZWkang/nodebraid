import {
  createCanvasKernel,
  edgeId,
  nodeId,
  type CanvasEdge,
  type CanvasNode,
  type CanvasSnapshot,
  type EdgeEndpoint,
  type Point,
} from '@nodebraid/kernel';

import type {
  CanvasDocumentCodecContext,
  CanvasDocumentDataCodec,
  CanvasDocumentMigration,
  DecodedCanvasDocument,
  DeserializeCanvasDocumentOptions,
} from './contracts';
import { CanvasDocumentError } from './document-error';

const CURRENT_DOCUMENT_VERSION = 2;

function isSupportedDocumentVersion(version: unknown): version is 1 | 2 {
  return version === 1 || version === 2;
}

/** Captures the complete graph before invoking the application-owned codec. */
export function serializeCanvasDocument(snapshot: CanvasSnapshot, codec: CanvasDocumentDataCodec): string {
  const capturedCodec = captureCodec(codec);
  const source = requireRecord(snapshot);
  const nodes = source.nodes;
  const edges = source.edges;
  const graph = captureGraph(nodes, edges, false, true);
  const encode = (data: unknown, context: CanvasDocumentCodecContext): string => {
    const text = capturedCodec.encode(data, context);
    if (typeof text !== 'string') {
      throw new CanvasDocumentError('INVALID_CODEC', 'Document data codec must encode each value as a string.');
    }
    return text;
  };
  return JSON.stringify({
    type: 'nodebraid/document',
    version: CURRENT_DOCUMENT_VERSION,
    dataFormat: capturedCodec.format,
    nodes: graph.nodes.map((node) => ({
      ...node,
      data: encode(node.data, Object.freeze({ entity: 'node' as const, id: node.id, type: node.type })),
    })),
    edges: graph.edges.map((edge) => ({
      ...edge,
      data: encode(edge.data, Object.freeze({ entity: 'edge' as const, id: edge.id, type: edge.type })),
    })),
  });
}

/** Validates a complete file (running optional ascending version migrations first) without touching any active Canvas Runtime. */
export function deserializeCanvasDocument(
  text: string,
  codec: CanvasDocumentDataCodec,
  options?: DeserializeCanvasDocumentOptions,
): DecodedCanvasDocument {
  const capturedCodec = captureCodec(codec);
  const migrations = captureMigrations(options);
  if (typeof text !== 'string') invalid('Serialized Document must be text.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw new CanvasDocumentError('INVALID_DOCUMENT', 'Serialized Document must be valid JSON.', {}, { cause });
  }
  const migratedEnvelope = migrateEnvelope(requireRecord(parsed), migrations);
  const envelope = captureRecord(migratedEnvelope, ['type', 'version', 'dataFormat', 'nodes', 'edges']);
  if (envelope.dataFormat !== capturedCodec.format) {
    throw new CanvasDocumentError('DATA_FORMAT_MISMATCH', 'Serialized Document data format does not match the codec.');
  }
  const graph = captureGraph(envelope.nodes, envelope.edges, true, envelope.version === 2);
  // Only opaque data changes after Kernel validation; the graph's owned shells remain frozen.
  return Object.freeze({
    nodes: Object.freeze(
      graph.nodes.map((node) =>
        Object.freeze({
          ...node,
          data: capturedCodec.decode(
            node.data as string,
            Object.freeze({ entity: 'node' as const, id: node.id, type: node.type }),
          ),
        }),
      ),
    ),
    edges: Object.freeze(
      graph.edges.map((edge) =>
        Object.freeze({
          ...edge,
          data: capturedCodec.decode(
            edge.data as string,
            Object.freeze({ entity: 'edge' as const, id: edge.id, type: edge.type }),
          ),
        }),
      ),
    ),
  });
}

function captureCodec(value: CanvasDocumentDataCodec): CanvasDocumentDataCodec {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new CanvasDocumentError('INVALID_CODEC', 'Document data codec must be an object.');
  }
  const format = value.format;
  const encode = value.encode;
  const decode = value.decode;
  if (typeof format !== 'string' || !format.trim() || typeof encode !== 'function' || typeof decode !== 'function') {
    throw new CanvasDocumentError(
      'INVALID_CODEC',
      'Document data codec requires a format and encode/decode functions.',
    );
  }
  return {
    format,
    encode: (data, context) => Reflect.apply(encode, value, [data, context]),
    decode: (text, context) => Reflect.apply(decode, value, [text, context]),
  };
}

function captureMigrations(
  options: DeserializeCanvasDocumentOptions | undefined,
): ReadonlyMap<number, CanvasDocumentMigration> {
  const migrations = new Map<number, CanvasDocumentMigration>();
  if (options === undefined) return migrations;
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new CanvasDocumentError('INVALID_MIGRATION', 'Document deserialization options must be an object.');
  }
  if (Reflect.ownKeys(options).some((key) => key !== 'migrations')) {
    throw new CanvasDocumentError('INVALID_MIGRATION', 'Document deserialization options contain an unknown field.');
  }
  const rawMigrations = Object.hasOwn(options, 'migrations') ? options.migrations : undefined;
  if (rawMigrations === undefined) return migrations;
  if (typeof rawMigrations !== 'object' || rawMigrations === null || Array.isArray(rawMigrations)) {
    throw new CanvasDocumentError(
      'INVALID_MIGRATION',
      'Document migrations must be an object mapping integer versions to functions.',
    );
  }
  for (const key of Reflect.ownKeys(rawMigrations)) {
    if (typeof key !== 'string') {
      throw new CanvasDocumentError(
        'INVALID_MIGRATION',
        'Document migration keys must be safe integer version numbers.',
      );
    }
    const version = Number(key);
    if (!Number.isSafeInteger(version) || String(version) !== key) {
      throw new CanvasDocumentError(
        'INVALID_MIGRATION',
        `Document migration version "${key}" must be a canonical safe integer.`,
        { version: key },
      );
    }
    const handler = Reflect.get(rawMigrations, key);
    if (typeof handler !== 'function') {
      throw new CanvasDocumentError(
        'INVALID_MIGRATION',
        `Document migration for version ${version} must be a function.`,
        { version },
      );
    }
    migrations.set(version, (envelope) => Reflect.apply(handler, rawMigrations, [envelope]));
  }
  return migrations;
}

function migrateEnvelope(
  initial: Record<string, unknown>,
  migrations: ReadonlyMap<number, CanvasDocumentMigration>,
): Record<string, unknown> {
  if (!Object.hasOwn(initial, 'type')) invalid('Document is missing a required field.');
  if (initial.type !== 'nodebraid/document') invalid('Serialized Document type must be nodebraid/document.');
  if (!Object.hasOwn(initial, 'version')) invalid('Document is missing a required field.');
  let current = initial;
  const initialVersion = current.version;
  if (initialVersion === CURRENT_DOCUMENT_VERSION) return current;
  if (typeof initialVersion !== 'number' || !Number.isSafeInteger(initialVersion)) {
    throw new CanvasDocumentError('UNSUPPORTED_VERSION', 'Serialized Document version must be 1 or 2.');
  }
  let currentVersion: number = initialVersion;
  const visitedVersions = new Set<number>();
  while (currentVersion !== CURRENT_DOCUMENT_VERSION) {
    const migrate = migrations.get(currentVersion);
    if (migrate === undefined) {
      if (isSupportedDocumentVersion(currentVersion)) return current;
      throw new CanvasDocumentError('UNSUPPORTED_VERSION', 'Serialized Document version must be 1 or 2.', {
        version: currentVersion,
      });
    }
    visitedVersions.add(currentVersion);
    let migrated: unknown;
    try {
      migrated = migrate(Object.freeze({ ...current }));
    } catch (cause) {
      throw new CanvasDocumentError(
        'INVALID_MIGRATION',
        `Document migration from version ${currentVersion} failed.`,
        { version: currentVersion },
        { cause },
      );
    }
    if (typeof migrated !== 'object' || migrated === null) {
      throw new CanvasDocumentError(
        'INVALID_MIGRATION',
        `Document migration from version ${currentVersion} must return a Document envelope object.`,
        { version: currentVersion },
      );
    }
    // Capture every own key once so downstream checks never re-read getters on caller-returned envelopes.
    let isArray: boolean;
    let ownKeys: (string | symbol)[];
    try {
      isArray = Array.isArray(migrated);
      ownKeys = isArray ? [] : Reflect.ownKeys(migrated);
    } catch (cause) {
      throw new CanvasDocumentError(
        'INVALID_MIGRATION',
        `Document migration from version ${currentVersion} returned an unreadable envelope.`,
        { version: currentVersion },
        { cause },
      );
    }
    if (isArray) {
      throw new CanvasDocumentError(
        'INVALID_MIGRATION',
        `Document migration from version ${currentVersion} must return a Document envelope object.`,
        { version: currentVersion },
      );
    }
    const nextEnvelope: Record<string, unknown> = {};
    for (const key of ownKeys) {
      if (typeof key !== 'string') {
        throw new CanvasDocumentError(
          'INVALID_MIGRATION',
          `Document migration from version ${currentVersion} returned a non-string field.`,
          { version: currentVersion },
        );
      }
      let fieldValue: unknown;
      try {
        fieldValue = Reflect.get(migrated, key);
      } catch (cause) {
        throw new CanvasDocumentError(
          'INVALID_MIGRATION',
          `Document migration from version ${currentVersion} failed while reading "${key}".`,
          { version: currentVersion, field: key },
          { cause },
        );
      }
      Object.defineProperty(nextEnvelope, key, {
        value: fieldValue,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    if (!Object.hasOwn(nextEnvelope, 'type') || nextEnvelope.type !== 'nodebraid/document') {
      throw new CanvasDocumentError(
        'INVALID_MIGRATION',
        `Document migration from version ${currentVersion} must return type nodebraid/document.`,
        { version: currentVersion },
      );
    }
    if (!Object.hasOwn(nextEnvelope, 'version')) {
      throw new CanvasDocumentError(
        'INVALID_MIGRATION',
        `Document migration from version ${currentVersion} must return a version number.`,
        { version: currentVersion },
      );
    }
    const nextVersion = nextEnvelope.version;
    if (typeof nextVersion !== 'number' || !Number.isSafeInteger(nextVersion)) {
      throw new CanvasDocumentError(
        'INVALID_MIGRATION',
        `Document migration from version ${currentVersion} returned a non-integer version.`,
        { version: currentVersion },
      );
    }
    if (visitedVersions.has(nextVersion)) {
      throw new CanvasDocumentError(
        'INVALID_MIGRATION',
        `Document migration cycle detected from version ${currentVersion} to ${nextVersion}.`,
        { fromVersion: currentVersion, toVersion: nextVersion },
      );
    }
    if (nextVersion <= currentVersion) {
      throw new CanvasDocumentError(
        'INVALID_MIGRATION',
        `Document migration must advance version from ${currentVersion} (received ${nextVersion}).`,
        { fromVersion: currentVersion, toVersion: nextVersion },
      );
    }
    if (nextVersion > CURRENT_DOCUMENT_VERSION) {
      throw new CanvasDocumentError(
        'INVALID_MIGRATION',
        `Document migration target version ${nextVersion} exceeds supported version ${CURRENT_DOCUMENT_VERSION}.`,
        { fromVersion: currentVersion, toVersion: nextVersion },
      );
    }
    current = nextEnvelope;
    currentVersion = nextVersion;
  }
  return current;
}

function captureGraph(
  nodesValue: unknown,
  edgesValue: unknown,
  encoded: boolean,
  allowWaypoints: boolean,
): DecodedCanvasDocument {
  const nodes = captureArray(nodesValue, (value) => captureNode(value, encoded));
  const edges = captureArray(edgesValue, (value) => captureEdge(value, encoded, allowWaypoints));
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    for (const node of nodes) transaction.nodes.add(node);
    for (const edge of edges) transaction.edges.add(edge);
  });
  const snapshot = kernel.read().snapshot;
  return { nodes: snapshot.nodes, edges: snapshot.edges };
}

function captureNode(value: unknown, encoded: boolean): CanvasNode {
  const node = captureRecord(
    value,
    ['id', 'type', 'position', 'size', 'parentId', 'data'],
    ['id', 'type', 'position', 'data'],
    encoded,
  );
  const position = captureRecord(node.position, ['x', 'y'], undefined, encoded);
  const x = requireNumber(position.x, 'Node position x');
  const y = requireNumber(position.y, 'Node position y');
  const size = node.size === undefined ? undefined : captureRecord(node.size, ['width', 'height'], undefined, encoded);
  return {
    id: nodeId(requireId(node.id)),
    type: requireString(node.type, 'Node type'),
    position: { x, y },
    ...(size === undefined
      ? {}
      : {
          size: { width: requireNumber(size.width, 'Node width'), height: requireNumber(size.height, 'Node height') },
        }),
    ...(node.parentId === undefined ? {} : { parentId: nodeId(requireId(node.parentId)) }),
    data: encoded ? requireString(node.data, 'Encoded Node data') : node.data,
  };
}

function captureEdge(value: unknown, encoded: boolean, allowWaypoints: boolean): CanvasEdge {
  const edge = captureRecord(
    value,
    allowWaypoints
      ? ['id', 'type', 'source', 'target', 'waypoints', 'data']
      : ['id', 'type', 'source', 'target', 'data'],
    ['id', 'type', 'source', 'target', 'data'],
    encoded,
  );
  const waypoints =
    edge.waypoints === undefined ? undefined : captureArray(edge.waypoints, (point) => captureWaypoint(point, encoded));
  return {
    id: edgeId(requireId(edge.id)),
    type: requireString(edge.type, 'Edge type'),
    source: captureEndpoint(edge.source, encoded),
    target: captureEndpoint(edge.target, encoded),
    ...(waypoints === undefined ? {} : { waypoints }),
    data: encoded ? requireString(edge.data, 'Encoded Edge data') : edge.data,
  };
}

function captureWaypoint(value: unknown, encoded: boolean): Point {
  const point = captureRecord(value, ['x', 'y'], undefined, encoded);
  return {
    x: requireNumber(point.x, 'Edge waypoint x'),
    y: requireNumber(point.y, 'Edge waypoint y'),
  };
}

function captureEndpoint(value: unknown, encoded: boolean): EdgeEndpoint {
  const endpoint = captureRecord(value, ['nodeId', 'portId'], ['nodeId'], encoded);
  return {
    nodeId: nodeId(requireId(endpoint.nodeId)),
    ...(endpoint.portId === undefined ? {} : { portId: requireString(endpoint.portId, 'Endpoint port ID') }),
  };
}

function captureRecord(
  value: unknown,
  allowed: readonly string[],
  required: readonly string[] = allowed,
  fromFile = true,
): Record<string, unknown> {
  const source = requireRecord(value);
  if (fromFile && Reflect.ownKeys(source).some((key) => typeof key !== 'string' || !allowed.includes(key))) {
    invalid('Document contains an unknown field.');
  }
  const keys = allowed.filter((key) => (fromFile ? Object.hasOwn(source, key) : key in source));
  if (required.some((key) => !keys.includes(key))) invalid('Document is missing a required field.');
  const captured: Record<string, unknown> = {};
  for (const key of keys) captured[key] = source[key];
  return captured;
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid('Document field must be an object.');
  return value as Record<string, unknown>;
}

function captureArray<Value>(value: unknown, capture: (item: unknown) => Value): Value[] {
  if (!Array.isArray(value)) invalid('Document entities must be arrays.');
  // Read actual indexed values; caller-owned iterators, map and species do not control validation.
  const length = +value.length;
  const captured: Value[] = [];
  for (const index of Array.prototype.keys.call({ length })) {
    if (!Object.hasOwn(value, index)) invalid('Document entities must not contain sparse array holes.');
    captured.push(capture(value[index]));
  }
  return captured;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string') invalid(`${field} must be a string.`);
  return value;
}

function requireNumber(value: unknown, field: string): number {
  if (typeof value !== 'number') invalid(`${field} must be a number.`);
  return value;
}

function requireId(value: unknown): string {
  const id = requireString(value, 'Document entity reference');
  if (!id.length) invalid('Document entity references must not be empty.');
  return id;
}

function invalid(message: string): never {
  throw new CanvasDocumentError('INVALID_DOCUMENT', message);
}
