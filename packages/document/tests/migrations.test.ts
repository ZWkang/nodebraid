import { describe, expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';

import {
  CanvasDocumentError,
  deserializeCanvasDocument,
  serializeCanvasDocument,
  type CanvasDocumentCodecContext,
  type CanvasDocumentDataCodec,
  type CanvasDocumentMigration,
  type DeserializeCanvasDocumentOptions,
} from '../src';

const baseCodec: CanvasDocumentDataCodec = {
  format: 'test/context-v1',
  encode(data) {
    return JSON.stringify(data);
  },
  decode(text) {
    return JSON.parse(text);
  },
};

function validV1Document(overrides: Record<string, unknown> = {}) {
  return {
    type: 'nodebraid/document',
    version: 1,
    dataFormat: 'test/context-v1',
    nodes: [{ id: 'n1', type: 'task', position: { x: 10, y: 20 }, data: '{"label":"Task"}' }],
    edges: [
      {
        id: 'e1',
        type: 'flow',
        source: { nodeId: 'n1', portId: 'out' },
        target: { nodeId: 'n1', portId: 'in' },
        data: '{"weight":2}',
      },
    ],
    ...overrides,
  };
}

describe('@nodebraid/document codec context and migrations', () => {
  test('passes frozen entity context to codec.encode and codec.decode while preserving v1 wire format', () => {
    const encodeContexts: CanvasDocumentCodecContext[] = [];
    const decodeContexts: CanvasDocumentCodecContext[] = [];
    const contextCodec: CanvasDocumentDataCodec = {
      format: 'test/typed-v1',
      encode(data, context) {
        expect(context).toBeDefined();
        expect(Object.isFrozen(context)).toBe(true);
        encodeContexts.push(context!);
        return `${context!.entity}:${context!.type}:${String(data)}`;
      },
      decode(text, context) {
        expect(context).toBeDefined();
        expect(Object.isFrozen(context)).toBe(true);
        decodeContexts.push(context!);
        const prefix = `${context!.entity}:${context!.type}:`;
        expect(text.startsWith(prefix)).toBe(true);
        return { entity: context!.entity, id: context!.id, value: text.slice(prefix.length) };
      },
    };

    const kernel = createCanvasKernel();
    kernel.transact((tx) => {
      tx.nodes.add({ id: nodeId('z-node'), type: 'group', position: { x: 0, y: 0 }, data: 'Z' });
      tx.nodes.add({ id: nodeId('a-node'), type: 'task', position: { x: 5, y: 6 }, data: 'A' });
      tx.edges.add({
        id: edgeId('edge-1'),
        type: 'flow',
        source: { nodeId: nodeId('a-node') },
        target: { nodeId: nodeId('z-node') },
        data: 'E',
      });
    });

    const text = serializeCanvasDocument(kernel.read().snapshot, contextCodec);
    const parsed = JSON.parse(text);
    expect(parsed.version).toBe(1);
    expect(encodeContexts).toEqual([
      { entity: 'node', id: nodeId('a-node'), type: 'task' },
      { entity: 'node', id: nodeId('z-node'), type: 'group' },
      { entity: 'edge', id: edgeId('edge-1'), type: 'flow' },
    ]);

    const decoded = deserializeCanvasDocument(text, contextCodec);
    expect(decodeContexts).toEqual(encodeContexts);
    expect(decoded.nodes[0]!.data).toEqual({ entity: 'node', id: nodeId('a-node'), value: 'A' });
    expect(decoded.nodes[1]!.data).toEqual({ entity: 'node', id: nodeId('z-node'), value: 'Z' });
    expect(decoded.edges[0]!.data).toEqual({ entity: 'edge', id: edgeId('edge-1'), value: 'E' });
  });

  test('chains ascending multi-hop migrations from legacy envelopes to version 1 before strict validation and decoding', () => {
    const steps: number[] = [];
    const legacyVMinus1 = {
      type: 'nodebraid/document',
      version: -1,
      legacyFormat: 'test/context-v1',
      items: [{ id: 'n1', kind: 'task', x: 10, y: 20, payload: '{"label":"Migrated"}' }],
    };

    const migrations: Record<number, CanvasDocumentMigration> = {
      [-1](envelope) {
        expect(Object.isFrozen(envelope)).toBe(true);
        steps.push(-1);
        const items = envelope.items as { id: string; kind: string; x: number; y: number; payload: string }[];
        return {
          type: 'nodebraid/document',
          version: 0,
          dataFormat: envelope.legacyFormat,
          nodes: items.map((item) => ({
            id: item.id,
            type: item.kind,
            position: { x: item.x, y: item.y },
            data: item.payload,
          })),
        };
      },
      0(envelope) {
        expect(Object.isFrozen(envelope)).toBe(true);
        steps.push(0);
        return {
          type: 'nodebraid/document',
          version: 1,
          dataFormat: envelope.dataFormat,
          nodes: envelope.nodes,
          edges: [],
        };
      },
    };

    const restored = deserializeCanvasDocument(JSON.stringify(legacyVMinus1), baseCodec, { migrations });
    expect(steps).toEqual([-1, 0]);
    expect(restored.nodes).toEqual([
      { id: nodeId('n1'), type: 'task', position: { x: 10, y: 20 }, data: { label: 'Migrated' } },
    ]);
    expect(restored.edges).toEqual([]);
  });

  test('skips migrations for version 1 documents and accepts empty options', () => {
    let called = false;
    const text = JSON.stringify(validV1Document());
    expect(deserializeCanvasDocument(text, baseCodec, undefined).nodes).toHaveLength(1);
    expect(deserializeCanvasDocument(text, baseCodec, {}).nodes).toHaveLength(1);
    expect(deserializeCanvasDocument(text, baseCodec, { migrations: undefined }).nodes).toHaveLength(1);
    expect(
      deserializeCanvasDocument(text, baseCodec, {
        migrations: {
          0() {
            called = true;
            return validV1Document();
          },
        },
      }).nodes,
    ).toHaveLength(1);
    expect(called).toBe(false);
  });

  test('rejects missing migration steps with UNSUPPORTED_VERSION before calling codec.decode', () => {
    let decoded = false;
    const guardCodec: CanvasDocumentDataCodec = {
      ...baseCodec,
      decode(text) {
        decoded = true;
        return JSON.parse(text);
      },
    };

    // Missing initial step (version 0 without migration)
    expect(() =>
      deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: 0 }), guardCodec, { migrations: {} }),
    ).toThrow(expect.objectContaining({ domain: 'document', code: 'UNSUPPORTED_VERSION' }));

    // Missing intermediate step (-1 -> 0, but 0 has no handler)
    expect(() =>
      deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: -1 }), guardCodec, {
        migrations: {
          [-1]: (doc) => ({ ...doc, version: 0 }),
        },
      }),
    ).toThrow(expect.objectContaining({ domain: 'document', code: 'UNSUPPORTED_VERSION' }));

    expect(decoded).toBe(false);
  });

  test('rejects non-advancing, regressing, cyclic, invalid-output, and throwing migrations with INVALID_MIGRATION', () => {
    const boom = new Error('Migration exploded.');

    // Non-advancing (0 -> 0)
    expect(() =>
      deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: 0 }), baseCodec, {
        migrations: { 0: (doc) => ({ ...doc, version: 0 }) },
      }),
    ).toThrow(expect.objectContaining({ domain: 'document', code: 'INVALID_MIGRATION' }));

    // Regressing (0 -> -1)
    expect(() =>
      deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: 0 }), baseCodec, {
        migrations: {
          0: (doc) => ({ ...doc, version: -1 }),
          [-1]: (doc) => ({ ...doc, version: 0 }),
        },
      }),
    ).toThrow(expect.objectContaining({ domain: 'document', code: 'INVALID_MIGRATION' }));

    // Multi-step cycle below 1 (-2 -> -1 -> -2) exercises the visitedVersions cycle detector
    const cycleSteps: number[] = [];
    expect(() =>
      deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: -2 }), baseCodec, {
        migrations: {
          [-2]: (doc) => {
            cycleSteps.push(-2);
            return { ...doc, version: -1 };
          },
          [-1]: (doc) => {
            cycleSteps.push(-1);
            return { ...doc, version: -2 };
          },
        },
      }),
    ).toThrow(
      expect.objectContaining({
        domain: 'document',
        code: 'INVALID_MIGRATION',
        message: expect.stringMatching(/cycle/i),
      }),
    );
    expect(cycleSteps).toEqual([-2, -1]);

    // Overshooting current supported version (0 -> 2)
    expect(() =>
      deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: 0 }), baseCodec, {
        migrations: { 0: (doc) => ({ ...doc, version: 2 }) },
      }),
    ).toThrow(
      expect.objectContaining({
        domain: 'document',
        code: 'INVALID_MIGRATION',
        message: expect.stringMatching(/exceeds supported version/i),
      }),
    );

    // Ascending handler starting above supported version (2 -> 3) is rejected immediately without running step 3
    let ranStep3 = false;
    expect(() =>
      deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: 2 }), baseCodec, {
        migrations: {
          2: (doc) => ({ ...doc, version: 3 }),
          3: (doc) => {
            ranStep3 = true;
            return { ...doc, version: 2 };
          },
        },
      }),
    ).toThrow(
      expect.objectContaining({
        domain: 'document',
        code: 'INVALID_MIGRATION',
        message: expect.stringMatching(/exceeds supported version/i),
      }),
    );
    expect(ranStep3).toBe(false);

    // Unreadable migration envelopes (throwing ownKeys or revoked Proxy) wrap the cause in INVALID_MIGRATION
    const ownKeysFailure = new Error('ownKeys failed');
    const throwingKeysProxy = new Proxy(
      {},
      {
        ownKeys() {
          throw ownKeysFailure;
        },
      },
    );
    let ownKeysCaught: unknown;
    try {
      deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: 0 }), baseCodec, {
        migrations: { 0: () => throwingKeysProxy },
      });
    } catch (error) {
      ownKeysCaught = error;
    }
    expect(ownKeysCaught).toBeInstanceOf(CanvasDocumentError);
    expect(ownKeysCaught).toMatchObject({ domain: 'document', code: 'INVALID_MIGRATION' });
    expect((ownKeysCaught as CanvasDocumentError).cause).toBe(ownKeysFailure);

    const revocable = Proxy.revocable({ ...validV1Document(), version: 1 }, {});
    revocable.revoke();
    let revokedCaught: unknown;
    try {
      deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: 0 }), baseCodec, {
        migrations: { 0: () => revocable.proxy },
      });
    } catch (error) {
      revokedCaught = error;
    }
    expect(revokedCaught).toBeInstanceOf(CanvasDocumentError);
    expect(revokedCaught).toMatchObject({ domain: 'document', code: 'INVALID_MIGRATION' });
    expect((revokedCaught as CanvasDocumentError).cause).toBeInstanceOf(TypeError);

    // Throwing migration wraps cause
    let caught: unknown;
    try {
      deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: 0 }), baseCodec, {
        migrations: {
          0() {
            throw boom;
          },
        },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CanvasDocumentError);
    expect(caught).toMatchObject({ domain: 'document', code: 'INVALID_MIGRATION' });
    expect((caught as CanvasDocumentError).cause).toBe(boom);

    // Invalid migration return shapes
    for (const returned of [
      null,
      [],
      'str',
      { type: 'wrong', version: 1 },
      { type: 'nodebraid/document' },
      { type: 'nodebraid/document', version: '1' },
      { type: 'nodebraid/document', version: 1.5 },
      { type: 'nodebraid/document', version: 1, [Symbol('extra')]: true },
    ]) {
      expect(() =>
        deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: 0 }), baseCodec, {
          migrations: { 0: () => returned },
        }),
      ).toThrow(expect.objectContaining({ domain: 'document', code: 'INVALID_MIGRATION' }));
    }
  });

  test('validates migrated v1 envelopes strictly through Document and Kernel invariants', () => {
    // Unknown field left behind in migrated v1 envelope
    expect(() =>
      deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: 0 }), baseCodec, {
        migrations: { 0: (doc) => ({ ...doc, version: 1, leftover: true }) },
      }),
    ).toThrow(expect.objectContaining({ domain: 'document', code: 'INVALID_DOCUMENT' }));

    // Own __proto__ field in migrated v1 envelope is not silently dropped into prototype mutation
    expect(() =>
      deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: 0 }), baseCodec, {
        migrations: {
          0(doc) {
            const polluted = { ...doc, version: 1 };
            Object.defineProperty(polluted, '__proto__', { value: { injected: true }, enumerable: true });
            return polluted;
          },
        },
      }),
    ).toThrow(expect.objectContaining({ domain: 'document', code: 'INVALID_DOCUMENT' }));

    // Mismatched dataFormat after migration
    expect(() =>
      deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: 0 }), baseCodec, {
        migrations: { 0: (doc) => ({ ...doc, version: 1, dataFormat: 'other/v1' }) },
      }),
    ).toThrow(expect.objectContaining({ domain: 'document', code: 'DATA_FORMAT_MISMATCH' }));

    // Invalid graph after migration fails through Kernel
    expect(() =>
      deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: 0 }), baseCodec, {
        migrations: {
          0: () => ({
            ...validV1Document(),
            nodes: [{ id: 'n1', type: 'task', position: { x: 0, y: 0 }, parentId: 'n1', data: 'null' }],
          }),
        },
      }),
    ).toThrow(expect.objectContaining({ domain: 'kernel', code: 'INVALID_GRAPH' }));
  });

  test.each([
    ['null options', null],
    ['primitive options', 'bad'],
    ['array options', []],
    ['unknown option key', { strict: true }],
    ['symbol option key', { [Symbol('opt')]: true }],
    ['null migrations', { migrations: null }],
    ['array migrations', { migrations: [] }],
    ['non-function migration handler', { migrations: { 0: 'not-a-fn' } }],
    ['non-integer migration key', { migrations: { '1.5': () => validV1Document() } }],
    ['non-canonical integer key', { migrations: { '01': () => validV1Document() } }],
    ['negative zero key', { migrations: { '-0': () => validV1Document() } }],
    ['non-numeric migration key', { migrations: { latest: () => validV1Document() } }],
    ['symbol migration key', { migrations: { [Symbol('v')]: () => validV1Document() } }],
  ])('rejects invalid deserialization options (%s) before parsing JSON', (_label, badOptions) => {
    expect(() =>
      deserializeCanvasDocument('{not-json', baseCodec, badOptions as unknown as DeserializeCanvasDocumentOptions),
    ).toThrow(expect.objectContaining({ domain: 'document', code: 'INVALID_MIGRATION' }));
  });

  test('captures options, migrations, and migration return properties once and preserves receiver', () => {
    const reads = { options: 0, handler: 0, migratedVersion: 0 };
    const migrationsTarget = Object.create({ tag: 'receiver-ok' }) as Record<number, CanvasDocumentMigration> & {
      readonly tag: string;
    };
    Object.defineProperty(migrationsTarget, '0', {
      enumerable: true,
      get(): CanvasDocumentMigration {
        reads.handler += 1;
        return function (this: { tag: string }, envelope) {
          expect(this).toBe(migrationsTarget);
          expect(this.tag).toBe('receiver-ok');
          // Mutating options/migrations mid-flight cannot alter already captured handlers.
          Object.defineProperty(options, 'migrations', { value: null });
          const next = { ...envelope, dataFormat: baseCodec.format };
          Object.defineProperty(next, 'version', {
            enumerable: true,
            get() {
              reads.migratedVersion += 1;
              return 1;
            },
          });
          return next;
        };
      },
    });
    const options: DeserializeCanvasDocumentOptions = {
      get migrations() {
        reads.options += 1;
        return migrationsTarget;
      },
    };

    const result = deserializeCanvasDocument(JSON.stringify({ ...validV1Document(), version: 0 }), baseCodec, options);
    expect(result.nodes).toHaveLength(1);
    expect(reads).toEqual({ options: 1, handler: 1, migratedVersion: 1 });
  });
});
