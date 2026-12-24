import { describe, expect, test } from 'bun:test';

import { edgeId, nodeId, type CanvasEdge, type CanvasNode } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import {
  historyPlugin,
  historyService,
  redoCommand,
  undoCommand,
  type HistoryService,
} from '@nodebraid/plugin-history';
import {
  interactionModeService,
  interactionPlugin,
  moveNodesCommand,
  type InteractionModeService,
} from '@nodebraid/plugin-interaction';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  RendererDocumentUpdate,
  RendererInputListener,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';
import type { SessionSnapshot } from '@nodebraid/session-api';

import { ArrangeError, arrangeNodesCommand, arrangePlugin, type ArrangeNodesInput } from '../src';

class HeadlessRenderer implements CanvasRenderer {
  updateDocument(_update: RendererDocumentUpdate): void {}
  updateSession(_snapshot: SessionSnapshot): void {}
  updateInteraction(): void {}
  getProjectionSnapshot() {
    return {
      viewport: { x: 0, y: 0, zoom: 1 },
      targetSize: { width: 800, height: 600 },
      visibleWorldRect: { x: 0, y: 0, width: 800, height: 600 },
      documentRevision: 0,
      interactive: false,
    };
  }
  subscribeProjection(): () => void {
    return () => undefined;
  }
  resolveOverlayGeometry() {
    return null;
  }
  subscribeInput(_listener: RendererInputListener): () => void {
    return () => undefined;
  }
  hitTest(_point: ScreenPoint): HitResult {
    return { type: 'canvas', worldPoint: { x: 0, y: 0 } };
  }
  capturePointer(_pointerId: number): void {}
  releasePointer(_pointerId: number): void {}
  focus(): void {}
  dispose(): Promise<void> {
    return Promise.resolve();
  }
}

async function setupArrangeRuntime(nodes: readonly CanvasNode[], edges: readonly CanvasEdge[] = []) {
  const host = createPluginHost();
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => new HeadlessRenderer())),
    host.install(interactionPlugin),
    host.install(arrangePlugin),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));

  let kernelOnly: KernelService | undefined;
  const seeder = host.install(
    definePlugin({
      requires: { kernel: kernelService },
      setup(context) {
        kernelOnly = context.services.kernel;
      },
    }),
  );
  await seeder.whenActive();
  if (nodes.length > 0 || edges.length > 0) {
    kernelOnly!.transact((transaction) => {
      for (const node of nodes) transaction.nodes.add(node);
      for (const edge of edges) transaction.edges.add(edge);
    });
  }
  await seeder.dispose();

  const historyInstall = host.install(historyPlugin);
  let services:
    | {
        readonly kernel: KernelService;
        readonly commands: CommandService;
        readonly session: SessionService;
        readonly history: HistoryService;
        readonly mode: InteractionModeService;
      }
    | undefined;
  const consumer = host.install(
    definePlugin({
      requires: {
        kernel: kernelService,
        commands: commandService,
        session: sessionService,
        history: historyService,
        mode: interactionModeService,
      },
      setup(context) {
        services = context.services;
      },
    }),
  );
  await Promise.all([historyInstall.whenActive(), consumer.whenActive()]);
  return { host, ...services! };
}

function makeNode(id: string, x: number, y: number, width: number, height: number, parentId?: string): CanvasNode {
  return {
    id: nodeId(id),
    type: 'step',
    position: { x, y },
    size: { width, height },
    ...(parentId === undefined ? {} : { parentId: nodeId(parentId) }),
    data: null,
  };
}

function positionsOf(kernel: KernelService): Record<string, { x: number; y: number }> {
  return Object.fromEntries(kernel.read().snapshot.nodes.map((node) => [node.id, node.position]));
}

