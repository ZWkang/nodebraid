import { deserializeCanvasDocument, establishHistoryBaselineCommand, serializeCanvasDocument } from '@nodebraid/core';

import type { ExampleRuntime } from './create-example-runtime';
import { assertExampleGraphCompatible } from './example-compatibility';
import { exampleDataCodec } from './example-data-codec';

export function downloadExampleDocument(runtime: ExampleRuntime): void {
  const text = serializeCanvasDocument(runtime.kernel.read().snapshot, exampleDataCodec);
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'nodebraid-document.json';
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

type DocumentRuntime = Pick<ExampleRuntime, 'kernel' | 'commands'>;

export async function restoreExampleDocument(runtime: DocumentRuntime, text: string): Promise<void> {
  const document = deserializeCanvasDocument(text, exampleDataCodec);
  assertExampleGraphCompatible(document);
  await runtime.commands.execute(establishHistoryBaselineCommand, (transaction) => {
    const current = runtime.kernel.read().snapshot;
    for (const edge of current.edges) transaction.edges.remove(edge.id);
    for (const node of current.nodes) transaction.nodes.remove(node.id);
    for (const node of document.nodes) transaction.nodes.add(node);
    for (const edge of document.edges) transaction.edges.add(edge);
  });
}

export interface DraftFailure {
  readonly operation: 'restore' | 'save' | 'reset';
  readonly cause: unknown;
}

export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface ExampleDraft {
  dispose(): void;
  clear(): void;
}

export const exampleDraftStorageKey = 'nodebraid.basic-svg.document-v1';

export async function openExampleDraft(
  runtime: DocumentRuntime,
  onFailure: (failure?: DraftFailure) => void,
  getStorage: () => DraftStorage = () => window.localStorage,
): Promise<ExampleDraft> {
  let storage: DraftStorage | undefined;
  let unsubscribe = () => {};
  const resolveStorage = () => (storage ??= getStorage());
  const dispose = () => {
    const stop = unsubscribe;
    unsubscribe = () => {};
    stop();
  };
  const clear = () => {
    resolveStorage().removeItem(exampleDraftStorageKey);
    dispose();
  };
  try {
    const saved = resolveStorage().getItem(exampleDraftStorageKey);
    if (saved !== null) await restoreExampleDocument(runtime, saved);
  } catch (error) {
    // Leave unreadable drafts in place. Subscribing here would overwrite them on the next edit.
    onFailure({ operation: 'restore', cause: error });
    return { dispose, clear };
  }
  onFailure();
  unsubscribe = runtime.kernel.observeCommits((commit) => {
    try {
      resolveStorage().setItem(
        exampleDraftStorageKey,
        serializeCanvasDocument(commit.after.snapshot, exampleDataCodec),
      );
    } catch (error) {
      onFailure({ operation: 'save', cause: error });
      return;
    }
    onFailure();
  });
  return { dispose, clear };
}
