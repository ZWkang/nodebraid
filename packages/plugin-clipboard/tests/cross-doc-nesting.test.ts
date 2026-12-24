import { describe, expect, test } from 'bun:test';

import type { CanvasFragment } from '@nodebraid/canvas-fragment';
import { edgeId, nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { historyPlugin, redoCommand, undoCommand } from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import { createPluginHost, definePlugin, type PluginHost } from '@nodebraid/runtime-cordis';

import {
  ClipboardError,
  copySelectionToClipboardCommand,
  createClipboardPlugin,
  pasteClipboardCommand,
  type CanvasFragmentTextCodec,
  type ClipboardTextTransport,
  type CreateClipboardPluginOptions,
} from '../src';

function createSharedClipboard(): {
  readonly transport: ClipboardTextTransport;
  readonly codec: CanvasFragmentTextCodec;
} {
  let stored = '';
  const values = new Map<string, CanvasFragment>();
  let sequence = 0;
  return {
    transport: {
      async readText() {
        return stored;
      },
      async writeText(text) {
        stored = text;
      },
    },
    codec: {
      encode(fragment) {
        const token = `frag-${++sequence}`;
        values.set(token, fragment);
        return token;
      },
      decode(text) {
        return values.get(text);
      },
    },
  };
}

async function createDocHarness(
  options: Omit<CreateClipboardPluginOptions, 'materializeIds'> & { prefix: string },
): Promise<{
  readonly host: PluginHost;
  readonly kernel: KernelService;
  readonly session: SessionService;
  readonly commands: CommandService;
}> {
  let seq = 0;
  const host = createPluginHost();
  await host.install(kernelPlugin).whenActive();
  await host.install(sessionPlugin).whenActive();
  await host.install(commandPlugin).whenActive();
  await host.install(historyPlugin).whenActive();
  const { prefix, ...clipboardOptions } = options;
  await host
    .install(
      createClipboardPlugin({
        ...clipboardOptions,
        materializeIds: ({ nodeIds, edgeIds }) => ({
          nodes: nodeIds.map((sourceId) => ({ sourceId, materializedId: nodeId(`${prefix}-n-${++seq}`) })),
          edges: edgeIds.map((sourceId) => ({ sourceId, materializedId: edgeId(`${prefix}-e-${++seq}`) })),
        }),
      }),
    )
    .whenActive();

  let services!: { kernel: KernelService; session: SessionService; commands: CommandService };
  await host
    .install(
      definePlugin({
        name: 'test-reader',
        requires: { kernel: kernelService, session: sessionService, commands: commandService },
        setup(context) {
          services = context.services;
        },
      }),
    )
    .whenActive();

  return { host, ...services };
}

describe('@nodebraid/plugin-clipboard cross-document nesting and transforms (ADR-0126)', () => {
  test('cross-document paste of child node rejects under default policy and detaches to root under detach policy with 1-step Undo/Redo', async () => {
    const shared = createSharedClipboard();
    const docA = await createDocHarness({ ...shared, prefix: 'docA' });
    const docBReject = await createDocHarness({ ...shared, prefix: 'docB-reject' });
    const docBDetach = await createDocHarness({
      ...shared,
      prefix: 'docB-detach',
      missingParentPolicy: 'detach',
    });

    const parent = nodeId('group-a');
    const child = nodeId('child-a');
    docA.kernel.transact((tx) => {
      tx.nodes.add({
        id: parent,
        type: 'group',
        position: { x: 0, y: 0 },
        size: { width: 200, height: 150 },
        data: null,
      });
      tx.nodes.add({
        id: child,
        type: 'task',
        parentId: parent,
        position: { x: 20, y: 20 },
        data: { title: 'Step 1' },
      });
    });
    docA.session.setSelection({ nodeIds: [child], edgeIds: [] });

    await docA.commands.execute(copySelectionToClipboardCommand, undefined);

    await expect(docBReject.commands.execute(pasteClipboardCommand, undefined)).rejects.toMatchObject({
      code: 'TARGET_CONFLICT',
    });
    expect(docBReject.kernel.read().snapshot.nodes).toHaveLength(0);

    const commit = await docBDetach.commands.execute(pasteClipboardCommand, undefined);
    expect(commit).toBeDefined();
    const pastedNodes = docBDetach.kernel.read().snapshot.nodes;
    expect(pastedNodes).toHaveLength(1);
    expect(pastedNodes[0]?.parentId).toBeUndefined();
    expect(pastedNodes[0]?.data).toEqual({ title: 'Step 1' });

    await docBDetach.commands.execute(undoCommand, undefined);
    expect(docBDetach.kernel.read().snapshot.nodes).toHaveLength(0);

    await docBDetach.commands.execute(redoCommand, undefined);
    expect(docBDetach.kernel.read().snapshot.nodes).toHaveLength(1);
    expect(docBDetach.kernel.read().snapshot.nodes[0]?.parentId).toBeUndefined();

    await Promise.all([docA.host.dispose(), docBReject.host.dispose(), docBDetach.host.dispose()]);
  });

  test('includeDescendants copies unselected subtree and transformNodeData/transformEdgeData rewrite internal references', async () => {
    const shared = createSharedClipboard();
    const doc = await createDocHarness({
      ...shared,
      prefix: 'copy',
      includeDescendants: true,
      missingParentPolicy: 'detach',
      transformNodeData: (node, { nodeIdMap }) => {
        const data = node.data as { ref?: typeof childA } | null;
        if (!data?.ref) return data;
        return { ref: nodeIdMap.get(data.ref) ?? data.ref };
      },
      transformEdgeData: (edge, { edgeIdMap }) => {
        const data = edge.data as { selfRef?: typeof innerEdge } | null;
        if (!data?.selfRef) return data;
        return { selfRef: edgeIdMap.get(data.selfRef) ?? data.selfRef };
      },
    });

    const group = nodeId('grp');
    const childA = nodeId('c-a');
    const childB = nodeId('c-b');
    const innerEdge = edgeId('e-inner');

    doc.kernel.transact((tx) => {
      tx.nodes.add({
        id: group,
        type: 'group',
        position: { x: 0, y: 0 },
        size: { width: 300, height: 200 },
        data: null,
      });
      tx.nodes.add({ id: childA, type: 'task', parentId: group, position: { x: 20, y: 20 }, data: null });
      tx.nodes.add({ id: childB, type: 'task', parentId: group, position: { x: 160, y: 20 }, data: { ref: childA } });
      tx.edges.add({
        id: innerEdge,
        type: 'flow',
        source: { nodeId: childA },
        target: { nodeId: childB },
        data: { selfRef: innerEdge },
      });
    });

    // Only select the parent group; descendants should be captured automatically
    doc.session.setSelection({ nodeIds: [group], edgeIds: [] });
    const copied = await doc.commands.execute(copySelectionToClipboardCommand, undefined);
    expect(copied?.nodes.map((n) => n.id)).toEqual([childA, childB, group]);
    expect(copied?.edges.map((e) => e.id)).toEqual([innerEdge]);

    await doc.commands.execute(pasteClipboardCommand, undefined);

    const snapshot = doc.kernel.read().snapshot;
    expect(snapshot.nodes).toHaveLength(6);
    expect(snapshot.edges).toHaveLength(2);

    const pastedGroup = snapshot.nodes.find((n) => n.id !== group && n.type === 'group')!;
    const pastedChildA = snapshot.nodes.find((n) => n.parentId === pastedGroup.id && n.data === null)!;
    const pastedChildB = snapshot.nodes.find((n) => n.parentId === pastedGroup.id && n.data !== null)!;
    const pastedEdge = snapshot.edges.find((e) => e.id !== innerEdge)!;

    expect(pastedChildB.data).toEqual({ ref: pastedChildA.id });
    expect(pastedEdge.data).toEqual({ selfRef: pastedEdge.id });

    await doc.commands.execute(undoCommand, undefined);
    expect(doc.kernel.read().snapshot.nodes).toHaveLength(3);
    expect(doc.kernel.read().snapshot.edges).toHaveLength(1);

    await doc.host.dispose();
  });

  test('validates new clipboard plugin options at creation time', () => {
    const shared = createSharedClipboard();
    expect(() =>
      createClipboardPlugin({
        ...shared,
        materializeIds: () => ({ nodes: [], edges: [] }),
        missingParentPolicy: 'invalid' as unknown as 'detach',
      }),
    ).toThrow(ClipboardError);

    expect(() =>
      createClipboardPlugin({
        ...shared,
        materializeIds: () => ({ nodes: [], edges: [] }),
        includeDescendants: 1 as unknown as boolean,
      }),
    ).toThrow(ClipboardError);
  });
});
