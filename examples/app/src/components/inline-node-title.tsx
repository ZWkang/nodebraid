import { useEffect, useRef, useState } from 'react';
import { useKernelView, useSessionSnapshot } from '@nodebraid/adapter-react';
import { describeError, updateNodeDataCommand, type CanvasNode } from '@nodebraid/core';
import type { ExampleRuntime } from '../example-runtime/create-example-runtime';
import { acceptExampleData } from '../example-runtime/example-data-codec';
import {
  createTitleDraft,
  isTitleDraftDirty,
  reconcileTitleDraft,
  type TitleDraft,
} from '../example-runtime/node-draft';

export function InlineNodeTitle({
  runtime,
  target,
  lang,
}: {
  runtime: ExampleRuntime;
  target: SVGSVGElement;
  lang: 'en' | 'zh';
}) {
  const [draft, setDraft] = useState<TitleDraft>();
  const [failure, setFailure] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const view = useKernelView(runtime.kernel);
  const { viewport } = useSessionSnapshot(runtime.session);
  const currentNode = draft ? view.query.getNode(draft.expectedNode.id) : undefined;
  const activeDraft = reconcileTitleDraft(draft, currentNode);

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
    function open(event: MouseEvent) {
      if (activeDraft && isTitleDraftDirty(activeDraft)) {
        input.current?.focus();
        return;
      }
      let node: CanvasNode | undefined;
      try {
        const bounds = target.getBoundingClientRect();
        const hit = runtime.renderer.hitTest({ x: event.clientX - bounds.left, y: event.clientY - bounds.top });
        if (hit?.type !== 'node') return;
        node = runtime.kernel.read().query.getNode(hit.nodeId);
      } catch {
        return;
      }
      if (!node) return;
      setFailure(undefined);
      setDraft((current) => createTitleDraft(node, (current?.openCount ?? 0) + 1));
    }
    target.addEventListener('dblclick', open);
    return () => target.removeEventListener('dblclick', open);
  }, [activeDraft, runtime, target]);

  const openCount = activeDraft?.openCount;
  useEffect(() => {
    if (openCount === undefined) return;
    input.current?.focus();
    input.current?.select();
  }, [openCount]);

  if (!activeDraft) return null;
  const { position, size } = currentNode ?? activeDraft.expectedNode;
  const finish = () => {
    setDraft(undefined);
    setFailure(undefined);
    target.focus();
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
        left: viewport.x + (position.x + (size?.width ?? 0) / 2) * viewport.zoom,
        top: viewport.y + (position.y + (size?.height ?? 0) / 2) * viewport.zoom,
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
