import type {
  CanvasFragment,
  CanvasFragmentEdgeDataTransformer,
  CanvasFragmentIdMaterialization,
  CanvasFragmentNodeDataTransformer,
  CanvasFragmentSelection,
  MissingParentPolicy,
} from '@nodebraid/canvas-fragment';
import type { CanvasCommit, Point } from '@nodebraid/kernel';
import type { InteractionKeyboardShortcut } from '@nodebraid/plugin-interaction';

export interface ClipboardTextTransport {
  readText(signal: AbortSignal): PromiseLike<string>;
  writeText(text: string, signal: AbortSignal): PromiseLike<void>;
}

export interface CanvasFragmentTextCodec {
  encode(fragment: CanvasFragment): string;
  decode(text: string): unknown;
}

export interface ClipboardIdMaterializationInput {
  readonly nodeIds: CanvasFragmentSelection['nodeIds'];
  readonly edgeIds: CanvasFragmentSelection['edgeIds'];
}

export type ClipboardIdMaterializer = (input: ClipboardIdMaterializationInput) => CanvasFragmentIdMaterialization;

export interface CreateClipboardPluginOptions {
  readonly transport: ClipboardTextTransport;
  readonly codec: CanvasFragmentTextCodec;
  readonly materializeIds: ClipboardIdMaterializer;
  readonly offset?: Point;
  readonly includeDescendants?: boolean;
  readonly missingParentPolicy?: MissingParentPolicy;
  readonly transformNodeData?: CanvasFragmentNodeDataTransformer;
  readonly transformEdgeData?: CanvasFragmentEdgeDataTransformer;
}

export interface CreateClipboardShortcutPluginOptions {
  readonly copyShortcut?: InteractionKeyboardShortcut;
  readonly pasteShortcut?: InteractionKeyboardShortcut;
  readonly cutShortcut?: InteractionKeyboardShortcut;
}

export type ClipboardCopyResult = CanvasFragment | null;
export type ClipboardCutResult = CanvasCommit | null;
export type ClipboardPasteResult = CanvasCommit;
