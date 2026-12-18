import type { CanvasEdge, CanvasNode, EdgeId, NodeId } from '@nodebraid/kernel';

/** Immutable entity metadata passed to application Data Codec encode/decode calls. */
export type CanvasDocumentCodecContext =
  | {
      readonly entity: 'node';
      readonly id: NodeId;
      readonly type: string;
    }
  | {
      readonly entity: 'edge';
      readonly id: EdgeId;
      readonly type: string;
    };

export interface CanvasDocumentDataCodec {
  readonly format: string;
  encode(data: unknown, context?: CanvasDocumentCodecContext): string;
  decode(text: string, context?: CanvasDocumentCodecContext): unknown;
}

/** Synchronous single-step envelope upcaster advancing a serialized Document to a higher version. */
export type CanvasDocumentMigration = (envelope: Readonly<Record<string, unknown>>) => unknown;

export interface DeserializeCanvasDocumentOptions {
  readonly migrations?: Readonly<Record<number, CanvasDocumentMigration>>;
}

export interface DecodedCanvasDocument {
  readonly nodes: readonly CanvasNode[];
  readonly edges: readonly CanvasEdge[];
}
