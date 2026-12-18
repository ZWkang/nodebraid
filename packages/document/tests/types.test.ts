import { test } from 'bun:test';

import type { EdgeId, NodeId } from '@nodebraid/kernel';

import {
  deserializeCanvasDocument,
  type CanvasDocumentCodecContext,
  type CanvasDocumentDataCodec,
  type CanvasDocumentMigration,
  type DeserializeCanvasDocumentOptions,
} from '../src';

test('keeps decoded Document structure readonly, business data opaque, and codec context/migration types strict', () => {
  const verifyTypes = (codec: CanvasDocumentDataCodec, nodeId: NodeId, edgeId: EdgeId) => {
    const migration: CanvasDocumentMigration = (envelope) => {
      // @ts-expect-error Migration input envelopes are readonly.
      envelope.version = 1;
      return { ...envelope, version: 1 };
    };
    const options: DeserializeCanvasDocumentOptions = { migrations: { 0: migration } };
    const document = deserializeCanvasDocument('', codec, options);
    // @ts-expect-error A decoded Document has no local runtime revision.
    void document.revision;
    // @ts-expect-error A decoded Document collection cannot be replaced.
    document.nodes = [];
    // @ts-expect-error Decoded Node collections remain readonly.
    document.nodes.pop();
    // @ts-expect-error Callers must narrow opaque data themselves.
    const label: string = document.nodes[0]!.data.label;
    void label;
    // @ts-expect-error Encoding must explicitly produce application text.
    const invalid: CanvasDocumentDataCodec = { format: 'invalid', encode: () => undefined, decode: () => null };
    void invalid;

    // 1-arg and context-aware codecs are both assignable.
    const oneArgCodec: CanvasDocumentDataCodec = {
      format: 'one-arg',
      encode: (data) => String(data),
      decode: (t) => t,
    };
    const contextCodec: CanvasDocumentDataCodec = {
      format: 'context',
      encode(data, context) {
        if (context?.entity === 'node') {
          const id: NodeId = context.id;
          return `${id}:${String(data)}`;
        }
        return String(data);
      },
      decode(text, context) {
        if (context?.entity === 'edge') {
          const id: EdgeId = context.id;
          return `${id}:${text}`;
        }
        return text;
      },
    };
    const nodeContext: CanvasDocumentCodecContext = { entity: 'node', id: nodeId, type: 'task' };
    // @ts-expect-error Node context rejects EdgeId.
    const invalidContext: CanvasDocumentCodecContext = { entity: 'node', id: edgeId, type: 'task' };
    void [oneArgCodec.encode(1), oneArgCodec.encode(1, nodeContext), contextCodec, invalidContext];
  };
  void verifyTypes;
});