describe('arrangePlugin and arrangeNodesCommand', () => {
  test('commits all 8 operations atomically in one Transaction with single-step Undo/Redo and nested descendant propagation', async () => {
    const runtime = await setupArrangeRuntime(
      [
        makeNode('group', 200, 100, 200, 120),
        makeNode('child', 230, 140, 80, 40, 'group'),
        makeNode('mid', 460, 260, 100, 60),
        makeNode('far', 700, 420, 120, 80),
      ],
      [
        {
          id: edgeId('e-inner'),
          type: 'flow',
          source: { nodeId: nodeId('group') },
          target: { nodeId: nodeId('child') },
          waypoints: [{ x: 250, y: 120 }],
          data: null,
        },
      ],
    );

    try {
      const initial = positionsOf(runtime.kernel);
      runtime.session.setSelection({
        nodeIds: [nodeId('group'), nodeId('child'), nodeId('mid'), nodeId('far')],
        edgeIds: [],
      });

      const revisionBefore = runtime.kernel.read().snapshot.revision;
      const commit = await runtime.commands.execute(arrangeNodesCommand, { operation: 'align-right' });
      expect(commit).not.toBeNull();
      expect(runtime.kernel.read().snapshot.revision).toBe(revisionBefore + 1);
      expect(runtime.history.getSnapshot().undoCount).toBe(1);
      // maxRight = 700 + 120 = 820 -> group: 620 (+420), child: 650 (+420), mid: 720 (+260), far: 700 (unchanged).
      expect(positionsOf(runtime.kernel)).toEqual({
        group: { x: 620, y: 100 },
        child: { x: 650, y: 140 },
        mid: { x: 720, y: 260 },
        far: { x: 700, y: 420 },
      });
      // Edge waypoints inside moved subtree translate with group & child!
      expect(runtime.kernel.read().query.getEdge(edgeId('e-inner'))?.waypoints).toEqual([{ x: 670, y: 120 }]);

      // Repeating produces null without adding a History Entry.
      const beforeRepeat = runtime.kernel.read();
      expect(await runtime.commands.execute(arrangeNodesCommand, { operation: 'align-right' })).toBeNull();
      expect(runtime.kernel.read()).toBe(beforeRepeat);
      expect(runtime.history.getSnapshot().undoCount).toBe(1);

      // Single Undo restores all moved nodes + descendants + edge waypoints.
      await runtime.commands.execute(undoCommand, undefined);
      expect(positionsOf(runtime.kernel)).toEqual(initial);
      expect(runtime.kernel.read().query.getEdge(edgeId('e-inner'))?.waypoints).toEqual([{ x: 250, y: 120 }]);

      // Single Redo reapplies atomically.
      await runtime.commands.execute(redoCommand, undefined);
      expect(positionsOf(runtime.kernel)).toEqual({
        group: { x: 620, y: 100 },
        child: { x: 650, y: 140 },
        mid: { x: 720, y: 260 },
        far: { x: 700, y: 420 },
      });

      // Verify remaining 7 arrange operations execute cleanly through arrangeNodesCommand and undo in one step each.
      for (const operation of [
        'align-left',
        'align-center-x',
        'align-top',
        'align-center-y',
        'align-bottom',
        'distribute-horizontal',
        'distribute-vertical',
      ] as const) {
        await runtime.commands.execute(undoCommand, undefined);
        // Reset to spread initial positions before testing each operation.
        expect(positionsOf(runtime.kernel)).toEqual(initial);
        const opCommit = await runtime.commands.execute(arrangeNodesCommand, { operation });
        expect(opCommit).not.toBeNull();
        expect(runtime.history.getSnapshot().undoCount).toBe(1);
        expect(await runtime.commands.execute(arrangeNodesCommand, { operation })).toBeNull();
      }
    } finally {
      await runtime.host.dispose();
    }
  });

  test('accepts explicit nodeIds overriding selection and enforces optional interactionModeService read-only gating', async () => {
    const runtime = await setupArrangeRuntime([
      makeNode('a', 100, 100, 100, 50),
      makeNode('b', 300, 200, 100, 50),
      makeNode('c', 500, 300, 100, 50),
    ]);

    try {
      // Selection is empty, but explicit nodeIds work.
      const commit = await runtime.commands.execute(arrangeNodesCommand, {
        operation: 'align-center-x',
        nodeIds: [nodeId('a'), nodeId('b')],
      });
      expect(commit).not.toBeNull();
      // [100..400] center=250 -> both width=100 -> x=200.
      expect(positionsOf(runtime.kernel)).toEqual({
        a: { x: 200, y: 100 },
        b: { x: 200, y: 200 },
        c: { x: 500, y: 300 },
      });

      // Switch to read-only: arrangeNodesCommand rejects with ArrangeError('READ_ONLY').
      runtime.mode.set('read-only');
      const beforeReadOnly = runtime.kernel.read();
      await expect(
        runtime.commands.execute(arrangeNodesCommand, {
          operation: 'align-top',
          nodeIds: [nodeId('a'), nodeId('b')],
        }),
      ).rejects.toMatchObject({ name: 'ArrangeError', code: 'READ_ONLY' });
      expect(runtime.kernel.read()).toBe(beforeReadOnly);

      // Return to edit: works again.
      runtime.mode.set('edit');
      const afterEdit = await runtime.commands.execute(arrangeNodesCommand, {
        operation: 'align-bottom',
        nodeIds: [nodeId('a'), nodeId('c')],
      });
      expect(afterEdit).not.toBeNull();
      expect(runtime.kernel.read().query.getNode(nodeId('a'))?.position).toEqual({ x: 200, y: 300 });
    } finally {
      await runtime.host.dispose();
    }
  });

  test('rejects unknown fields and invalid inputs', async () => {
    const runtime = await setupArrangeRuntime([makeNode('a', 0, 0, 100, 50), makeNode('b', 50, 50, 100, 50)]);
    try {
      await expect(
        runtime.commands.execute(arrangeNodesCommand, {
          operation: 'align-left',
          extra: true,
        } as unknown as ArrangeNodesInput),
      ).rejects.toThrow(ArrangeError);

      await expect(
        runtime.commands.execute(arrangeNodesCommand, {
          operation: 'not-real',
        } as unknown as ArrangeNodesInput),
      ).rejects.toThrow(ArrangeError);
    } finally {
      await runtime.host.dispose();
    }
  });

  test('operates without sessionService when explicit nodeIds are passed and rejects omitted nodeIds', async () => {
    const host = createPluginHost();
    let kernel!: KernelService;
    let commands!: CommandService;
    const installations = [
      host.install(kernelPlugin),
      host.install(commandPlugin),
      host.install(arrangePlugin),
      host.install(
        definePlugin({
          name: 'test.arrange.no-session',
          requires: { kernel: kernelService, commands: commandService },
          setup(context) {
            kernel = context.services.kernel;
            commands = context.services.commands;
          },
        }),
      ),
    ];
    try {
      await Promise.all(installations.map((installation) => installation.whenActive()));
      kernel.transact((tx) => {
        tx.nodes.add(makeNode('a', 40, 20, 100, 60));
        tx.nodes.add(makeNode('b', 200, 140, 100, 60));
      });

      // Omitting nodeIds when sessionService is absent fails cleanly with ArrangeError('INVALID_INPUT').
      await expect(commands.execute(arrangeNodesCommand, { operation: 'align-left' })).rejects.toMatchObject({
        name: 'ArrangeError',
        code: 'INVALID_INPUT',
      });

      // Register a minimal moveNodesCommand handler so we can verify explicit nodeIds execute without sessionService.
      const moveRegistration = commands.register(moveNodesCommand, ({ moves }) =>
        kernel.transact((tx) => {
          for (const move of moves) {
            const current = tx.query.getNode(move.nodeId)!;
            tx.nodes.replace(move.nodeId, { ...current, position: move.position });
          }
        }),
      );
      try {
        const aligned = await commands.execute(arrangeNodesCommand, {
          operation: 'align-left',
          nodeIds: [nodeId('a'), nodeId('b')],
        });
        expect(aligned).not.toBeNull();
        expect(positionsOf(kernel)).toEqual({
          a: { x: 40, y: 20 },
          b: { x: 40, y: 140 },
        });
      } finally {
        await moveRegistration.dispose();
      }
    } finally {
      await host.dispose();
    }
  });
});
