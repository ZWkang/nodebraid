import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useKernelView, useOverlayGeometry } from '@nodebraid/adapter-react';
import { describeError, updateNodeDataCommand } from '@nodebraid/core';
import type { ExampleRuntime } from '../example-runtime/create-example-runtime';
import { acceptExampleData } from '../example-runtime/example-data-codec';
import {
  createTitleDraft,
  isTitleDraftDirty,
  readInlineTitleHitNode,
  reconcileTitleDraft,
  type TitleDraft,
} from '../example-runtime/node-draft';

export function InlineNodeTitle({ runtime, lang }: { runtime: ExampleRuntime; lang: 'en' | 'zh' }) {
  const [draft, setDraft] = useState<TitleDraft>();
  const [failure, setFailure] = useState<string>();
  const interactionMode = useSyncExternalStore(runtime.interactionMode.subscribe, runtime.interactionMode.getSnapshot);
  const view = useKernelView(runtime.kernel);
  const currentNode = draft ? view.query.getNode(draft.expectedNode.id) : undefined;
  const activeDraft = interactionMode === 'read-only' ? undefined : reconcileTitleDraft(draft, currentNode);
  const activeDraftRef = useRef<TitleDraft | undefined>(activeDraft);
  activeDraftRef.current = activeDraft;
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const geometry = useOverlayGeometry(
    runtime.renderer,
    activeDraft ? { type: 'node', nodeId: activeDraft.expectedNode.id } : null,
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (activeDraft === draft) return;
    setDraft(activeDraft);
    setFailure(undefined);
  }, [activeDraft, draft]);

  useEffect(() => {
    const stopInput = runtime.renderer.subscribeInput((received) => {
      if (received.type !== 'double-click') return;
      if (runtime.interactionMode.getSnapshot() === 'read-only') return;
      const current = activeDraftRef.current;
      if (current && isTitleDraftDirty(current)) {
        input.current?.focus();
        return;
      }
      const node = readInlineTitleHitNode(runtime, received.screenPoint);
      if (!node) return;
      setFailure(undefined);
      setDraft((previous) => createTitleDraft(node, (previous?.openCount ?? 0) + 1));
    });
    const stopActivation = runtime.subscribeEntityActivation((target) => {
      if (target.kind !== 'node') return;
      if (runtime.interactionMode.getSnapshot() === 'read-only') return;
      const current = activeDraftRef.current;
      if (current && isTitleDraftDirty(current)) {
        input.current?.focus();
        return;
      }
      const node = runtime.kernel.read().query.getNode(target.id);
      if (!node) return;
      setFailure(undefined);
      setDraft((previous) => createTitleDraft(node, (previous?.openCount ?? 0) + 1));
    });
    return () => {
      stopInput();
      stopActivation();
    };
  }, [runtime]);

  const openCount = activeDraft?.openCount;
  useEffect(() => {
    if (openCount === undefined) return;
    input.current?.focus();
    input.current?.select();
  }, [openCount]);

  useEffect(() => {
    if (!draft || geometry) return;
    setDraft(undefined);
    setFailure(undefined);
  }, [draft, geometry]);

  if (!activeDraft || !geometry) return null;
  const finish = () => {
    setDraft(undefined);
    setFailure(undefined);
    runtime.renderer.focus();
  };
  async function submit(edit: TitleDraft) {
    try {
      const expectedNode = edit.expectedNode;
      const data =
        edit.label === edit.original
          ? expectedNode.data
          : { label: edit.label, tags: acceptExampleData(expectedNode.data)?.tags ?? [] };
      await runtime.commands.execute(updateNodeDataCommand, { expectedNode, data });
      if (!mounted.current) return;
      finish();
    } catch (error) {
      if (!mounted.current) return;
      const description = describeError(error);
      setFailure('message' in description ? description.message : JSON.stringify(description));
    }
  }
  return (
    <div
      className="inline-node-title"
      style={{
        left: geometry.screenPoint.x,
        top: geometry.screenPoint.y,
      }}
    >
      <input
        ref={input}
        aria-label={lang === 'zh' ? '编辑节点标题' : 'Edit node title'}
        value={activeDraft.label}
        onChange={(event) => setDraft({ ...activeDraft, label: event.target.value })}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            void submit(activeDraft);
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            finish();
          }
        }}
      />
      {failure && <span role="alert">{failure}</span>}
    </div>
  );
}
