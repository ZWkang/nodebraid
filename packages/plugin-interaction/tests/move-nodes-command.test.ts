import { expect, test } from 'bun:test';

import { nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  RendererDocumentUpdate,
  RendererInputListener,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { interactionPlugin, moveNodesCommand } from '../src';

test('Move Nodes rejects an empty input without changing Document', async () => {
  let commands: CommandService | undefined;
  let kernel: KernelService | undefined;
  const consumer = definePlugin({
    requires: { commands: commandService, kernel: kernelService },
    setup(context) {
      commands = context.services.commands;
      kernel = context.services.kernel;
    },
  });
  const host = createPluginHost();
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => new CommandRenderer())),
    host.install(interactionPlugin),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!commands || !kernel) throw new Error('Expected Move Nodes Runtime Services.');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeId('move-node'),
      type: 'task',
      position: { x: 10, y: 20 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeId('move-node-b'),
      type: 'task',
      position: { x: 100, y: 20 },
      data: null,
    });
  });
  const before = kernel.read();

  for (const invalidInput of [
    undefined,
    { moves: null },
    { moves: [{}] },
    {
      moves: [{ nodeId: '', basePosition: { x: 10, y: 20 }, position: { x: 30, y: 40 } }],
    },
    {
      moves: [{ nodeId: nodeId('move-node'), basePosition: null, position: { x: 30, y: 40 } }],
    },
  ]) {
    await expect(commands.execute(moveNodesCommand, invalidInput as never)).rejects.toMatchObject({
      domain: 'interaction',
      code: 'INVALID_MOVE',
    });
    expect(kernel.read()).toBe(before);
  }

  await expect(commands.execute(moveNodesCommand, { moves: [] })).rejects.toMatchObject({
    domain: 'interaction',
    code: 'INVALID_MOVE',
  });
  expect(kernel.read()).toBe(before);
  await expect(
    commands.execute(moveNodesCommand, {
      moves: [
        {
          nodeId: nodeId('move-node'),
          basePosition: { x: 10, y: 20 },
          position: { x: 30, y: 40 },
        },
        {
          nodeId: nodeId('move-node'),
          basePosition: { x: 10, y: 20 },
          position: { x: 50, y: 60 },
        },
      ],
    }),
  ).rejects.toMatchObject({ domain: 'interaction', code: 'INVALID_MOVE' });
  expect(kernel.read()).toBe(before);
  await expect(
    commands.execute(moveNodesCommand, {
      moves: [
        {
          nodeId: nodeId('move-node-b'),
          basePosition: { x: 100, y: 20 },
          position: { x: 120, y: 40 },
        },
        {
          nodeId: nodeId('move-node'),
          basePosition: { x: 10, y: 20 },
          position: { x: 30, y: 40 },
        },
      ],
    }),
  ).rejects.toMatchObject({ domain: 'interaction', code: 'INVALID_MOVE' });
  expect(kernel.read()).toBe(before);
  await expect(
    commands.execute(moveNodesCommand, {
      moves: [
        {
          nodeId: nodeId('move-node'),
          basePosition: { x: 10, y: 20 },
          position: { x: Number.POSITIVE_INFINITY, y: 40 },
        },
      ],
    }),
  ).rejects.toMatchObject({ domain: 'interaction', code: 'INVALID_MOVE' });
  expect(kernel.read()).toBe(before);
  const commit = await commands.execute(moveNodesCommand, {
    moves: [
      {
        nodeId: nodeId('move-node'),
        basePosition: { x: 10, y: 20 },
        position: { x: 30, y: 40 },
      },
    ],
  });
  expect(commit).toMatchObject({
    changeSet: { origin: 'interaction', commandId: 'interaction.nodes.move' },
  });
  expect(kernel.read().query.getNode(nodeId('move-node'))?.position).toEqual({ x: 30, y: 40 });
  await expect(
    commands.execute(moveNodesCommand, {
      moves: [
        {
          nodeId: nodeId('move-node'),
          basePosition: { x: 30, y: 40 },
          position: { x: 30, y: 40 },
        },
      ],
    }),
  ).resolves.toBeNull();
  await host.dispose();
});

class CommandRenderer implements CanvasRenderer {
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
